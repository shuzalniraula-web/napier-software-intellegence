import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mintCursorTicket, verifyCursorTicket } from "../src/lib/cursor-ticket";

const HOOKS = join(process.cwd(), "napier-worker/server/cursor-hooks");

function setupRepo() {
  const root = mkdtempSync(join(tmpdir(), "napier-cursor-hooks-"));
  const repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(
    join(repo, "src/app.ts"),
    "import { helper } from './helper';\nexport function computeTotal(items: number[]) { return 0; }\n" +
      "// filler\n".repeat(1200),
  );
  const indexPath = join(root, "index.json");
  writeFileSync(
    indexPath,
    JSON.stringify({
      files: [
        {
          path: "src/app.ts",
          sizeChars: 22000,
          imports: ["import { helper } from './helper';"],
          exports: ["export function computeTotal(items: number[])"],
        },
      ],
    }),
  );
  const eventsPath = join(root, "events.jsonl");
  writeFileSync(eventsPath, "");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  spawnSync("git", ["config", "user.email", "t@t"], { cwd: repo });
  spawnSync("git", ["config", "user.name", "t"], { cwd: repo });
  spawnSync("git", ["add", "-A"], { cwd: repo });
  spawnSync("git", ["commit", "-qm", "init"], { cwd: repo });
  return { root, repo, indexPath, eventsPath };
}

function runHook(script: string, input: unknown, env: Record<string, string>) {
  const res = spawnSync("node", [join(HOOKS, script)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 30_000,
  });
  return res;
}

describe("cursor session tickets", () => {
  test("verifies fresh tickets and rejects tampered/expired ones", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const ticket = mintCursorTicket("s3cret", "cursor-gh-42", exp);
    expect(verifyCursorTicket("s3cret", "cursor-gh-42", exp, ticket)).toBe(true);
    expect(verifyCursorTicket("s3cret", "cursor-gh-42", exp, ticket.slice(0, -1) + "0")).toBe(
      false,
    );
    const past = Math.floor(Date.now() / 1000) - 10;
    expect(
      verifyCursorTicket(
        "s3cret",
        "cursor-gh-42",
        past,
        mintCursorTicket("s3cret", "cursor-gh-42", past),
      ),
    ).toBe(false);
  });
});

describe("cursor hooks", () => {
  test("beforeSubmitPrompt checkpoints, writes alwaysApply rules, emits tokens-saved", () => {
    const { repo, indexPath, eventsPath } = setupRepo();
    const env = { NAPIER_INDEX: indexPath, NAPIER_HOOK_EVENTS: eventsPath };
    const res = runHook(
      "on-before-submit-prompt.cjs",
      {
        hook_event_name: "beforeSubmitPrompt",
        workspace_roots: [repo],
        prompt: "fix computeTotal in src/app.ts",
      },
      env,
    );
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ continue: true });

    const rulesPath = join(repo, ".cursor/rules/napier-context.mdc");
    expect(existsSync(rulesPath)).toBe(true);
    const rules = readFileSync(rulesPath, "utf8");
    expect(rules).toContain("alwaysApply: true");
    expect(rules).toContain("src/app.ts");
    expect(rules).toContain("computeTotal");

    const events = readFileSync(eventsPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const checkpoint = events.find((e: { type?: string }) => e.type === "checkpoint");
    expect(checkpoint).toBeTruthy();
    expect(checkpoint.tokensSavedEstimate).toBeGreaterThan(0);
    expect(checkpoint.files).toContain("src/app.ts");
  });

  test("preToolUse denies oversized Read with slice, allows small reads", () => {
    const { repo, indexPath, eventsPath } = setupRepo();
    const env = { NAPIER_INDEX: indexPath, NAPIER_HOOK_EVENTS: eventsPath };
    const big = runHook(
      "on-pre-tool-use.cjs",
      { tool_name: "Read", tool_input: { path: "src/app.ts" }, workspace_roots: [repo] },
      env,
    );
    expect(big.status).toBe(0);
    const bigOut = JSON.parse(big.stdout);
    expect(bigOut.permission).toBe("deny");
    expect(bigOut.agent_message).toContain("computeTotal");

    writeFileSync(join(repo, "src/small.ts"), "export const x = 1;\n");
    const small = runHook(
      "on-pre-tool-use.cjs",
      { tool_name: "Read", tool_input: { path: "src/small.ts" }, workspace_roots: [repo] },
      env,
    );
    expect(JSON.parse(small.stdout)).toEqual({ permission: "allow" });
  });

  test("stop emits complete event and prints {}", () => {
    const { repo, indexPath, eventsPath } = setupRepo();
    const env = { NAPIER_INDEX: indexPath, NAPIER_HOOK_EVENTS: eventsPath };
    const res = runHook("on-stop.cjs", { hook_event_name: "stop", workspace_roots: [repo] }, env);
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({});
    const events = readFileSync(eventsPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(events.some((e: { type?: string }) => e.type === "complete")).toBe(true);
  });
});

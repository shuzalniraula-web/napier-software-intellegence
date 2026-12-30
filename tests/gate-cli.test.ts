import { describe, expect, test } from "bun:test";
import {
  buildGateRequest,
  exitCodeForVerdict,
  formatGateReport,
  isGateablePath,
  parseRepositoryName,
} from "../gate/napier-gate.mjs";
import { normalizeGithubWebhook } from "../src/lib/production-signals";

describe("gate cli", () => {
  test("reads owner/repo from both remote URL shapes", () => {
    expect(parseRepositoryName("git@github.com:acme/shop.git")).toBe("acme/shop");
    expect(parseRepositoryName("https://github.com/acme/shop.git")).toBe("acme/shop");
    expect(parseRepositoryName("https://github.com/acme/shop")).toBe("acme/shop");
    expect(parseRepositoryName("git@gitlab.com:acme/shop.git")).toBeNull();
  });

  test("gates only source files", () => {
    expect(isGateablePath("src/lib/billing.ts")).toBe(true);
    expect(isGateablePath("src/app.tsx")).toBe(true);
    expect(isGateablePath("README.md")).toBe(false);
    expect(isGateablePath("../outside.ts")).toBe(false);
  });

  test("only a block verdict fails the build", () => {
    expect(exitCodeForVerdict("block")).toBe(1);
    expect(exitCodeForVerdict("warn")).toBe(0);
    expect(exitCodeForVerdict("clear")).toBe(0);
    expect(exitCodeForVerdict("garbage")).toBe(2);
  });

  test("builds a valid MCP call with the exact contents", () => {
    const body = buildGateRequest({
      repository: "acme/shop",
      ref: "abc123",
      changes: [{ path: "src/lib/util.ts", before: "export const a = 1;", after: "export const b = 1;" }],
    });
    expect(body.method).toBe("tools/call");
    expect(body.params.name).toBe("napier_blast_radius");
    expect(body.params.arguments.repository).toBe("acme/shop");
    expect(body.params.arguments.ref).toBe("abc123");
    expect(body.params.arguments.changes[0].after).toBe("export const b = 1;");
  });

  test("formats a report an engineer can act on", () => {
    const text = formatGateReport({
      verdict: "block",
      summary: "Do not commit yet: a dependent imports formatTotal",
      reasons: ["BLOCK · src/routes/api/checkout.ts:2 imports formatTotal"],
      verification: { tests: ["tests/billing.test.ts"] },
      outstandingPredictions: { pending: 2 },
      needsReanalysis: false,
    });
    expect(text).toContain("BLOCK");
    expect(text).toContain("checkout.ts:2");
    expect(text).toContain("tests/billing.test.ts");
    expect(text).toContain("never got a CI outcome");
  });
});

describe("outcome refs close the loop", () => {
  const payload = {
    repository: { full_name: "acme/shop" },
    head_commit: { after: "sha-push-1", id: "sha-push-1", timestamp: "2026-12-01T10:00:00Z" },
    commits: [],
  };

  test("a push outcome carries the commit it is about", () => {
    const signal = normalizeGithubWebhook("push", "d1", payload);
    expect(signal.ref).toBe("sha-push-1");
  });

  test("a check_run outcome carries its head sha", () => {
    const signal = normalizeGithubWebhook(
      "check_run",
      "d2",
      {
        repository: { full_name: "acme/shop" },
        check_run: { name: "ci", status: "completed", conclusion: "failure", head_sha: "sha-check-1" },
      },
    );
    expect(signal.ref).toBe("sha-check-1");
    expect(signal.severity).toBe("error");
  });

  test("a pull_request signal carries its head sha", () => {
    const signal = normalizeGithubWebhook(
      "pull_request",
      "d3",
      {
        repository: { full_name: "acme/shop" },
        pull_request: { number: 7, title: "t", head: { sha: "sha-pr-1" }, changed_files_list: ["src/a.ts"] },
      },
    );
    expect(signal.ref).toBe("sha-pr-1");
    expect(signal.paths).toEqual(["src/a.ts"]);
  });
});
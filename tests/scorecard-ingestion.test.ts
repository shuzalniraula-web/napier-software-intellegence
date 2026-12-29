import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { normalizeGithubWebhook } from "../src/lib/production-signals";
import { hashGraphSlice } from "../src/lib/graph-slice-hash";
import { parseLessonArtifactId } from "../src/lib/scorecard-explorer";
import type { RepoAnalysis } from "../src/lib/analysis/types";

const file = (path: string, imports: string[] = [], exports: string[] = []) =>
  ({
    path,
    language: "typescript",
    loc: 10,
    packageDir: "",
    role: "module",
    imports: imports.map((target) => ({
      specifier: target,
      line: 1,
      kind: "internal",
      target,
      typeOnly: false,
      dynamic: false,
    })),
    exports,
    functions: [],
    classes: [],
    envVars: [],
    services: [],
    resources: [],
    symbols: [],
  }) as unknown as RepoAnalysis["files"][number];

const analysis = {
  ref: "abc123",
  files: [
    file("src/a.ts", ["src/b.ts"], ["a"]),
    file("src/b.ts", [], ["b"]),
    file("src/c.ts", ["src/a.ts"], ["c"]),
    file("src/unrelated.ts", [], ["u"]),
  ],
} as unknown as RepoAnalysis;

describe("graph slice hash", () => {
  test("deterministic for the same slice, changes when the slice changes", () => {
    const h1 = hashGraphSlice(analysis, ["src/a.ts"]);
    const h2 = hashGraphSlice(analysis, ["src/a.ts"]);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{32}$/);
    // Importer c.ts is in a's slice; changing b's exports changes the hash.
    const changed = {
      ...analysis,
      files: analysis.files.map((f) => (f.path === "src/b.ts" ? { ...f, exports: ["b2"] } : f)),
    } as unknown as RepoAnalysis;
    expect(hashGraphSlice(changed, ["src/a.ts"])).not.toBe(h1);
    // Unrelated files do not affect the slice hash.
    const unrelated = {
      ...analysis,
      files: analysis.files.map((f) => (f.path === "src/unrelated.ts" ? { ...f, exports: ["u2"] } : f)),
    } as unknown as RepoAnalysis;
    expect(hashGraphSlice(unrelated, ["src/a.ts"])).toBe(h1);
  });

  test("null when there is no analysis or no focused file exists", () => {
    expect(hashGraphSlice(null, ["src/a.ts"])).toBeNull();
    expect(hashGraphSlice(analysis, ["src/missing.ts"])).toBeNull();
    expect(hashGraphSlice(analysis, [])).toBeNull();
  });
});

describe("webhook ingestion capture", () => {
  const checkRunPayload = {
    repository: { full_name: "owner/repo" },
    check_run: {
      name: "ci",
      status: "completed",
      conclusion: "failure",
      head_sha: "ABCDEF1234",
      started_at: "2026-12-29T10:00:00Z",
      completed_at: "2026-12-29T10:02:30Z",
      check_suite: { head_branch: "feat/payments" },
      pull_requests: [{ number: 42 }],
      output: {
        title: "tests failed",
        summary: "1 failed, 9 passed. token was sk-1234567890abcdef in logs",
        text: "x".repeat(5000),
      },
    },
  };

  test("captures branch, computed duration, redacted bounded log excerpt", () => {
    const signal = normalizeGithubWebhook("check_run", "delivery-1", checkRunPayload);
    expect(signal.branch).toBe("feat/payments");
    expect(signal.durationMs).toBe(150_000);
    expect(signal.logExcerpt).toBeTruthy();
    expect(signal.logExcerpt!.length).toBeLessThanOrEqual(2000);
    expect(signal.logExcerpt).not.toContain("sk-1234567890abcdef");
    expect(signal.logExcerpt).toContain("[redacted]");
    expect(signal.ref).toBe("ABCDEF1234");
  });

  test("legacy-style events without the fields stay honest nulls", () => {
    const signal = normalizeGithubWebhook("push", "d2", {
      repository: { full_name: "o/r" },
      ref: "refs/heads/main",
      head_commit: { id: "deadbeef", timestamp: "2026-12-29T10:00:00Z" },
      commits: [],
    });
    expect(signal.durationMs).toBeNull();
    expect(signal.logExcerpt).toBeNull();
    expect(signal.branch).toBe("main");
  });
});

describe("artifact page honesty guards", () => {
  test("no floating board; resolver enforces repo access for scorecard records", () => {
    const page = readFileSync("src/routes/artifact.$id.tsx", "utf8");
    expect(page).not.toContain("NykstBoard");
    expect(page).not.toContain("floating Napier");
    expect(page).toContain("Raw evidence (redacted)");
    const api = readFileSync("src/routes/api.artifact.$id.ts", "utf8");
    expect(api).toContain("authorizeRepoAccess");
    expect(api).toContain("artifact-");
    expect(api).toContain("outcomeBreak");
  });
});

describe("artifact id parsing", () => {
  test("lesson stable ids decode back to their repo", () => {
    const parsed = parseLessonArtifactId("owner_2Frepo|src_2Flib_2Fauth.ts|protected-path");
    expect(parsed?.repository).toBe("owner/repo");
    expect(parsed?.path).toBe("src/lib/auth.ts");
    expect(parsed?.kind).toBe("protected-path");
    expect(parseLessonArtifactId("not-a-lesson-id")).toBeNull();
    expect(parseLessonArtifactId("just-a-session-id")).toBeNull();
  });
});

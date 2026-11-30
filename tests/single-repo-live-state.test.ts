import { describe, expect, test } from "bun:test";
import { liveStateFromSnapshot } from "../src/lib/single-repo-live-state";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const now = Date.parse("2026-12-01T12:00:00Z");
const snapshot = {
  repository: { full_name: "octo/shop" },
  history: {
    generatedAt: "2026-12-01",
    limitations: [],
    commits: [
      { sha: "a", message: "Fix retry backoff", author: "ada", date: "2026-11-30T12:00:00Z", files: ["src/checkout/retry.ts"] },
      { sha: "b", message: "Update docs", author: "lin", date: "2026-11-30T12:00:00Z", files: ["docs/readme.md"] },
    ],
    pullRequests: [],
  },
  issues: [
    { title: "Retry double charges", body: "src/checkout/retry.ts", labels: ["critical"], updated_at: "2026-11-30T12:00:00Z" },
  ],
} as unknown as RepositorySnapshot;

describe("single-repo live state", () => {
  test("is node-scoped and repository-sourced", () => {
    const state = liveStateFromSnapshot(snapshot, ["src/checkout/retry.ts"], now);
    expect(state).not.toBeNull();
    expect(state!.source).toBe("repository");
    expect(state!.path).toBe("src/checkout/retry.ts");
    expect(state!.critical).toBeGreaterThan(0);
    expect(state!.score).toBeLessThan(100);
  });

  test("ignores unrelated paths", () => {
    const state = liveStateFromSnapshot(snapshot, ["src/ads/banner.ts"], now);
    expect(state!.signals).toBe(0);
    expect(state!.score).toBe(100);
  });

  test("returns null for a pathless node", () => {
    expect(liveStateFromSnapshot(snapshot, [], now)).toBeNull();
  });
});

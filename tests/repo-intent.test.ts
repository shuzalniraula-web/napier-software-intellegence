import { describe, expect, test } from "bun:test";
import { buildRepoIntentBrief } from "../src/lib/repo-intent";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const now = Date.parse("2026-01-10T12:00:00Z");
const snapshot = {
  repository: { full_name: "octo/shop" },
  issues: [{ title: "Checkout retry double charge", body: "retry" }],
  history: {
    generatedAt: "2026-01-10",
    limitations: [],
    commits: [
      { sha: "aaa", message: "Revert checkout retry", author: "ada", date: "2026-01-09", files: ["src/checkout/retry.ts"] },
      { sha: "bbb", message: "Update docs", author: "lin", date: "2026-01-02", files: ["docs/readme.md"] },
    ],
    pullRequests: [
      { number: 7, title: "Decide retry policy", author: "ada", state: "merged", mergedAt: "2026-01-08", files: ["src/checkout/retry.ts"], closes: [] },
    ],
  },
} as unknown as RepositorySnapshot;

const base = {
  snapshot,
  role: "engineer",
  perspectiveId: "staff_architect",
  perspectiveName: "Staff Architect",
  perspectiveFocus: "Architecture consistency and reliability",
  now,
};

describe("single-repo ambient brief", () => {
  test("turns repository history into signals with its own citations", () => {
    const brief = buildRepoIntentBrief({ ...base, questions: [] });
    expect(brief.signalsRead).toBe(4);
    expect(brief.items.length).toBeGreaterThan(0);
    expect(brief.items[0]?.id).toBe("S1");
    expect(brief.items[0]?.source).toBe("github");
  });

  test("uses saved questions as intent topics", () => {
    const brief = buildRepoIntentBrief({
      ...base,
      questions: [
        { question: "Why does checkout retry payments?", created_at: "2026-01-07T10:00:00Z" },
      ],
    });
    expect(brief.topics).toContain("checkout");
    expect(brief.questionsRead).toBe(1);
    expect(brief.items.some((item) => item.why.includes("asked before"))).toBe(true);
  });

  test("stays bounded to three items", () => {
    const brief = buildRepoIntentBrief({ ...base, questions: [] });
    expect(brief.items.length).toBeLessThanOrEqual(3);
  });
});

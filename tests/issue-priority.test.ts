import { describe, expect, test } from "bun:test";
import { issuePriority, rankIssues } from "../src/lib/issue-priority";

const issues = [
  { title: "Docs wording", state: "open", severity: "Low", likelyFiles: ["docs/x.md"] },
  { title: "Checkout retry fails", state: "open", severity: "Critical", likelyFiles: ["src/checkout.ts"] },
  { title: "Old pricing flag", state: "closed", severity: "Critical", likelyFiles: ["src/pricing.ts"] },
];

describe("silent issue priority", () => {
  test("puts open, severe, relevant work first", () => {
    const ranked = rankIssues(issues, [
      { question: "Why does checkout retry payments?" },
    ]);
    expect(ranked[0]?.title).toBe("Checkout retry fails");
    expect(issuePriority(issues[1]!, ["checkout"])).toBeGreaterThan(
      issuePriority(issues[2]!, ["checkout"]),
    );
  });

  test("still prioritises open work with no demonstrated intent", () => {
    const ranked = rankIssues(issues, []);
    expect(ranked[0]?.state).toBe("open");
    expect(issuePriority(issues[1]!, [])).toBeGreaterThan(issuePriority(issues[0]!, []));
  });
});

import { describe, expect, test } from "bun:test";
import { joinOutcomes, outcomeBreak } from "../src/lib/consequence-ledger";
import { normalizeGithubWebhook } from "../src/lib/production-signals";

describe("Phase 3 learn loop", () => {
  test("workflow conclusions become resolvable outcomes", () => {
    const failed = normalizeGithubWebhook(
      "workflow_run",
      "d1",
      {
        repository: { full_name: "octo/shop" },
        workflow_run: { name: "CI", conclusion: "failure" },
      },
    );
    const passed = normalizeGithubWebhook(
      "workflow_run",
      "d2",
      {
        repository: { full_name: "octo/shop" },
        workflow_run: { name: "CI", conclusion: "success" },
      },
    );
    expect(failed.severity).toBe("error");
    expect(failed.summary).toContain("failed");
    expect(outcomeBreak({ repository: "octo/shop", eventType: "workflow_run", summary: failed.summary, severity: failed.severity })).toBe(true);
    expect(outcomeBreak({ repository: "octo/shop", eventType: "workflow_run", summary: passed.summary, severity: passed.severity })).toBe(false);
  });

  test("a stable ref resolves the right prediction outcome", () => {
    const joined = joinOutcomes(
      [
        { at: "2026-11-28T10:00:00Z", props: { repository: "octo/shop", path: "src/a.ts", ref: "draft-a" } },
        { at: "2026-11-28T10:01:00Z", props: { repository: "octo/shop", path: "src/b.ts", ref: "draft-b" } },
      ],
      [
        { at: "2026-11-28T11:00:00Z", props: { repository: "octo/shop", ref: "draft-b", severity: "error", summary: "CI failed" } },
        { at: "2026-11-28T11:01:00Z", props: { repository: "octo/shop", ref: "draft-a", severity: "info", summary: "CI passed" } },
      ],
    );
    expect(joined[0]?.outcome?.ref).toBe("draft-a");
    expect(joined[1]?.outcome?.ref).toBe("draft-b");
  });
});

import { describe, expect, test } from "bun:test";
import {
  backfillVerdict,
  checkRunOutcome,
  joinOutcomes,
  outcomeBreak,
} from "../src/lib/consequence-ledger";

describe("backfill helpers (real PR history -> consequence ledger)", () => {
  test("gate verdicts map onto the ledger prediction vocabulary", () => {
    expect(backfillVerdict("clear")).toBe("safe");
    expect(backfillVerdict("warn")).toBe("risk");
    expect(backfillVerdict("block")).toBe("breaking");
  });

  test("checkRunOutcome: any completed failure means the merged PR broke", () => {
    expect(
      checkRunOutcome([
        { status: "completed", conclusion: "success" },
        { status: "completed", conclusion: "failure" },
      ]),
    ).toBe("break");
  });

  test("checkRunOutcome: successes with no failures held; empty/in-progress is unknown", () => {
    expect(checkRunOutcome([{ status: "completed", conclusion: "success" }])).toBe("clean");
    expect(checkRunOutcome([{ status: "completed", conclusion: "neutral" }])).toBe("clean");
    expect(checkRunOutcome([])).toBeNull();
    expect(checkRunOutcome([{ status: "in_progress", conclusion: null }])).toBeNull();
    expect(checkRunOutcome([{ status: "queued", conclusion: null }])).toBeNull();
    // Skipped/cancelled runs are not evidence either way.
    expect(checkRunOutcome([{ status: "completed", conclusion: "skipped" }])).toBeNull();
  });

  test("a backfilled merged-PR pair joins exactly and resolves as break/clean", () => {
    const prediction = {
      at: "2026-12-01T10:00:00.000Z",
      props: {
        repository: "acme/billing",
        path: "src/charge.ts",
        paths: ["src/charge.ts"],
        ref: "abc123head",
        verdict: "risk",
      },
    };
    const breakOutcome = {
      at: "2026-12-01T10:01:00.000Z",
      props: {
        repository: "acme/billing",
        ref: "abc123head",
        eventType: "workflow_run",
        severity: "error",
        summary: "Checks failed on the merge commit of PR #7",
        paths: ["src/charge.ts"],
      },
    };
    const [broken] = joinOutcomes([prediction], [breakOutcome]);
    expect(broken?.attribution).toBe("exact");
    expect(outcomeBreak(broken?.outcome ?? null)).toBe(true);

    const cleanOutcome = {
      ...breakOutcome,
      props: {
        ...breakOutcome.props,
        severity: "info",
        summary: "All checks passed on the merge commit of PR #7",
      },
    };
    const [held] = joinOutcomes([prediction], [cleanOutcome]);
    expect(held?.attribution).toBe("exact");
    expect(outcomeBreak(held?.outcome ?? null)).toBe(false);
  });

  test("an open PR backfill stays unresolved (still watching, never claimed)", () => {
    const prediction = {
      at: "2026-12-01T10:00:00.000Z",
      props: { repository: "acme/billing", path: "src/charge.ts", ref: "open1", verdict: "safe" },
    };
    const [entry] = joinOutcomes([prediction], []);
    expect(entry?.outcome).toBeNull();
    expect(outcomeBreak(entry?.outcome ?? null)).toBeNull();
  });
});

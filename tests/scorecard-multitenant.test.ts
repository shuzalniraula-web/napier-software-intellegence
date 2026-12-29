import { describe, expect, test } from "bun:test";
import {
  joinOutcomes,
  predictedBreakOf,
  repoLedgerRollup,
} from "../src/lib/consequence-ledger";
import { lessonFromStats } from "../src/lib/neural-consequence";

const at = (h: number) => new Date(Date.parse("2026-12-29T00:00:00Z") + h * 3_600_000).toISOString();

describe("normalized joins", () => {
  test("SHA refs match case-insensitively (exact tier)", () => {
    const joined = joinOutcomes(
      [{ at: at(0), props: { repository: "Owner/Repo", ref: "ABCDEF1234", verdict: "warn", path: "src/a.ts" } }],
      [
        {
          at: at(2),
          props: { repository: "owner/repo", ref: "abcdef1234", severity: "error", eventType: "workflow_run", summary: "CI failed" },
        },
      ],
    );
    expect(joined[0]!.attribution).toBe("exact");
  });

  test("PR number joins squash merges where SHAs differ", () => {
    const joined = joinOutcomes(
      [{ at: at(0), props: { repository: "o/r", ref: "headsha", prNumber: 42, verdict: "block", path: "src/a.ts" } }],
      [
        {
          at: at(5),
          props: { repository: "o/r", ref: "mergesha", prNumber: 42, severity: "info", summary: "tests passed" },
        },
      ],
    );
    expect(joined[0]!.attribution).toBe("exact");
    expect(joined[0]!.outcomeAt).toBe(at(5));
  });

  test("warn/block verdicts count as predicted breaks", () => {
    expect(predictedBreakOf({ verdict: "warn" })).toBe(true);
    expect(predictedBreakOf({ verdict: "block" })).toBe(true);
    expect(predictedBreakOf({ verdict: "clear" })).toBe(false);
    expect(predictedBreakOf({ verdict: "block", predictedBreak: false })).toBe(false);
  });
});

describe("per-repo rollup isolation", () => {
  test("two repos never leak into each other's counts", () => {
    const predictions = [
      { at: at(0), props: { repository: "alice/repo-a", ref: "a1", verdict: "block", path: "src/a.ts" } },
      { at: at(0), props: { repository: "bob/repo-b", ref: "b1", verdict: "clear", path: "src/b.ts" } },
    ];
    const outcomes = [
      { at: at(1), props: { repository: "alice/repo-a", ref: "a1", severity: "error", summary: "failed" } },
      { at: at(1), props: { repository: "bob/repo-b", ref: "b1", severity: "info", summary: "passed" } },
    ];
    const a = repoLedgerRollup(predictions, outcomes, "alice/repo-a");
    const b = repoLedgerRollup(predictions, outcomes, "bob/repo-b");
    expect(a).toMatchObject({ predictions: 1, outcomes: 1, resolved: 1, caught: 1, breaks: 1 });
    expect(b).toMatchObject({ predictions: 1, outcomes: 1, resolved: 1, caught: 0, breaks: 0 });
    expect(a.joined[0]!.prediction.repository).toBe("alice/repo-a");
    expect(b.joined[0]!.prediction.repository).toBe("bob/repo-b");
  });

  test("repo slug comparison is case-insensitive", () => {
    const rollup = repoLedgerRollup(
      [{ at: at(0), props: { repository: "Owner/Repo", ref: "x", verdict: "risk" } }],
      [{ at: at(1), props: { repository: "owner/repo", ref: "x", severity: "error", summary: "failed" } }],
      "OWNER/REPO",
    );
    expect(rollup.resolved).toBe(1);
    expect(rollup.caught).toBe(1);
  });
});

describe("lesson label thresholds", () => {
  const stats = (resolved: number, breaks: number) =>
    lessonFromStats({
      repository: "o/r",
      path: "src/a.ts",
      reviews: resolved,
      resolved,
      breaks,
      caught: breaks,
      misses: 0,
      falseAlarms: 0,
      baseRate: 0.25,
      firstAt: at(0),
      lastAt: at(1),
      evidenceRefs: [],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      calibration: null as any,
    } as never);

  test("resolved=2 stays unproven; resolved=3 can earn stable-path", () => {
    expect(stats(2, 0).kind).toBe("unproven");
    expect(stats(3, 0).kind).toBe("stable-path");
  });
});

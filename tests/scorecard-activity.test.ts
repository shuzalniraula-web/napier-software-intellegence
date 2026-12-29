import { describe, expect, test } from "bun:test";
import { buildActivityRecords, buildMetricRecords } from "../src/lib/scorecard-explorer";
import { calibrateRisk } from "../src/lib/calibrated-risk";
import type { LedgerEntry } from "../src/lib/consequence-ledger";
import type { ActivitySnapshotInput } from "../src/lib/scorecard-explorer";

const snapshot: ActivitySnapshotInput = {
  files: [
    { path: "src/a.ts", role: "module", loc: 42, language: "typescript", imports: [{ target: "src/b.ts" }] },
    { path: "src/b.ts", role: "module", loc: 7, language: "typescript", imports: [] },
  ],
  commits: [
    // normalized history shape
    { sha: "abc1234567890", message: "feat: pay\n\nbody", author: "alice", date: "2026-12-28T10:00:00Z", files: ["src/a.ts"] },
    // raw GitHub API shape
    { sha: "def456", commit: { message: "fix: nil", author: { name: "bob", date: "2026-12-27T10:00:00Z" } } },
  ],
  pullRequests: [
    { number: 7, title: "Add pay", author: "alice", state: "closed", mergedAt: "2026-12-28T11:00:00Z", files: ["src/a.ts"] },
    { number: 8, title: "WIP", state: "open", merged_at: null, user: { login: "bob" } },
  ],
  issues: [
    { number: 3, title: "Crash on save", state: "open", labels: [{ name: "bug" }, "p1"], updatedAt: "2026-12-28T12:00:00Z" },
  ],
};

describe("activity records", () => {
  test("files-mapped renders every snapshot file with role/lines/imports", () => {
    const { records, cardCount } = buildActivityRecords(snapshot, "files-mapped");
    expect(cardCount).toBe(2);
    expect(records[0]).toMatchObject({ title: "src/a.ts", status: "module" });
    expect(records[0]!.detail).toContain("42 lines");
    expect(records[0]!.path).toBe("src/a.ts");
  });

  test("commits handle both normalized and raw GitHub shapes", () => {
    const { records, cardCount } = buildActivityRecords(snapshot, "commits-tracked");
    expect(cardCount).toBe(2);
    expect(records[0]!.title).toBe("feat: pay");
    expect(records[0]!.ref).toBe("abc1234567890");
    expect(records[1]!.title).toBe("fix: nil");
    expect(records[1]!.at).toBe("2026-12-27T10:00:00Z");
  });

  test("pull requests expose merged state and number", () => {
    const { records } = buildActivityRecords(snapshot, "pull-requests-tracked");
    expect(records[0]).toMatchObject({ status: "merged", prNumber: 7 });
    expect(records[1]).toMatchObject({ status: "open", prNumber: 8 });
  });

  test("issues expose labels in both string and object form", () => {
    const { records } = buildActivityRecords(snapshot, "issues-tracked");
    expect(records[0]!.detail).toContain("bug");
    expect(records[0]!.detail).toContain("p1");
  });

  test("empty snapshot yields zero records, never invented rows", () => {
    const empty = buildActivityRecords(null, "files-mapped");
    expect(empty).toEqual({ records: [], cardCount: 0 });
  });
});

const entry = (verdict: string, broke: boolean, path = "src/a.ts"): LedgerEntry => ({
  at: "2026-12-29T00:00:00Z",
  prediction: { repository: "o/r", path, verdict, ref: "r1" },
  outcome: {
    repository: "o/r",
    severity: broke ? "error" : "info",
    summary: broke ? "ci failed" : "ci passed",
  },
  outcomeAt: "2026-12-29T01:00:00Z",
  attribution: "exact",
});

describe("accuracy-family records", () => {
  test("verdict-accuracy marks correct vs incorrect per pair", () => {
    const built = buildMetricRecords(
      {
        joined: [entry("block", true), entry("clear", true), entry("warn", false)],
        predictions: [],
        outcomes: [],
        lessons: [],
        summary: { lessons: 0, protectedPaths: 0, blindSpots: 0, stablePaths: 0 },
      },
      "verdict-accuracy",
    );
    expect(built.cardCount).toBe(3);
    expect(built.records.map((r) => r.status)).toEqual(["correct", "incorrect", "incorrect"]);
  });

  test("predicted-risk and calibration-state read from calibrated areas (warn counts as risky)", () => {
    const risk = calibrateRisk(
      [entry("warn", true), entry("clear", false), entry("clear", true)],
      [],
    );
    expect(risk.areas[0]?.predictedRisk).toBe("high");
    const input = {
      joined: [],
      predictions: [],
      outcomes: [],
      lessons: [],
      summary: { lessons: 0, protectedPaths: 0, blindSpots: 0, stablePaths: 0 },
      risk,
    };
    const predicted = buildMetricRecords(input, "predicted-risk");
    expect(predicted.records[0]).toMatchObject({ status: "high" });
    expect(predicted.records[0]!.detail).toContain("3 review(s)");
    const calibration = buildMetricRecords(input, "calibration-state");
    expect(calibration.records[0]!.status).toBe(risk.areas[0]!.calibration);
    expect(calibration.cardCount).toBe(risk.areas.length);
  });
});

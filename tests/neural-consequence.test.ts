import { describe, expect, test } from "bun:test";
import {
  buildConsequenceLessons,
  companyBaseRate,
  consequenceSummary,
  findLesson,
  forecastConsequence,
  forecastFromArea,
  lessonFromStats,
  retuneScore,
  wilsonLower,
} from "../src/lib/neural-consequence";
import type { LedgerEntry } from "../src/lib/consequence-ledger";

const NOW = Date.parse("2026-12-01T12:00:00Z");

function entry(
  verdict: "safe" | "risk" | "breaking",
  broke: boolean | null,
  path = "src/checkout/retry.ts",
  at = "2026-11-30T10:00:00Z",
  ref?: string,
): LedgerEntry {
  return {
    at,
    attribution: broke === null ? "none" : "repository",
    prediction: {
      repository: "octo/shop",
      path,
      verdict,
      score: verdict === "safe" ? 90 : 40,
      ref,
    },
    outcome:
      broke === null
        ? null
        : {
            repository: "octo/shop",
            eventType: "workflow_run",
            severity: broke ? "error" : "info",
            summary: broke ? "Workflow failed" : "Deploy passed",
            deliveryId: `delivery-${ref ?? "x"}`,
          },
  };
}

describe("wilson lower bound", () => {
  test("returns zero with no evidence", () => {
    expect(wilsonLower(0, 0)).toBe(0);
  });

  test("punishes small samples", () => {
    expect(wilsonLower(1, 1)).toBeLessThan(wilsonLower(50, 50));
  });

  test("never exceeds one", () => {
    expect(wilsonLower(100, 100)).toBeLessThanOrEqual(1);
  });
});

describe("consequence lessons", () => {
  test("a path that repeatedly breaks becomes protected", () => {
    const lessons = buildConsequenceLessons(
      [entry("risk", true), entry("risk", true), entry("breaking", true), entry("risk", false)],
      NOW,
    );
    const lesson = lessons[0]!;
    expect(lesson.kind).toBe("protected-path");
    expect(lesson.breaks).toBe(3);
    expect(lesson.caught).toBe(3);
    expect(lesson.riskMultiplier).toBeGreaterThan(1);
    expect(lesson.title).toContain("protected");
  });

  test("missed breaks become a blind spot, even when accuracy looks fine", () => {
    const lessons = buildConsequenceLessons(
      [entry("safe", true), entry("safe", true), entry("risk", true), entry("risk", false)],
      NOW,
    );
    expect(lessons[0]!.kind).toBe("blind-spot");
    expect(lessons[0]!.misses).toBe(2);
  });

  test("repeated false alarms become an over-guard lesson", () => {
    const lessons = buildConsequenceLessons(
      [entry("risk", false), entry("breaking", false), entry("risk", false)],
      NOW,
    );
    expect(lessons[0]!.kind).toBe("over-guard");
    expect(lessons[0]!.riskMultiplier).toBeLessThan(1);
  });

  test("stable paths learn to keep moving", () => {
    const lessons = buildConsequenceLessons(
      [entry("safe", false), entry("safe", false), entry("safe", false)],
      NOW,
    );
    expect(lessons[0]!.kind).toBe("stable-path");
    expect(lessons[0]!.lesson).toContain("none broke");
  });

  test("unresolved reviews stay unproven and neutral", () => {
    const lessons = buildConsequenceLessons([entry("risk", null), entry("safe", null)], NOW);
    expect(lessons[0]!.kind).toBe("unproven");
    expect(lessons[0]!.riskMultiplier).toBe(1);
    expect(lessons[0]!.confidence).toBe(0);
  });

  test("a multi-file change credits every path it touched, not just the first", () => {
    const multi = (paths: string[], ref: string) => {
      const base = entry("safe", false, paths[0], "2026-11-30T10:00:00Z", ref);
      return { ...base, prediction: { ...base.prediction, paths } };
    };
    const lessons = buildConsequenceLessons(
      [
        multi(["src/a.ts", "src/b.ts"], "pr-1"),
        multi(["src/b.ts", "src/c.ts"], "pr-2"),
        multi(["src/a.ts"], "pr-3"),
        multi(["src/a.ts", "src/b.ts"], "pr-4"),
      ],
      NOW,
    );
    const byPath = new Map(lessons.map((lesson) => [lesson.path, lesson]));
    // src/a.ts and src/b.ts each appear in three resolved changes, so both
    // graduate out of "unproven" (label threshold is >=3 resolved);
    // src/c.ts appears once and stays watching. Grouping by the singular
    // first path alone left all three unproven.
    expect(byPath.get("src/a.ts")?.resolved).toBe(3);
    expect(byPath.get("src/a.ts")?.kind).toBe("stable-path");
    expect(byPath.get("src/b.ts")?.resolved).toBe(3);
    expect(byPath.get("src/b.ts")?.kind).toBe("stable-path");
    expect(byPath.get("src/c.ts")?.resolved).toBe(1);
    expect(byPath.get("src/c.ts")?.kind).toBe("unproven");
  });

  test("lesson ids are stable for the same facts", () => {
    const input = {
      repository: "octo/shop",
      path: "src/checkout/retry.ts",
      reviews: 3,
      resolved: 3,
      breaks: 2,
      caught: 2,
      misses: 0,
      falseAlarms: 1,
      baseRate: 0.3,
      firstAt: "2026-11-28T10:00:00Z",
      lastAt: "2026-11-30T10:00:00Z",
      evidenceRefs: [],
    };
    expect(lessonFromStats(input, NOW).id).toBe(lessonFromStats(input, NOW).id);
  });

  test("older evidence lowers confidence but never invents it", () => {
    const input = {
      repository: "octo/shop",
      path: null,
      reviews: 8,
      resolved: 8,
      breaks: 6,
      caught: 5,
      misses: 1,
      falseAlarms: 2,
      baseRate: 0.3,
      firstAt: "2025-01-01T10:00:00Z",
      lastAt: "2025-01-02T10:00:00Z",
      evidenceRefs: [],
    };
    expect(lessonFromStats(input, NOW).confidence).toBeLessThan(
      lessonFromStats(input, Date.parse("2025-01-03T10:00:00Z")).confidence,
    );
  });

  test("company base rate is smoothed, never zero or one", () => {
    expect(companyBaseRate([])).toBe(0.5);
    expect(companyBaseRate([entry("safe", true)])).toBeLessThan(1);
  });

  test("evidence refs are preserved for audit", () => {
    const lessons = buildConsequenceLessons(
      [entry("risk", true, "src/a.ts", "2026-11-30T10:00:00Z", "draft-42")],
      NOW,
    );
    expect(lessons[0]!.evidenceRefs).toContain("draft-42");
    expect(lessons[0]!.evidenceRefs).toContain("delivery-draft-42");
  });
});

describe("consequence forecast", () => {
  const lessons = buildConsequenceLessons(
    [
      entry("block", true, "src/checkout/retry.ts"),
      entry("block", true, "src/checkout/retry.ts"),
      entry("clear", false, "src/checkout/retry.ts"),
      entry("clear", true, "src/checkout/retry.ts"),
    ],
    NOW,
  );

  test("matches an exact path before a repository lesson", () => {
    const withRepo = [
      ...lessons,
      lessonFromStats({
        repository: "octo/shop",
        path: null,
        reviews: 9,
        resolved: 9,
        breaks: 0,
        caught: 0,
        misses: 0,
        falseAlarms: 0,
        baseRate: 0.3,
        firstAt: "2026-11-30T10:00:00Z",
        lastAt: "2026-11-30T10:00:00Z",
        evidenceRefs: [],
      }),
    ];
    expect(findLesson(withRepo, "octo/shop", "src/checkout/retry.ts")?.scope).toBe("path");
  });

  test("uses the nearest parent path when no exact lesson exists", () => {
    const parent = [
      lessonFromStats({
        repository: "octo/shop",
        path: "src/checkout",
        reviews: 4,
        resolved: 4,
        breaks: 3,
        caught: 3,
        misses: 0,
        falseAlarms: 0,
        baseRate: 0.3,
        firstAt: "2026-11-30T10:00:00Z",
        lastAt: "2026-11-30T10:00:00Z",
        evidenceRefs: [],
      }),
    ];
    expect(findLesson(parent, "octo/shop", "src/checkout/new.ts")?.scope).toBe("prefix");
  });

  test("never claims a break probability without outcomes", () => {
    const empty = forecastConsequence([], "octo/shop", "src/a.ts");
    expect(empty.matched).toBe(false);
    expect(empty.breakProbability).toBeNull();
    expect(empty.riskMultiplier).toBe(1);
  });

  test("a learned break rate tightens the next guard score", () => {
    const forecast = forecastConsequence(lessons, "octo/shop", "src/checkout/retry.ts");
    expect(forecast.breakProbability).toBeGreaterThan(0);
    expect(retuneScore(60, forecast)).toBeGreaterThan(60);
    expect(forecast.headline).toContain("broke something");
  });

  test("an over-guard lesson loosens the next guard score", () => {
    const loose = buildConsequenceLessons(
      [entry("risk", false), entry("breaking", false), entry("risk", false)],
      NOW,
    );
    const forecast = forecastConsequence(loose, "octo/shop", "src/checkout/retry.ts");
    expect(retuneScore(60, forecast)).toBeLessThan(60);
  });

  test("client-side forecast works from the graph calibration card", () => {
    const forecast = forecastFromArea({
      repository: "octo/shop",
      path: "src/checkout/retry.ts",
      reviews: 4,
      resolved: 4,
      breaks: 3,
      correct: 4,
      accuracy: 100,
      predictedRisk: "high",
      calibration: "calibrated",
      evidenceCount: 5,
      lastAt: "2026-11-30T10:00:00Z",
    });
    expect(forecast.matched).toBe(true);
    expect(forecast.breakProbability).toBeGreaterThan(0);
  });

  test("summary reports honest coverage", () => {
    const summary = consequenceSummary(lessons);
    expect(summary.learned).toBe(1);
    expect(summary.protectedPaths).toBe(1);
    expect(summary.outcomesExplained).toBe(4);
    expect(summary.averageConfidence).toBeGreaterThan(0);
    // The gate's measurable track record travels with the summary.
    expect(summary.calibration.resolved).toBe(4);
    expect(summary.calibration.accuracy).toBe(0.75);
    expect(summary.calibration.gateRightPercent).toBe(100);
  });
});

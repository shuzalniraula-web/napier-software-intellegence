import { describe, expect, test } from "bun:test";
import { explainLesson } from "../src/lib/consequence-explain";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";

const lesson = (over: Partial<ConsequenceLesson>): ConsequenceLesson =>
  ({
    id: "x",
    repository: "acme/billing",
    path: "src/charge.ts",
    kind: "protected-path",
    title: "Treat this path as protected",
    lesson: "irrelevant here",
    confidence: 0.8,
    reviews: 12,
    resolved: 10,
    breaks: 4,
    caught: 3,
    misses: 1,
    falseAlarms: 0,
    breakRate: 0.4,
    breakRatePercent: 40,
    baseRate: 0.1,
    lift: 4,
    riskMultiplier: 1.5,
    firstAt: "2026-11-01T00:00:00Z",
    lastAt: "2026-12-01T00:00:00Z",
    evidenceRefs: [],
    calibration: {} as ConsequenceLesson["calibration"],
    ...over,
  }) as ConsequenceLesson;

describe("consequence explanations (plain language from measured numbers)", () => {
  test("protected path: what broke + how it was handled", () => {
    const ex = explainLesson(lesson({}));
    expect(ex.what).toContain("4 of 10 checked changes broke (40%)");
    expect(ex.what).toContain("protected");
    expect(ex.handled).toContain("caught 3");
    expect(ex.handled).toContain("missed (1)".replace(" (1)", " (1)"));
  });

  test("blind spot names the misses", () => {
    const ex = explainLesson(lesson({ kind: "blind-spot", misses: 2, caught: 0 }));
    expect(ex.what).toContain("said “safe” and it still broke");
    expect(ex.what).toContain("2 missed breaks");
  });

  test("over-guard names false alarms", () => {
    const ex = explainLesson(lesson({ kind: "over-guard", falseAlarms: 5, breaks: 0 }));
    expect(ex.what).toContain("crying wolf");
    expect(ex.handled).toContain("loosened");
  });

  test("stable path says none broke", () => {
    const ex = explainLesson(lesson({ kind: "stable-path", breaks: 0 }));
    expect(ex.what).toContain("none broke");
  });

  test("unproven never claims a lesson", () => {
    const ex = explainLesson(lesson({ kind: "unproven", resolved: 1, reviews: 3 }));
    expect(ex.what).toContain("Not enough evidence");
    expect(ex.handled).toContain("stays neutral");
  });
});

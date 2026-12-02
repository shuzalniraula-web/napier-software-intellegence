import { describe, expect, test } from "bun:test";
import {
  calibrate,
  calibrationSentence,
  companyCalibrationSentence,
  shapeFromPrediction,
  shapeFromVerdict,
  wilsonInterval,
} from "../src/lib/consequence-calibration";
import type { LedgerEntry } from "../src/lib/consequence-ledger";

function entry(
  verdict: string,
  breaks: boolean,
  attribution: "exact" | "path" | "repository" = "exact",
  extra: Record<string, unknown> = {},
): LedgerEntry {
  return {
    at: "2026-12-01T00:00:00Z",
    prediction: { repository: "acme/shop", path: "src/lib/billing.ts", verdict, ...extra },
    outcome: {
      repository: "acme/shop",
      eventType: "workflow_run",
      severity: breaks ? "error" : "info",
      summary: breaks ? "CI failed" : "CI passed",
    },
    attribution,
  };
}

describe("prediction shape", () => {
  test("the stated confidence is a property of the evidence", () => {
    expect(shapeFromVerdict({ verdict: "block", certain: 1 }).confidence).toBe(0.9);
    expect(shapeFromVerdict({ verdict: "block", evidenced: 1 }).confidence).toBe(0.75);
    expect(shapeFromVerdict({ verdict: "block" }).confidence).toBe(0.7); // a block claims breakage
    expect(shapeFromVerdict({ verdict: "warn", possible: 1 }).confidence).toBe(0.5);
    expect(shapeFromVerdict({ verdict: "warn", typed: 1 }).confidence).toBe(0.35);
    expect(shapeFromVerdict({ verdict: "clear" }).confidence).toBe(0.1);
  });

  test("only certain or evidenced evidence counts as a prediction of breakage", () => {
    expect(shapeFromVerdict({ verdict: "block", certain: 1 }).predictedBreak).toBe(true);
    expect(shapeFromVerdict({ verdict: "block", evidenced: 1 }).predictedBreak).toBe(true);
    expect(shapeFromVerdict({ verdict: "warn", possible: 1 }).predictedBreak).toBe(false);
    expect(shapeFromVerdict({ verdict: "clear" }).predictedBreak).toBe(false);
  });

  test("a stored prediction without a shape still predicts from its verdict", () => {
    const shape = shapeFromPrediction({ verdict: "block" });
    expect(shape.predictedBreak).toBe(true);
    expect(shape.confidence).toBe(0.7);
  });
});

describe("Wilson interval stays honest about small samples", () => {
  test("a wide interval on a small sample", () => {
    const small = wilsonInterval(1, 2);
    expect(small.center).toBe(0.5);
    expect(small.high - small.low).toBeGreaterThan(0.4);
  });

  test("a narrow interval on a large sample", () => {
    const large = wilsonInterval(310, 1000);
    expect(Math.round(large.center * 100)).toBe(31);
    expect(large.high - large.low).toBeLessThan(0.08);
  });

  test("an empty sample is not a zero rate", () => {
    expect(wilsonInterval(0, 0)).toEqual({ low: 0, high: 1, center: 0 });
  });
});

describe("calibration verifies the gate against reality", () => {
  test("correct, missed and false-alarm predictions are counted apart", () => {
    const calibration = calibrate([
      entry("block", true), // flagged and broke
      entry("block", true), // flagged and broke
      entry("clear", false), // cleared and held
      entry("clear", true), // broke but cleared — the expensive miss
      entry("block", false), // flagged but held — the noisy false alarm
    ]);
    expect(calibration.resolved).toBe(5);
    expect(calibration.breaks).toBe(3);
    expect(calibration.accuracy).toBe(3 / 5);
    expect(calibration.precision).toBe(2 / 3);
    expect(calibration.recall).toBe(2 / 3);
    expect(calibration.misses).toBe(1);
    expect(calibration.falseAlarms).toBe(1);
    expect(calibration.gateRightPercent).toBe(67);
    expect(calibration.breakRate?.center).toBe(0.6);
  });

  test("the Brier score rewards stated confidence that matches the outcome", () => {
    const perfect = calibrate([entry("block", true), entry("clear", false)]);
    // block → 0.7 confidence and it broke (miss 0.3); clear → 0.1 and held (miss 0.1)
    expect(perfect.brier).toBeCloseTo((0.3 ** 2 + 0.1 ** 2) / 2, 5);
    const overconfident = calibrate([
      { ...entry("block", false), prediction: { ...entry("block", false).prediction, confidence: 0.99 } },
    ]);
    expect(overconfident.brier).toBeCloseTo(0.99 ** 2, 5);
  });

  test("a stored clear verdict that predates the shape predicts no breakage", () => {
    const shape = shapeFromPrediction({ verdict: "clear" });
    expect(shape.predictedBreak).toBe(false);
    expect(shape.confidence).toBe(0.1);
  });

  test("an unresolved outcome is an open question, never a correct answer", () => {
    const calibration = calibrate([
      entry("block", true),
      {
        at: "2026-12-01T00:00:00Z",
        prediction: { repository: "acme/shop", path: "src/lib/billing.ts", verdict: "block" },
        outcome: null,
        attribution: "none",
      },
    ]);
    expect(calibration.resolved).toBe(1);
    expect(calibration.accuracy).toBe(1);
  });

  test("attribution is counted so the evidence line can be trusted", () => {
    const calibration = calibrate([
      entry("block", true, "exact"),
      entry("block", true, "path"),
      entry("clear", false, "repository"),
    ]);
    expect(calibration.attribution).toEqual({ exact: 1, causal: 1, repository: 1 });
  });
});

describe("the sentences", () => {
  test("a thin sample never reads like a fact", () => {
    const sentence = calibrationSentence(calibrate([entry("block", true)]));
    expect(sentence).toContain("±");
    expect(sentence).toContain("n=1");
  });

  test("no verified outcome says so plainly", () => {
    expect(calibrationSentence(calibrate([]))).toContain("No change has a verified outcome");
  });

  test("the company line carries every headline number", () => {
    const sentence = companyCalibrationSentence(
      calibrate([
        entry("block", true),
        entry("block", true),
        entry("clear", false),
        entry("clear", false),
        entry("clear", true),
      ]),
    );
    expect(sentence).toContain("5 verified outcomes");
    expect(sentence).toContain("right 80%");
    expect(sentence).toContain("broke 60%");
    expect(sentence).toContain("1 missed");
  });
});
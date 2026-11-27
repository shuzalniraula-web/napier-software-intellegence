import { describe, expect, test } from "bun:test";
import { effectiveBudget, tunePolicy } from "../src/lib/self-tuning-policy";
import { findKnowledgeGaps } from "../src/lib/knowledge-gaps";
import type { CalibratedArea } from "../src/lib/calibrated-risk";

const area = (overrides: Partial<CalibratedArea> = {}): CalibratedArea => ({
  repository: "octo/shop",
  path: "src/checkout/retry.ts",
  reviews: 4,
  resolved: 4,
  breaks: 3,
  correct: 1,
  accuracy: 25,
  predictedRisk: "low",
  calibration: "underconfident",
  evidenceCount: 5,
  lastAt: "2026-11-28T10:00:00Z",
  ...overrides,
});

describe("self-tuning guard", () => {
  test("tightens paths that missed breaks", () => {
    const tuned = tunePolicy([area()], 60);
    expect(tuned.budgets[0]?.score).toBe(75);
    expect(tuned.budgets[0]?.reason).toContain("Missed breaks");
    expect(effectiveBudget(tuned, "src/checkout/retry.ts", 60).score).toBe(75);
  });

  test("relaxes paths with repeated false alarms", () => {
    const tuned = tunePolicy(
      [
        area({
          breaks: 0,
          correct: 4,
          accuracy: 100,
          calibration: "overconfident",
          predictedRisk: "high",
        }),
      ],
      60,
    );
    expect(tuned.budgets[0]?.score).toBe(50);
  });

  test("unresolved paths keep the company policy", () => {
    const tuned = tunePolicy([area({ resolved: 0, accuracy: null, calibration: "unresolved" })], 60);
    expect(tuned.budgets).toHaveLength(0);
    expect(effectiveBudget(tuned, "src/checkout/retry.ts", 60).source).toBe("policy");
  });
});

describe("knowledge-gap detector", () => {
  test("repeated unanswered questions become gaps", () => {
    const gaps = findKnowledgeGaps(
      [
        { question: "Why does checkout retry payments?", at: "2026-11-27T10:00:00Z" },
        { question: "Why does checkout retry payments twice?", at: "2026-11-28T10:00:00Z" },
      ],
      ["Add billing webhook"],
    );
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.asked).toBe(2);
    expect(gaps[0]?.reason).toContain("no matching decision");
  });

  test("answered questions are not gaps", () => {
    const gaps = findKnowledgeGaps(
      [
        { question: "Why does checkout retry payments?", at: "2026-11-27T10:00:00Z" },
        { question: "Why does checkout retry payments twice?", at: "2026-11-28T10:00:00Z" },
      ],
      ["Why does checkout retry payments?"],
    );
    expect(gaps).toHaveLength(0);
  });
});

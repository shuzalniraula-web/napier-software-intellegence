import { describe, expect, test } from "bun:test";
import { buildBeforeYouActEnvelope } from "../src/lib/before-you-act";
import type { GraphNode } from "../src/lib/graph-data";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";

function lesson(overrides: Partial<ConsequenceLesson> = {}): ConsequenceLesson {
  return {
    id: "octo/shop|src/checkout/retry.ts|protected-path",
    repository: "octo/shop",
    path: "src/checkout/retry.ts",
    kind: "protected-path",
    title: "Treat this path as protected",
    lesson: "Changes to src/checkout/retry.ts broke something in about 67% of reviewed changes.",
    confidence: 0.72,
    reviews: 4,
    resolved: 3,
    breaks: 2,
    caught: 2,
    misses: 0,
    falseAlarms: 1,
    breakRate: 0.67,
    breakRatePercent: 67,
    baseRate: 0.25,
    lift: 2.68,
    riskMultiplier: 1.12,
    firstAt: "2026-11-20T10:00:00Z",
    lastAt: "2026-11-30T10:00:00Z",
    evidenceRefs: [],
    ...overrides,
  };
}

const node: GraphNode = {
  id: "file:src/checkout/retry.ts",
  kind: "file",
  label: "retry.ts",
  summary: "Checkout retry policy",
  owners: [],
  dependencies: [],
  dependents: [],
  blast: { level: "Low", services: 0, modules: 0, files: 0, teams: 0 },
  expandable: false,
  detail: {
    path: "src/checkout/retry.ts",
    language: "TypeScript",
    loc: 20,
    classes: [],
    functions: [],
    tests: [],
    history: [],
  },
};

describe("before you change — consequence memory", () => {
  test("attaches the learned lesson to the envelope", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "change the retry policy", [lesson()]);
    expect(envelope.consequence?.kind).toBe("protected-path");
    expect(envelope.consequence?.breaks).toBe(2);
    expect(envelope.consequence?.resolved).toBe(3);
    expect(envelope.consequence?.confidence).toBe(0.72);
  });

  test("raises a critical check for a protected path", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", [lesson()]);
    expect(
      envelope.inspectBeforeActing.some(
        (item) => item.title === "Treat this path as protected" && item.severity === "critical",
      ),
    ).toBe(true);
  });

  test("adds consequence history as direct evidence", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", [lesson()]);
    const evidence = envelope.evidence.find((item) => item.label === "Consequence history");
    expect(evidence?.strength).toBe("direct");
  });

  test("does not invent a lesson when there is no history", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", []);
    expect(envelope.consequence).toBeUndefined();
  });

  test("ignores unproven lessons", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", [
      lesson({ kind: "unproven", title: "Not enough outcomes yet" }),
    ]);
    expect(envelope.consequence).toBeUndefined();
  });

  test("ignores lessons for other paths", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", [
      lesson({ path: "src/ads/banner.ts" }),
    ]);
    expect(envelope.consequence).toBeUndefined();
  });

  test("an over-guarded path lowers the warning level", () => {
    const envelope = buildBeforeYouActEnvelope(node, null, "", [
      lesson({ kind: "over-guard", title: "Our guard cried wolf here" }),
    ]);
    expect(envelope.consequence?.kind).toBe("over-guard");
    expect(
      envelope.inspectBeforeActing.some(
        (item) => item.title === "Expect a routine change here" && item.severity === "watch",
      ),
    ).toBe(true);
  });
});

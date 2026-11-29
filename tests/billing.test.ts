import { describe, expect, test } from "bun:test";
import { allocate, valueRatio } from "../src/lib/billing";

describe("billing allocation", () => {
  test("prices known metrics and reports unpriced ones", () => {
    const result = allocate([
      { metric: "agent_call", quantity: 100, unit: "count" },
      { metric: "review", quantity: 5, unit: "count" },
      { metric: "custom", quantity: 3, unit: "count" },
    ]);
    expect(result.lines).toHaveLength(2);
    expect(result.subtotal).toBeCloseTo(0.25, 4);
    expect(result.unpriced).toEqual(["custom"]);
  });

  test("reports no ratio without allocation", () => {
    expect(valueRatio(0, 12, 3)).toBeNull();
    expect(valueRatio(0.25, 12, 3)).toBeGreaterThan(0);
  });
});

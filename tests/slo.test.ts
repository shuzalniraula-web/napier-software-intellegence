import { describe, expect, test } from "bun:test";
import { computeSlo, type Observation } from "../src/lib/slo";

const obs = (durationMs: number, ok = true): Observation => ({
  at: "2026-11-29T12:00:00Z",
  durationMs,
  ok,
});

describe("SLO instrumentation", () => {
  test("reports no data honestly", () => {
    const report = computeSlo([]);
    expect(report.budget).toBe("no data");
    expect(report.p95Ms).toBeNull();
  });

  test("computes p95, error rate and budget", () => {
    const report = computeSlo([obs(100), obs(200), obs(300), obs(400), obs(1000), obs(5000, false)]);
    expect(report.samples).toBe(6);
    expect(report.p95Ms).toBe(5000);
    expect(report.errorRate).toBeCloseTo(0.1667, 3);
    expect(report.budget).toBe("breached");
  });

  test("marks a fast healthy service", () => {
    const report = computeSlo([obs(80), obs(120), obs(90)]);
    expect(report.budget).toBe("healthy");
    expect(report.availability).toBe(1);
  });
});

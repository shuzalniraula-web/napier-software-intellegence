import { describe, expect, test } from "bun:test";
import { evaluateEvents, type EvalEvent } from "../src/lib/evaluation";

const now = Date.parse("2026-11-29T12:00:00Z");
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
const event = (overrides: Partial<EvalEvent> & { event: string }): EvalEvent => ({
  at: at(60),
  props: {},
  ...overrides,
});

describe("EEV evaluation harness", () => {
  test("reports insufficient coverage with no events", () => {
    const report = evaluateEvents([], 30, now);
    expect(report.coverage).toBe("insufficient");
    expect(report.score).toBeNull();
  });

  test("measures accuracy, risks caught and credits saved", () => {
    const report = evaluateEvents(
      [
        event({ event: "before_change_opened", sessionId: "s1", at: at(20) }),
        event({
          event: "change_reviewed",
          sessionId: "s1",
          at: at(18),
          props: { repository: "a/b", verdict: "risk", score: 40 },
        }),
        event({ event: "risk_caught", sessionId: "s1", at: at(17), props: { path: "src/a.ts" } }),
        event({
          event: "change_outcome",
          at: at(10),
          props: { repository: "a/b", severity: "error", eventType: "workflow_run", summary: "CI failed" },
        }),
        event({ event: "agent_run_started", at: at(5), props: { agents: 8, mode: "economy" } }),
        event({ event: "agent_run_started", at: at(4), props: { agents: 3, mode: "deep" } }),
      ],
      30,
      now,
    );
    expect(report.changesReviewed).toBe(1);
    expect(report.resolved).toBe(1);
    expect(report.accuracy).toBe(100);
    expect(report.risksCaught).toBe(1);
    expect(report.breaks).toBe(1);
    expect(report.medianTimeToRiskMs).toBe(120_000);
    expect(report.creditsSaved).toBe(7);
    expect(report.runsMeasured).toBe(1);
    expect(report.coverage).toBe("measured");
    expect(report.score).toBeGreaterThan(0);
  });
});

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

  test("measures how many real pushes consulted Nykst first", () => {
    const push = (overrides: Record<string, unknown>, atMinutesAgo: number) =>
      event({
        event: "change_outcome",
        at: at(atMinutesAgo),
        props: { repository: "a/b", eventType: "push", paths: ["src/a.ts"], ...overrides },
      });
    const report = evaluateEvents(
      [
        // Consulted: the same commit was reviewed before it was pushed.
        push({ ref: "sha-1" }, 30),
        // Consulted: the reviewed path is the pushed one, five minutes earlier.
        push({ ref: "sha-2" }, 28),
        // Not consulted: nothing reviewed this push.
        push({ ref: "sha-3", paths: ["src/c.ts"] }, 26),
        // Not consulted: a review exists, but for a different repository.
        push({ ref: "sha-4", paths: ["src/d.ts"] }, 24),
        event({
          event: "change_reviewed",
          at: at(31),
          props: { repository: "a/b", path: "src/a.ts", ref: "sha-1", verdict: "clear" },
        }),
        event({
          event: "change_reviewed",
          at: at(33),
          props: { repository: "a/b", path: "src/a.ts", verdict: "clear" },
        }),
        event({
          event: "change_reviewed",
          at: at(33),
          props: { repository: "x/y", path: "src/d.ts", verdict: "clear" },
        }),
      ],
      30,
      now,
    );
    expect(report.operations.consulted.pushes).toBe(4);
    expect(report.operations.consulted.consulted).toBe(2);
    expect(report.operations.consulted.value).toBe(50);
    expect(report.operations.consulted.coverage).toBe("measured");
  });

  test("does not count a stale review as consultation", () => {
    const report = evaluateEvents(
      [
        event({
          event: "change_outcome",
          at: at(10),
          props: { repository: "a/b", eventType: "push", ref: "sha-1", paths: ["src/a.ts"] },
        }),
        // Reviewed four days before the push: not plausibly the same change.
        event({
          event: "change_reviewed",
          at: at(6_000),
          props: { repository: "a/b", path: "src/a.ts", verdict: "clear" },
        }),
      ],
      30,
      now,
    );
    expect(report.operations.consulted.pushes).toBe(1);
    expect(report.operations.consulted.consulted).toBe(0);
    expect(report.operations.consulted.value).toBe(0);
  });

  test("reports consulted as not measured with no pushes observed", () => {
    const report = evaluateEvents(
      [event({ event: "change_reviewed", props: { repository: "a/b", path: "src/a.ts" } })],
      30,
      now,
    );
    expect(report.operations.consulted.pushes).toBe(0);
    expect(report.operations.consulted.value).toBeNull();
    expect(report.operations.consulted.coverage).toBe("insufficient");
  });

  test("compares break rate on paths with memory against paths without", () => {
    const outcome = (path: string, minutesAgo: number, severity: string) =>
      event({
        event: "change_outcome",
        at: at(minutesAgo),
        props: {
          repository: "a/b",
          eventType: "workflow_run",
          severity,
          summary: severity === "error" ? "CI failed" : "Deployed to production",
          paths: [path],
        },
      });
    const review = (path: string, minutesAgo: number) =>
      event({
        event: "change_reviewed",
        at: at(minutesAgo + 1),
        props: { repository: "a/b", path, verdict: "clear" },
      });
    const memory = new Set(["src/known.ts", "src/stable.ts"]);
    const report = evaluateEvents(
      [
        review("src/known.ts", 20),
        review("src/known.ts", 18),
        review("src/stable.ts", 16),
        review("src/unknown.ts", 14),
        review("src/unknown.ts", 12),
        review("src/unknown.ts", 10),
        // A failure touching the learned path, and a clean deploy on the stable one.
        outcome("src/known.ts", 19, "error"),
        outcome("src/stable.ts", 15, "info"),
        // Three failures, all on the path with no recorded memory.
        outcome("src/unknown.ts", 13, "error"),
        outcome("src/unknown.ts", 11, "error"),
        outcome("src/unknown.ts", 9, "error"),
      ],
      30,
      now,
      memory,
    );
    expect(report.operations.memory.withMemory.resolved).toBe(3);
    expect(report.operations.memory.withMemory.breaks).toBe(2);
    expect(report.operations.memory.withMemory.breakRate).toBe(67);
    expect(report.operations.memory.withoutMemory.resolved).toBe(3);
    expect(report.operations.memory.withoutMemory.breaks).toBe(3);
    expect(report.operations.memory.withoutMemory.breakRate).toBe(100);
    expect(report.operations.memory.value).toBe(33);
    expect(report.operations.memory.coverage).toBe("measured");
  });

  test("does not claim a memory effect with too few outcomes on either side", () => {
    const outcome = (path: string, minutesAgo: number) =>
      event({
        event: "change_outcome",
        at: at(minutesAgo),
        props: {
          repository: "a/b",
          eventType: "workflow_run",
          severity: "error",
          paths: [path],
        },
      });
    const review = (path: string, minutesAgo: number) =>
      event({
        event: "change_reviewed",
        at: at(minutesAgo + 1),
        props: { repository: "a/b", path, verdict: "clear" },
      });
    const report = evaluateEvents(
      [review("src/known.ts", 20), review("src/unknown.ts", 18), outcome("src/known.ts", 19)],
      30,
      now,
      new Set(["src/known.ts"]),
    );
    expect(report.operations.memory.coverage).toBe("insufficient");
    expect(report.operations.memory.value).toBeNull();
  });

  test("counts the closed loop: outcomes, retunes and inheritances", () => {
    const report = evaluateEvents(
      [
        event({
          event: "change_outcome",
          at: at(40),
          props: { repository: "a/b", eventType: "workflow_run", severity: "error", paths: [] },
        }),
        event({ event: "guard_retuned", at: at(39), props: { path: "src/a.ts", score: 75, delta: 15 } }),
        // Deliberately out of chronological order: the newest one comes second,
        // so the report must return the latest by time, not by array position.
        event({ event: "guard_retuned", at: at(38), props: { path: "src/b.ts", score: 60, delta: 0 } }),
        event({ event: "guard_retuned", at: at(2), props: { path: "src/c.ts", score: 90, delta: 20 } }),
        event({
          event: "lesson_inherited",
          at: at(37),
          props: { repository: "a/b", path: "src/a.ts", source: "nykst_consequence" },
        }),
      ],
      30,
      now,
    );
    expect(report.operations.loop.outcomes).toBe(1);
    expect(report.operations.loop.retuned).toBe(3);
    expect(report.operations.loop.inherited).toBe(1);
    // Latest by time, not by array order.
    expect(report.operations.loop.lastRetunedAt).toBe(at(2));
  });
});

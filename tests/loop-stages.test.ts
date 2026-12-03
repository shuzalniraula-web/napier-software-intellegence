import { describe, expect, test } from "bun:test";
import { buildStages, loopVerdict } from "../src/lib/loop-stages";

describe("loop stages", () => {
  test("a stage runs only when it has a real event", () => {
    const stages = buildStages(
      { checked: 44, outcome: 598, learned: 0, inherited: 0 },
      { checked: "2026-12-01T00:00:00Z", outcome: null, learned: null, inherited: null },
    );
    expect(stages[0]!.running).toBe(true);
    expect(stages[0]!.count).toBe(44);
    expect(stages[2]!.running).toBe(false);
    expect(stages[2]!.next).toContain("retunes itself");
  });

  test("the loop is closed only when every stage has fired", () => {
    expect(loopVerdict(buildStages({ checked: 1, outcome: 1, learned: 1, inherited: 1 }, {})).closed).toBe(true);
    expect(loopVerdict(buildStages({ checked: 1, outcome: 1, learned: 1, inherited: 0 }, {})).closed).toBe(false);
  });

  test("with nothing at all, it says so instead of inventing progress", () => {
    const result = loopVerdict(buildStages({ checked: 0, outcome: 0, learned: 0, inherited: 0 }, {}));
    expect(result.closed).toBe(false);
    expect(result.verdict).toContain("Nothing has happened yet");
  });

  test("names the stages that have not fired, so the gap is visible", () => {
    const result = loopVerdict(buildStages({ checked: 44, outcome: 598, learned: 1, inherited: 0 }, {}));
    expect(result.verdict).toContain("partly running");
    expect(result.verdict).toContain("inherited");
  });
});
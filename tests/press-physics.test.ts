import { describe, expect, test } from "bun:test";
import {
  compressionRatio,
  FIXED_DT,
  isSettled,
  massFromArea,
  MAX_FRAME_DT,
  pointerSpeed,
  RELEASE_TUNING,
  resolveSpring,
  springStep,
  type SpringState,
} from "../src/lib/press-physics";
import { COWORK_MAX_TASK_CHARS } from "../src/lib/cowork";

/**
 * Simulates a spring from an initial state and reports how far it travels in
 * each direction: `sink` is the deepest compression, `rebound` the highest
 * overshoot past the target.
 */
function simulate(
  state: SpringState,
  target: number,
  spring: ReturnType<typeof resolveSpring>,
  steps = 600,
) {
  let current = state;
  let sink = state.x;
  let rebound = state.x;
  for (let i = 0; i < steps; i += 1) {
    current = springStep(current, target, spring, FIXED_DT);
    sink = Math.min(sink, current.x);
    rebound = Math.max(rebound, current.x);
  }
  return { state: current, sink, rebound };
}

describe("press feel", () => {
  test("touch-down compresses a small element a little", () => {
    const ratio = compressionRatio({ area: 120 * 40, speed: 0 });
    expect(ratio).toBeGreaterThan(0.01);
    expect(ratio).toBeLessThan(0.06);
  });

  test("a faster press compresses a little deeper than a still one", () => {
    const still = compressionRatio({ area: 120 * 40, speed: 0 });
    const fast = compressionRatio({ area: 120 * 40, speed: 2 });
    expect(fast).toBeGreaterThan(still);
  });

  test("a larger element feels heavier and compresses less", () => {
    const small = massFromArea(120 * 40);
    const large = massFromArea(900 * 320);
    expect(large).toBeGreaterThan(small);
    expect(compressionRatio({ area: 120 * 40, speed: 0 })).toBeGreaterThan(
      compressionRatio({ area: 900 * 320, speed: 0 }),
    );
  });

  test("compression stays inside a visible, sane band", () => {
    for (const area of [1, 400, 40_000, 1_000_000, Number.NaN]) {
      for (const speed of [0, 0.5, 2, 50]) {
        const ratio = compressionRatio({ area, speed });
        expect(ratio).toBeGreaterThanOrEqual(0.012);
        expect(ratio).toBeLessThanOrEqual(0.075);
      }
    }
  });

  test("press spring settles without overshoot while held", () => {
    const compression = compressionRatio({ area: 120 * 40, speed: 0 });
    const spring = resolveSpring({ stiffness: 1500, dampingRatio: 1 }, massFromArea(120 * 40));
    const { state, sink } = simulate({ x: 0, v: 0 }, -compression, spring);
    expect(state.x).toBeCloseTo(-compression, 4);
    // No displacement deeper than the compressed target while the finger is down.
    expect(sink).toBeGreaterThanOrEqual(-compression - 0.001);
    // The very first frame already moves toward compression, never away from rest.
    const firstFrame = springStep({ x: 0, v: 0 }, -compression, spring, FIXED_DT);
    expect(firstFrame.x).toBeLessThan(0);
    expect(Math.abs(firstFrame.x)).toBeLessThan(compression);
  });

  test("release overshoots past rest, then settles", () => {
    const mass = massFromArea(120 * 40);
    const compression = compressionRatio({ area: 120 * 40, speed: 0 });
    const spring = resolveSpring(RELEASE_TUNING, mass);
    const { state, rebound } = simulate({ x: -compression, v: 0 }, 0, spring);
    // Overshoots above rest, i.e. above 0, that is what reads as physical.
    expect(rebound).toBeGreaterThan(0.0005);
    expect(rebound).toBeLessThan(compression * 0.6);
    expect(isSettled(state)).toBe(true);
  });

  test("max frame step keeps integration inside a frame budget", () => {
    expect(MAX_FRAME_DT).toBeGreaterThanOrEqual(FIXED_DT);
    expect(MAX_FRAME_DT).toBeLessThanOrEqual(1 / 30);
  });

  test("pointer speed is 0 when the pointer was still", () => {
    const now = 1000;
    const samples = [
      { x: 10, y: 10, t: 940 },
      { x: 10, y: 10, t: 990 },
      { x: 10, y: 10, t: now },
    ];
    expect(pointerSpeed(samples, now)).toBe(0);
  });

  test("pointer speed is measured from the recent movement window", () => {
    const now = 1000;
    const samples = [
      { x: 0, y: 0, t: 930 },
      { x: 40, y: 0, t: now },
    ];
    const speed = pointerSpeed(samples, now);
    // 40px over 70ms inside the 80ms window.
    expect(speed).toBeCloseTo(40 / 70, 3);
  });

  test("task ceiling is unchanged and generous", () => {
    expect(COWORK_MAX_TASK_CHARS).toBe(1400);
  });
});

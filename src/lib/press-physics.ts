/**
 * Pure spring physics for Napier's press feel.
 *
 * The layer that uses this module (src/components/PressPhysics.tsx) is a global,
 * delegated listener, so every interactive element in the product reacts the
 * same way: an instant first frame of compression on touch-down, then a real
 * spring that settles without bounce while held and overshoots slightly when
 * released.
 *
 * Nothing here touches the DOM, so the behaviour is unit-testable.
 */

/** A 1D spring: displacement from rest (x) and its rate of change (v). */
export type SpringState = { x: number; v: number };

/** Spring tuning expressed as stiffness + damping ratio (mass is applied later). */
export type SpringTuning = { stiffness: number; dampingRatio: number };

/** A fully resolved spring: damping is already converted into a force coefficient. */
export type SpringConfig = { stiffness: number; damping: number; mass: number };

/**
 * Press-down spring: stiff and critically damped, so the element reaches its
 * compressed size fast and never wobbles while the finger is down.
 */
export const PRESS_TUNING: SpringTuning = { stiffness: 1500, dampingRatio: 1 };

/**
 * Release spring: softer and under-damped, so the element travels back past its
 * resting size and settles — the small overshoot that reads as "physical".
 */
export const RELEASE_TUNING: SpringTuning = { stiffness: 520, dampingRatio: 0.55 };

/** Fixed integration step. Small enough to stay stable for stiff springs. */
export const FIXED_DT = 1 / 120;

/** Largest real-time delta we are willing to simulate in one frame. */
export const MAX_FRAME_DT = 1 / 30;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Derives an effective mass from the element's rendered area.
 * Large surfaces feel heavier: they sink less and settle more slowly.
 */
export function massFromArea(area: number) {
  if (!Number.isFinite(area) || area <= 0) return 1;
  return clamp(0.7 + Math.sqrt(area) / 190, 0.7, 3.2);
}

/**
 * How far the element compresses, as a fraction of its size.
 *
 * Speed matters: a fast, deliberate press compresses a little deeper than a
 * slow resting finger, which is what makes the response feel connected to the
 * input rather than canned. Heavier (larger) elements compress less.
 */
export function compressionRatio({
  area,
  speed,
}: {
  area: number;
  /** Pointer speed in px/ms at the moment of press. */
  speed: number;
}) {
  const mass = massFromArea(area);
  const base = 0.03;
  const speedBoost = 1 + clamp(speed / 2, 0, 1) * 0.6;
  const massRelief = 1 / (0.8 + mass * 0.25);
  return clamp(base * speedBoost * massRelief, 0.012, 0.075);
}

/** Converts stiffness + damping ratio + mass into the coefficients used by the integrator. */
export function resolveSpring(tuning: SpringTuning, mass: number): SpringConfig {
  const safeMass = clamp(mass, 0.2, 8);
  return {
    stiffness: tuning.stiffness,
    damping: tuning.dampingRatio * 2 * Math.sqrt(tuning.stiffness * safeMass),
    mass: safeMass,
  };
}

/**
 * One semi-implicit Euler step of a damped harmonic oscillator.
 * `target` is the displacement the spring is pulled toward.
 */
export function springStep(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dt: number,
): SpringState {
  const acceleration =
    (-config.stiffness * (state.x - target) - config.damping * state.v) / config.mass;
  const v = state.v + acceleration * dt;
  const x = state.x + v * dt;
  return { x, v };
}

/** True once the spring is visually still. */
export function isSettled(state: SpringState, epsilon = 0.0006) {
  return Math.abs(state.x) < epsilon && Math.abs(state.v) < epsilon * 12;
}

/**
 * Pointer speed in px/ms, measured from the recent movement history.
 * Returns 0 when the pointer was held still before pressing.
 */
export function pointerSpeed(
  samples: { x: number; y: number; t: number }[],
  now: number,
  windowMs = 80,
) {
  if (samples.length < 2) return 0;
  const newest = samples[samples.length - 1]!;
  let oldest = newest;
  for (const sample of samples) {
    if (now - sample.t <= windowMs) {
      oldest = sample;
      break;
    }
  }
  const dt = newest.t - oldest.t;
  if (dt <= 0) return 0;
  return Math.hypot(newest.x - oldest.x, newest.y - oldest.y) / dt;
}

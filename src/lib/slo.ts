/** Pure SLO math. Observations are real timings, never synthetic. */

export type Observation = {
  at: string;
  durationMs: number;
  ok: boolean;
};

export type SloReport = {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  errorRate: number | null;
  availability: number | null;
  budget: "healthy" | "warning" | "breached" | "no data";
  target: { latencyMs: number; availability: number; errorRate: number };
};

export const SLO_TARGET = { latencyMs: 2_000, availability: 0.99, errorRate: 0.01 };

function percentile(values: number[], fraction: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return Math.round(sorted[index]!);
}

export function computeSlo(
  observations: Observation[],
  target = SLO_TARGET,
): SloReport {
  if (!observations.length)
    return {
      samples: 0,
      p50Ms: null,
      p95Ms: null,
      errorRate: null,
      availability: null,
      budget: "no data",
      target,
    };
  const durations = observations.map((item) => item.durationMs);
  const ok = observations.filter((item) => item.ok).length;
  const errorRate = Number(((observations.length - ok) / observations.length).toFixed(4));
  const availability = Number((ok / observations.length).toFixed(4));
  const p95 = percentile(durations, 0.95);
  const breached = (p95 ?? 0) > target.latencyMs || errorRate > target.errorRate;
  const warning = (p95 ?? 0) > target.latencyMs * 0.75 || errorRate > target.errorRate * 0.5;
  return {
    samples: observations.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: p95,
    errorRate,
    availability,
    budget: breached ? "breached" : warning ? "warning" : "healthy",
    target,
  };
}

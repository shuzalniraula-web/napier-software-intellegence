/**
 * Live health per part of the system.
 *
 * A part's health is derived only from real workspace signals that touch its
 * path. No model, no guess, no invented score: the number is a transparent
 * penalty sum over observed severity and recency.
 */

export type HealthSignal = {
  path: string | null;
  repository: string | null;
  severity: string;
  occurred_at: string;
  source: string;
};

export type PartHealth = {
  path: string;
  repository: string | null;
  score: number;
  label: "healthy" | "watch" | "at risk";
  signals: number;
  critical: number;
  errors: number;
  warnings: number;
  lastAt: string | null;
  source?: "workspace" | "repository";
};

function penalty(severity: string) {
  if (severity === "critical") return 25;
  if (severity === "error") return 15;
  if (severity === "warning") return 6;
  return 1;
}

function recency(at: string, now: number) {
  const hours = (now - Date.parse(at)) / 3_600_000;
  if (!Number.isFinite(hours) || hours < 0) return 1;
  if (hours <= 24) return 1;
  if (hours <= 168) return 0.5;
  return 0.25;
}

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** True when a signal path belongs to the seed path (folder-aware, normalized). */
export function pathMatches(signalPath: string, seed: string) {
  const value = normalize(signalPath);
  const base = normalize(seed);
  return Boolean(value && base && (value === base || value.startsWith(`${base}/`) || base.startsWith(`${value}/`)));
}

export function computePartHealth(
  signals: HealthSignal[],
  paths: string[],
  now = Date.now(),
): PartHealth[] {
  const seeds = [...new Set(paths.map(normalize).filter(Boolean))];
  return seeds.map((path) => {
    const related = signals.filter((signal) => {
      if (!signal.path) return false;
      const value = normalize(signal.path);
      return value === path || value.startsWith(`${path}/`) || path.startsWith(`${value}/`);
    });
    let raw = 0;
    let critical = 0;
    let errors = 0;
    let warnings = 0;
    let lastAt: string | null = null;
    for (const signal of related) {
      raw += penalty(signal.severity) * recency(signal.occurred_at, now);
      if (signal.severity === "critical") critical += 1;
      else if (signal.severity === "error") errors += 1;
      else if (signal.severity === "warning") warnings += 1;
      if (!lastAt || Date.parse(signal.occurred_at) > Date.parse(lastAt)) lastAt = signal.occurred_at;
    }
    const score = Math.max(0, Math.min(100, Math.round(100 - raw)));
    return {
      path,
      repository: related.find((signal) => signal.repository)?.repository ?? null,
      score,
      label: score >= 80 ? "healthy" : score >= 50 ? "watch" : "at risk",
      signals: related.length,
      critical,
      errors,
      warnings,
      lastAt,
      source: "workspace",
    };
  });
}

/** Whole-workspace health = the weakest parts, not an optimistic average. */
export function workspaceHealth(parts: PartHealth[]) {
  if (!parts.length) return { score: 100, label: "healthy" as const, parts: 0 };
  const score = Math.min(...parts.map((part) => part.score));
  return {
    score,
    label: score >= 80 ? ("healthy" as const) : score >= 50 ? ("watch" as const) : ("at risk" as const),
    parts: parts.length,
  };
}

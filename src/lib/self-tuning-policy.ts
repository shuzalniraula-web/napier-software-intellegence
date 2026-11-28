import type { CalibratedArea } from "@/lib/calibrated-risk";
import { pathMatches } from "@/lib/part-health";

/**
 * The guard learns from this company's own prediction/outcome history.
 * Nothing is invented: a path only moves when real outcomes resolved there.
 */

export type TunedBudget = {
  path: string;
  score: number;
  delta: number;
  accuracy: number | null;
  calibration: string;
  resolved: number;
  breaks: number;
  reason: string;
};

export type TunedPolicy = {
  budgets: TunedBudget[];
  changes: number;
};

export function tunePolicy(areas: CalibratedArea[], baseScore: number): TunedPolicy {
  const budgets = areas
    .filter((area) => area.path && area.resolved > 0)
    .map((area) => {
      const breakRate = area.breaks / area.resolved;
      let delta = 0;
      let reason = "Calibrated on observed outcomes — budget unchanged.";
      if (area.calibration === "underconfident" || breakRate > 0.5) {
        delta = 15;
        reason = `Missed breaks on this path (${area.breaks}/${area.resolved}) — guard tightened.`;
      } else if (area.calibration === "overconfident" && area.breaks === 0 && area.resolved >= 2) {
        delta = -10;
        reason = `Repeated false alarms with no breaks (${area.resolved} outcomes) — guard relaxed.`;
      }
      return {
        path: area.path!,
        score: Math.max(20, Math.min(95, baseScore + delta)),
        delta,
        accuracy: area.accuracy,
        calibration: area.calibration,
        resolved: area.resolved,
        breaks: area.breaks,
        reason,
      };
    });
  return { budgets, changes: budgets.filter((budget) => budget.delta !== 0).length };
}

/** Most specific learned budget wins for a node's path. */
export function effectiveBudget(tuned: TunedPolicy, path: string, baseScore: number) {
  const matches = tuned.budgets.filter((budget) => pathMatches(path, budget.path));
  const best = matches.sort((a, b) => b.path.length - a.path.length)[0];
  return {
    score: best?.score ?? baseScore,
    source: best ? "learned" as const : "policy" as const,
    reason: best?.reason ?? "No resolved outcomes for this path; company policy applies.",
  };
}

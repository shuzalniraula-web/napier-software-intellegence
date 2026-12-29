import {
  ledgerAccuracy,
  outcomeBreak,
  predictedBreakOf,
  type LedgerEntry,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import { pathMatches, type HealthSignal } from "@/lib/part-health";

export type CalibrationState =
  | "underconfident"
  | "overconfident"
  | "calibrated"
  | "unresolved";

export type CalibratedArea = {
  repository: string;
  path: string | null;
  reviews: number;
  resolved: number;
  breaks: number;
  correct: number;
  accuracy: number | null;
  predictedRisk: "high" | "low";
  calibration: CalibrationState;
  evidenceCount: number;
  lastAt: string;
};

export type CalibratedRisk = {
  overall: ReturnType<typeof ledgerAccuracy>;
  areas: CalibratedArea[];
};

function risky(prediction: PredictionProps) {
  // Unified vocabulary: safe/risk/breaking (MCP) and clear/warn/block
  // (PR gate) both count as predicted breaks where they claim one.
  return predictedBreakOf(prediction);
}

/**
 * Turns prediction/outcome pairs into per-area calibration. Areas are keyed by
 * the repository and code path from the *prediction* — outcomes do not carry a
 * code path, so this is stated honestly in the UI.
 */
export function calibrateRisk(
  entries: LedgerEntry[],
  evidence: HealthSignal[] = [],
): CalibratedRisk {
  const groups = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    const repository = entry.prediction.repository ?? "unknown repository";
    const path = entry.prediction.path ?? null;
    const key = `${repository}|${path ?? "*"}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  const areas: CalibratedArea[] = [...groups.entries()].map(([key, group]) => {
    const [repository, pathValue] = key.split("|");
    const path = pathValue && pathValue !== "*" ? pathValue : null;
    const stats = ledgerAccuracy(group);
    const falseAlarms = group.filter(
      (entry) => risky(entry.prediction) && outcomeBreak(entry.outcome) === false,
    ).length;
    const misses = group.filter(
      (entry) => !risky(entry.prediction) && outcomeBreak(entry.outcome) === true,
    ).length;
    const calibration: CalibrationState =
      stats.resolved === 0
        ? "unresolved"
        : misses > falseAlarms
          ? "underconfident"
          : falseAlarms > misses
            ? "overconfident"
            : "calibrated";
    const evidenceCount = path
      ? evidence.filter(
          (signal) =>
            (!repository || !signal.repository || signal.repository === repository) &&
            signal.path &&
            pathMatches(signal.path, path),
        ).length
      : evidence.filter((signal) => !repository || signal.repository === repository).length;
    return {
      repository: repository ?? "unknown repository",
      path,
      reviews: group.length,
      resolved: stats.resolved,
      breaks: stats.breaks,
      correct: stats.correct,
      accuracy: stats.accuracy,
      predictedRisk: group.some((entry) => risky(entry.prediction)) ? "high" : "low",
      calibration,
      evidenceCount,
      lastAt: group.reduce((latest, entry) => (entry.at > latest ? entry.at : latest), group[0]!.at),
    };
  });

  return {
    overall: ledgerAccuracy(entries),
    areas: areas.sort((a, b) => b.reviews - a.reviews || b.lastAt.localeCompare(a.lastAt)),
  };
}

/** Finds the most specific calibration card for a node's paths. */
export function calibrationForPaths(
  risk: CalibratedRisk | null,
  paths: string[],
): CalibratedArea | null {
  if (!risk) return null;
  return (
    risk.areas.find((area) => area.path && paths.some((path) => pathMatches(area.path!, path))) ??
    risk.areas.find((area) => !area.path && paths.length > 0) ??
    null
  );
}

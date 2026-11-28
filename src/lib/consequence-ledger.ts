/** Pure matching and scoring for the consequence ledger. */

export type PredictionProps = {
  repository?: string;
  path?: string;
  verdict?: string;
  score?: number;
  teamRepos?: number;
  reasons?: string[];
  /** Stable artifact/draft/PR reference used to resolve the right outcome. */
  ref?: string;
};

export type OutcomeProps = {
  repository?: string;
  eventType?: string;
  severity?: string;
  summary?: string;
  deliveryId?: string;
  ref?: string;
};

export type LedgerEntry = {
  at: string;
  prediction: PredictionProps;
  outcome: OutcomeProps | null;
};

const BREAK_EVENTS = new Set(["deployment_status", "workflow_run", "issues"]);
const BREAK_SEVERITIES = new Set(["error", "critical"]);

/** Maps an observed GitHub signal to whether the change actually broke. */
export function outcomeBreak(outcome: OutcomeProps | null): boolean | null {
  if (!outcome) return null;
  if (!outcome.repository) return null;
  if (BREAK_SEVERITIES.has(String(outcome.severity))) return true;
  if (BREAK_EVENTS.has(String(outcome.eventType)) && /fail|error|rollback|incident/i.test(outcome.summary ?? ""))
    return true;
  if (/success|passed|deployed/i.test(outcome.summary ?? "")) return false;
  return null;
}

/** Joins predictions to the closest matching outcome inside a time window. */
export function joinOutcomes(
  predictions: Array<{ at: string; props: PredictionProps }>,
  outcomes: Array<{ at: string; props: OutcomeProps }>,
  windowMs = 72 * 3_600_000,
): LedgerEntry[] {
  return predictions.map((prediction) => {
    const start = Date.parse(prediction.at);
    const candidates = outcomes.filter((outcome) => {
      const time = Date.parse(outcome.at) - start;
      return (
        time >= 0 &&
        time <= windowMs &&
        outcome.props.repository === prediction.props.repository
      );
    });
    const sameRef = candidates.filter(
      (outcome) =>
        Boolean(prediction.props.ref) &&
        outcome.props.ref === prediction.props.ref,
    );
    const pool = sameRef.length ? sameRef : candidates;
    const match = pool.reduce<(typeof pool)[number] | undefined>(
      (best, outcome) =>
        !best ||
        Math.abs(Date.parse(outcome.at) - start) < Math.abs(Date.parse(best.at) - start)
          ? outcome
          : best,
      undefined,
    );
    return { at: prediction.at, prediction: prediction.props, outcome: match?.props ?? null };
  });
}

export function ledgerAccuracy(entries: LedgerEntry[]) {
  const resolved = entries.filter((entry) => outcomeBreak(entry.outcome) !== null);
  let correct = 0;
  for (const entry of resolved) {
    const predictedBreak = entry.prediction.verdict === "breaking" || entry.prediction.verdict === "risk";
    if (predictedBreak === outcomeBreak(entry.outcome)) correct += 1;
  }
  return {
    recorded: entries.length,
    resolved: resolved.length,
    correct,
    accuracy: resolved.length ? Math.round((correct / resolved.length) * 100) : null,
    breaks: resolved.filter((entry) => outcomeBreak(entry.outcome)).length,
  };
}

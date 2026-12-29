import { calibrateRisk, type CalibratedRisk } from "@/lib/calibrated-risk";
import {
  joinOutcomes,
  outcomeBreak,
  predictedBreakOf,
  repoKey,
  repoLedgerRollup,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import type { HealthSignal } from "@/lib/part-health";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";
import { loadWorkspaceActivationEvents } from "@/lib/consequence-memory.server";

const WINDOW_MS = 30 * 24 * 3_600_000;

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** All Phase 2/3 learning inputs from one bounded read. When `repository`
    is given, learning counts are strictly that repo's (single-repo
    Scorecard) — never other repos' outcomes mixed into this repo's numbers. */
export async function loadWorkspaceLedger(workspaceId: string, repository?: string) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  // Workspace-scoped read (cap inside the workspace, chronological): the
  // old global ascending read returned the OLDEST 5,000 events across all
  // workspaces, so recent outcomes never reached calibration at all.
  const [{ signals }, { rows: events, repositories }] = await Promise.all([
    loadWorkspaceSignals(workspaceId, since, 500),
    loadWorkspaceActivationEvents(workspaceId, since),
  ]);
  const healthSignals: HealthSignal[] = signals.map((signal) => ({
    path: signal.path,
    repository: signal.repository_full_name,
    severity: signal.severity,
    occurred_at: signal.occurred_at,
    source: signal.source,
  }));

  const scoped = events.filter((row) => {
    const rowRepository = object(row.props)["repository"];
    if (repository)
      return typeof rowRepository === "string" && repoKey(rowRepository) === repoKey(repository);
    return typeof rowRepository !== "string" || !rowRepository || repositories.has(rowRepository);
  });
  const predictions = scoped
    .filter((row) => row.event === "change_reviewed")
    .map((row) => ({
      at: row.created_at,
      props: object(row.props) as unknown as PredictionProps,
      sessionId: row.session_id ?? null,
    }));
  const outcomes = scoped
    .filter((row) => row.event === "change_outcome")
    .map((row) => ({
      at: row.created_at,
      props: object(row.props) as unknown as OutcomeProps,
      sessionId: row.session_id ?? null,
    }));
  const rollup = repository ? repoLedgerRollup(predictions, outcomes, repository) : null;
  const joined = rollup ? rollup.joined : joinOutcomes(predictions, outcomes);
  const risk: CalibratedRisk = calibrateRisk(joined, healthSignals);
  const learning = rollup
    ? {
        predictions: rollup.predictions,
        outcomes: rollup.outcomes,
        resolved: rollup.resolved,
        caught: rollup.caught,
        lastOutcomeAt: rollup.lastOutcomeAt,
        repository,
      }
    : {
        predictions: predictions.length,
        outcomes: outcomes.length,
        resolved: joined.filter((entry) => outcomeBreak(entry.outcome) !== null).length,
        caught: joined.filter(
          (entry) => predictedBreakOf(entry.prediction) && outcomeBreak(entry.outcome) === true,
        ).length,
        lastOutcomeAt:
          outcomes.reduce((latest, outcome) => (outcome.at > latest ? outcome.at : latest), "") || null,
        repository: null as string | null,
      };
  return { healthSignals, risk, learning, signals, repositories };
}

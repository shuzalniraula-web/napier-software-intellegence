import { calibrateRisk, type CalibratedRisk } from "@/lib/calibrated-risk";
import {
  joinOutcomes,
  outcomeBreak,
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

/** All Phase 2/3 learning inputs from one bounded read. */
export async function loadWorkspaceLedger(workspaceId: string) {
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
    const repository = object(row.props)["repository"];
    return typeof repository !== "string" || !repository || repositories.has(repository);
  });
  const predictions = scoped
    .filter((row) => row.event === "change_reviewed")
    .map((row) => ({ at: row.created_at, props: object(row.props) as unknown as PredictionProps }));
  const outcomes = scoped
    .filter((row) => row.event === "change_outcome")
    .map((row) => ({ at: row.created_at, props: object(row.props) as unknown as OutcomeProps }));
  const joined = joinOutcomes(predictions, outcomes);
  const risk: CalibratedRisk = calibrateRisk(joined, healthSignals);
  const learning = {
    predictions: predictions.length,
    outcomes: outcomes.length,
    resolved: joined.filter((entry) => outcomeBreak(entry.outcome) !== null).length,
    caught: joined.filter(
      (entry) =>
        (entry.prediction.verdict === "risk" || entry.prediction.verdict === "breaking") &&
        outcomeBreak(entry.outcome) === true,
    ).length,
    lastOutcomeAt:
      outcomes.reduce((latest, outcome) => (outcome.at > latest ? outcome.at : latest), "") || null,
  };
  return { healthSignals, risk, learning, signals, repositories };
}

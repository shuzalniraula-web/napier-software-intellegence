import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { calibrateRisk, type CalibratedRisk } from "@/lib/calibrated-risk";
import {
  joinOutcomes,
  outcomeBreak,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import type { HealthSignal } from "@/lib/part-health";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

const WINDOW_MS = 30 * 24 * 3_600_000;

type ActivationRow = { event: string; props: Record<string, unknown>; created_at: string };

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function loadEvents(since: string) {
  const client = supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        gte(column: string, value: string): {
          in(column: string, values: string[]): {
            order(column: string, options: { ascending: boolean }): {
              limit(count: number): Promise<{
                data: ActivationRow[] | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
    };
  };
  return client
    .from("nykst_activation_events")
    .select("event, props, created_at")
    .gte("created_at", since)
    .in("event", ["change_reviewed", "change_outcome"])
    .order("created_at", { ascending: true })
    .limit(5_000);
}

/** All Phase 2/3 learning inputs from one bounded read. */
export async function loadWorkspaceLedger(workspaceId: string) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const [{ signals }, links, events] = await Promise.all([
    loadWorkspaceSignals(workspaceId, since, 500),
    supabaseAdmin
      .from("team_workspace_repositories")
      .select("repository_full_name")
      .eq("workspace_id", workspaceId)
      .limit(100),
    loadEvents(since),
  ]);

  const repositories = new Set(
    (links.data ?? []).map((row) => String(row.repository_full_name ?? "")).filter(Boolean),
  );
  const healthSignals: HealthSignal[] = signals.map((signal) => ({
    path: signal.path,
    repository: signal.repository_full_name,
    severity: signal.severity,
    occurred_at: signal.occurred_at,
    source: signal.source,
  }));

  const scoped = (events.data ?? []).filter((row) => {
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

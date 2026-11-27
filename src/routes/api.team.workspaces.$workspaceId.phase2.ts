import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { calibrateRisk } from "@/lib/calibrated-risk";
import {
  joinOutcomes,
  outcomeBreak,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import { json } from "@/lib/integrations/github";
import { computePartHealth, type HealthSignal } from "@/lib/part-health";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

const WINDOW_MS = 30 * 24 * 3_600_000;

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

type ActivationRow = { event: string; props: Record<string, unknown>; created_at: string };

function loadLedgerEvents(since: string) {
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

/** Phase 2 completion: live health per part + calibrated prediction risk. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/phase2")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const since = new Date(Date.now() - WINDOW_MS).toISOString();

          const [{ signals, source: signalSource }, contextRows, links, events] = await Promise.all([
            loadWorkspaceSignals(params.workspaceId, since, 500),
            loadWorkspaceContext(params.workspaceId),
            supabaseAdmin
              .from("team_workspace_repositories")
              .select("repository_full_name")
              .eq("workspace_id", params.workspaceId)
              .limit(100),
            loadLedgerEvents(since),
          ]);

          const repositories = new Set(
            (links.data ?? []).map((row) => String(row.repository_full_name ?? "")).filter(Boolean),
          );

          const paths = new Set<string>();
          for (const signal of signals) if (signal.path) paths.add(signal.path);
          for (const row of contextRows) {
            const analysis = object(object(row)["context"])["analysis"];
            const files = object(analysis)["files"];
            if (Array.isArray(files)) {
              for (const file of files.slice(0, 400)) {
                const path = object(file)["path"];
                if (typeof path === "string" && path) paths.add(path);
              }
            }
          }

          const healthSignals: HealthSignal[] = signals.map((signal) => ({
            path: signal.path,
            repository: signal.repository_full_name,
            severity: signal.severity,
            occurred_at: signal.occurred_at,
            source: signal.source,
          }));
          const health = computePartHealth(healthSignals, [...paths].slice(0, 500));

          const scopedEvents = (events.data ?? []).filter((row) => {
            const repository = object(row.props)["repository"];
            return typeof repository !== "string" || !repository || repositories.has(repository);
          });
          const predictions = scopedEvents
            .filter((row) => row.event === "change_reviewed")
            .map((row) => ({ at: row.created_at, props: object(row.props) as unknown as PredictionProps }));
          const outcomes = scopedEvents
            .filter((row) => row.event === "change_outcome")
            .map((row) => ({ at: row.created_at, props: object(row.props) as unknown as OutcomeProps }));
          const joined = joinOutcomes(predictions, outcomes);
          const risk = calibrateRisk(joined, healthSignals);
          const learning = {
            predictions: predictions.length,
            outcomes: outcomes.length,
            resolved: joined.filter((entry) => outcomeBreak(entry.outcome) !== null).length,
            caught: joined.filter(
              (entry) =>
                (entry.prediction.verdict === "risk" || entry.prediction.verdict === "breaking") &&
                outcomeBreak(entry.outcome) === true,
            ).length,
            lastOutcomeAt: outcomes.reduce(
              (latest, outcome) => (outcome.at > latest ? outcome.at : latest),
              "",
            ) || null,
          };

          return json({
            health,
            risk,
            learning,
            repositories: [...repositories],
            signalSource,
            generatedAt: new Date().toISOString(),
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  joinOutcomes,
  ledgerAccuracy,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";

type EventRow = {
  session_id: string;
  github_user_id: string | null;
  event: string;
  props: Record<string, unknown>;
  path: string | null;
  created_at: string;
};

const FUNNEL = [
  "app_opened",
  "repo_loaded",
  "workspace_opened",
  "repo_shared",
  "agent_run_started",
  "agent_report_ready",
  "before_change_opened",
  "change_reviewed",
  "deploy_clicked",
  "risk_caught",
];

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

export const Route = createFileRoute("/api/admin/activation")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const adminId = (process.env["NAPIER_ADMIN_GITHUB_ID"] ?? process.env["NYKST_ADMIN_GITHUB_ID"])?.trim();
        try {
          const user = await githubUser(requireGithubToken(request));
          if (!adminId || String(user.id) !== adminId)
            return json({ error: "Not authorized." }, { status: 403 });
        } catch (error) {
          return error instanceof Response ? error : json({ error: "Not authorized." }, { status: 403 });
        }

        const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
        const table = (
          supabaseAdmin as unknown as {
            from(name: string): {
              select(columns: string): {
                gte(column: string, value: string): {
                  order(
                    column: string,
                    options: { ascending: boolean },
                  ): {
                    limit(count: number): Promise<{
                      data: EventRow[] | null;
                      error: { message: string } | null;
                    }>;
                  };
                };
              };
            };
          }
        ).from("nykst_activation_events");
        const { data, error } = await table
          .select("session_id, github_user_id, event, props, path, created_at")
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(5_000);
        if (error)
          return json({ error: "Apply 20261126130000_activation_events.sql first." }, { status: 503 });
        const events = data ?? [];

        const counts: Record<string, number> = {};
        const sessions: Record<string, Set<string>> = {};
        for (const event of events) {
          counts[event.event] = (counts[event.event] ?? 0) + 1;
          (sessions[event.event] ??= new Set()).add(event.session_id);
        }

        const firstRiskBySession = new Map<string, number>();
        for (const event of [...events].reverse()) {
          if (event.event === "risk_caught" && !firstRiskBySession.has(event.session_id))
            firstRiskBySession.set(event.session_id, Date.parse(event.created_at));
        }
        const timeToRisk: number[] = [];
        for (const sessionId of firstRiskBySession.keys()) {
          const start = events.find(
            (event) => event.session_id === sessionId && event.event === "repo_loaded",
          );
          if (start) timeToRisk.push(firstRiskBySession.get(sessionId)! - Date.parse(start.created_at));
        }

        const predictions = events
          .filter((event) => event.event === "change_reviewed")
          .map((event) => ({
            at: event.created_at,
            props: event.props as unknown as PredictionProps,
          }));
        const outcomes = events
          .filter((event) => event.event === "change_outcome")
          .map((event) => ({
            at: event.created_at,
            props: event.props as unknown as OutcomeProps,
          }));
        const joined = joinOutcomes(predictions, outcomes);

        return json({
          totalEvents: events.length,
          uniqueSessions: new Set(events.map((event) => event.session_id)).size,
          funnel: FUNNEL.map((event) => ({
            event,
            count: counts[event] ?? 0,
            sessions: sessions[event]?.size ?? 0,
          })),
          medianTimeToRiskMs: median(timeToRisk),
          ledger: ledgerAccuracy(joined),
          ledgerRecords: joined.slice(0, 15).map((entry) => ({
            at: entry.at,
            verdict: entry.prediction.verdict ?? "unknown",
            repository: entry.prediction.repository ?? "unknown",
            actual: entry.outcome
              ? `${entry.outcome.eventType ?? "signal"} · ${entry.outcome.severity ?? "unknown"}`
              : "pending",
          })),
          recent: events.slice(0, 25).map((event) => ({
            event: event.event,
            session: event.session_id.slice(0, 8),
            path: event.path,
            props: event.props,
            at: event.created_at,
          })),
        });
      },
    },
  },
});

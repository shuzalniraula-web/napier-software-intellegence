import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

/**
 * GET /api/team/workspaces/$workspaceId/webhook-status
 * Receiving-end proof that GitHub CI webhooks actually land here:
 * latest check_run / workflow_run deliveries per repository from the
 * production signals table (real deliveries only, last 14 days).
 */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/webhook-status")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const { data: repoRows, error: repoError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .limit(100);
          if (repoError) throw new Error("Could not load workspace repositories.");
          const repositories = ((repoRows ?? []) as Array<{ repository_full_name: string }>).map(
            (r) => r.repository_full_name,
          );
          const empty = {
            receiving: false,
            lastDeliveryAt: null as string | null,
            lastRepository: null as string | null,
            repos: repositories.map((repository) => ({
              repository,
              lastCheckRunAt: null as string | null,
              lastWorkflowRunAt: null as string | null,
              deliveries14d: 0,
            })),
          };
          if (!repositories.length) return json(empty);
          const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
          const { data, error } = await supabaseAdmin
            .from("production_signals")
            .select("event_type, occurred_at, repository_full_name")
            .eq("source", "github")
            .in("event_type", ["check_run", "workflow_run"])
            .in("repository_full_name", repositories)
            .gte("occurred_at", since)
            .order("occurred_at", { ascending: false })
            .limit(500);
          if (error) return json({ ...empty, note: error.message });
          const byRepo = new Map(
            repositories.map((repository) => [
              repository,
              {
                repository,
                lastCheckRunAt: null as string | null,
                lastWorkflowRunAt: null as string | null,
                deliveries14d: 0,
              },
            ]),
          );
          let lastDeliveryAt: string | null = null;
          let lastRepository: string | null = null;
          for (const row of (data ?? []) as Array<{
            event_type?: unknown;
            occurred_at?: unknown;
            repository_full_name?: unknown;
          }>) {
            const repo = String(row.repository_full_name ?? "");
            const entry = byRepo.get(repo);
            if (!entry) continue;
            const at = String(row.occurred_at ?? "");
            entry.deliveries14d += 1;
            if (row.event_type === "check_run" && !entry.lastCheckRunAt) entry.lastCheckRunAt = at;
            if (row.event_type === "workflow_run" && !entry.lastWorkflowRunAt)
              entry.lastWorkflowRunAt = at;
            if (!lastDeliveryAt) {
              lastDeliveryAt = at;
              lastRepository = repo;
            }
          }
          return json({
            receiving: lastDeliveryAt !== null,
            lastDeliveryAt,
            lastRepository,
            repos: [...byRepo.values()],
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

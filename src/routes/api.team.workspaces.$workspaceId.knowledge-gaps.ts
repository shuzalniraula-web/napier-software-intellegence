import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { findKnowledgeGaps } from "@/lib/knowledge-gaps";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

/** Repeated questions this company's memory still cannot answer. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/knowledge-gaps")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const [runs, { signals }] = await Promise.all([
            supabaseAdmin
              .from("team_workspace_cowork_runs")
              .select("question, created_at")
              .eq("workspace_id", params.workspaceId)
              .order("created_at", { ascending: false })
              .limit(200),
            loadWorkspaceSignals(params.workspaceId, null, 500),
          ]);
          const answers = signals.filter((signal) => signal.payload?.["kind"] === "answer");
          const gaps = findKnowledgeGaps(
            [
              ...(runs.data ?? []).map((run) => ({
                question: run.question,
                at: run.created_at,
              })),
              ...answers.map((signal) => ({ question: signal.title, at: signal.occurred_at })),
            ],
            answers.map((signal) => signal.title),
          );
          return json({ gaps });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

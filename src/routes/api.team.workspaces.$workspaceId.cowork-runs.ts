import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/cowork-runs")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const id = new URL(request.url).searchParams.get("id");
          if (id) {
            const { data, error } = await supabaseAdmin
              .from("team_workspace_cowork_runs")
              .select(
                "id, question, repository_names, provider, status, summary, report, evidence, created_by_github_login, created_at, completed_at",
              )
              .eq("workspace_id", params.workspaceId)
              .eq("id", id)
              .maybeSingle();
            if (error || !data) throw new Error("Shared Co Work run not found.");
            return json({ run: data });
          }
          const { data, error } = await supabaseAdmin
            .from("team_workspace_cowork_runs")
            .select(
              "id, question, repository_names, provider, status, summary, created_by_github_login, created_at, completed_at",
            )
            .eq("workspace_id", params.workspaceId)
            .order("created_at", { ascending: false })
            .limit(20);
          if (error) throw new Error("Could not load shared Co Work history.");
          return json({ runs: data ?? [] });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

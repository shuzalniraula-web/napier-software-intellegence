import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/snapshot")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const repository = new URL(request.url).searchParams.get("repository")?.trim() ?? "";
          if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
            throw new Error("Choose a valid repository.");
          const { data: link, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name, contributor_github_login, ingestion_id")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkError || !link) throw new Error("Repository not found in this workspace.");
          if (!link.ingestion_id) throw new Error("This repository has no completed analysis yet.");
          const { data: ingestion, error: ingestionError } = await supabaseAdmin
            .from("repository_ingestions")
            .select("id, status, payload, created_at")
            .eq("id", link.ingestion_id)
            .eq("provider", "github")
            .maybeSingle();
          if (ingestionError || !ingestion || ingestion.status !== "complete" || !ingestion.payload)
            throw new Error("The repository analysis is not available.");
          return json(
            {
              repository: link.repository_full_name,
              contributor: link.contributor_github_login,
              createdAt: ingestion.created_at,
              snapshot: ingestion.payload,
            },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

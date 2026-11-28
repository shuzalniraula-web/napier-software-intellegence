import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

const SAFE_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Finds every workspace a repository belongs to and returns that team's shared
 * context in one request, so a single-repo view can reason with team context.
 */
export const Route = createFileRoute("/api/team/context-for-repo")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const repository = new URL(request.url).searchParams.get("repository") ?? "";
          if (!SAFE_NAME.test(repository))
            return json({ error: "A valid repository is required." }, { status: 400 });

          const { data: links, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("workspace_id, repository_full_name")
            .eq("repository_full_name", repository)
            .limit(8);
          if (linkError) throw new Error("Could not check team membership for this repository.");
          if (!links?.length) return json({ teams: [] });

          const teams: Array<{
            workspaceId: string;
            name: string;
            role: string;
            teamLead: boolean;
            repositories: unknown[];
          }> = [];
          for (const link of links.slice(0, 3)) {
            let member;
            try {
              member = await requireWorkspaceMember(link.workspace_id, identity);
            } catch {
              continue;
            }
            const { data: workspace } = await supabaseAdmin
              .from("team_workspaces")
              .select("id, name")
              .eq("id", link.workspace_id)
              .maybeSingle();
            if (!workspace) continue;
            const repositories = await loadWorkspaceContext(link.workspace_id);
            teams.push({
              workspaceId: workspace.id,
              name: workspace.name,
              role: member.role,
              teamLead: member.technical_lead || member.role === "team_lead",
              repositories,
            });
          }
          return json({ teams });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

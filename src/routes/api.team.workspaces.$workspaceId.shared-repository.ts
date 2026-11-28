import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

const SAFE_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

type CollaboratorRow = {
  github_user_id: string;
  github_login: string;
  role: string;
  team_name?: string | null;
  technical_lead?: boolean;
};

type Collaborator = CollaboratorRow & { source: "explicit" | "workspace" };

/** One codebase, one graph, many collaborators — alongside the multi-repo view. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/shared-repository")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const repository = new URL(request.url).searchParams.get("repository") ?? "";
          if (!SAFE_NAME.test(repository))
            return json({ error: "A valid repository is required." }, { status: 400 });

          const { data: link, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name, contributor_github_login, ingestion_id")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkError) throw new Error("Could not check this repository.");
          if (!link)
            return json({ error: "This repository is not shared with the workspace." }, { status: 404 });

          let collaborators: Collaborator[] = [];
          // Explicit collaborator records are optional — fall back to every
          // workspace member so the feature works before the migration is run.
          try {
            const table = (
              supabaseAdmin as unknown as {
                from(name: string): {
                  select(columns: string): {
                    eq(column: string, value: string): {
                      eq(column: string, value: string): Promise<{
                        data: CollaboratorRow[] | null;
                        error: { message: string } | null;
                      }>;
                    };
                  };
                };
              }
            ).from("team_workspace_repository_collaborators");
            const result = await table
              .select("github_user_id, github_login, role, team_name, technical_lead")
              .eq("workspace_id", params.workspaceId)
              .eq("repository_full_name", repository);
            if (!result.error && result.data?.length)
              collaborators = result.data.map((row) => ({ ...row, source: "explicit" }));
          } catch {
            /* table not applied yet — workspace membership is the fallback */
          }
          if (!collaborators.length) {
            const { data: members } = await supabaseAdmin
              .from("team_workspace_members")
              .select("github_user_id, github_login, role, team_name, technical_lead")
              .eq("workspace_id", params.workspaceId)
              .limit(1000);
            collaborators = (members ?? []).map((member) => ({
              github_user_id: member.github_user_id,
              github_login: member.github_login,
              role: member.role,
              team_name: member.team_name,
              technical_lead: Boolean(member.technical_lead),
              source: "workspace" as const,
            }));
          }

          return json({
            repository: link.repository_full_name,
            owner: link.contributor_github_login,
            ingestionId: link.ingestion_id,
            collaborators,
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

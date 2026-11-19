import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ingestGithubRepository, json, saveIngestion } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceCapability,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { teamCapabilities } from "@/lib/team-roles";

const MAX_REPOSITORIES = 100;
const REPOSITORY_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/repositories")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const { data, error } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select(
              "repository_full_name, contributor_github_user_id, contributor_github_login, ingestion_id, added_at, updated_at",
            )
            .eq("workspace_id", params.workspaceId)
            .order("repository_full_name", { ascending: true })
            .limit(MAX_REPOSITORIES);
          if (error) throw new Error("Could not load workspace repositories.");
          return json({ repositories: data ?? [], limit: MAX_REPOSITORIES });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          const { token, github, identity } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canManageRepositories");
          const body = await readTeamJson<{ repository?: string }>(request);
          const fullName = body.repository?.trim() ?? "";
          if (!REPOSITORY_NAME.test(fullName)) throw new Error("Choose a valid GitHub repository.");
          const [owner, repo] = fullName.split("/");
          const { data: linked, error: listError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .limit(MAX_REPOSITORIES);
          if (listError) throw new Error("Could not check the workspace repository limit.");
          const alreadyLinked = (linked ?? []).some(
            (item) => item.repository_full_name.toLowerCase() === fullName.toLowerCase(),
          );
          if (!alreadyLinked && (linked?.length ?? 0) >= MAX_REPOSITORIES)
            throw new Error(`A workspace can contain up to ${MAX_REPOSITORIES} repositories.`);

          // GitHub itself validates that this contributor's token can read this exact repository.
          const payload = await ingestGithubRepository(token, owner!, repo!);
          const ingestionId = await saveIngestion(github, payload);
          const repository = payload.repository.full_name;
          const { error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .upsert(
              {
                workspace_id: params.workspaceId,
                repository_full_name: repository,
                contributor_github_user_id: identity.id,
                contributor_github_login: identity.login,
                ingestion_id: ingestionId,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "workspace_id,repository_full_name" },
            );
          if (linkError?.code === "23514")
            throw new Error("A workspace can contain up to 100 repositories.");
          if (linkError)
            throw new Error("Repository was analyzed but could not be shared to the workspace.");
          return json({ repository, contributor: identity.login, ingestionId }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
      DELETE: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const member = await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);
          const repository = url.searchParams.get("repository")?.trim() ?? "";
          if (!REPOSITORY_NAME.test(repository)) throw new Error("Choose a valid repository.");
          const { data: linked, error: linkedError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("contributor_github_user_id")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkedError || !linked) throw new Error("Repository not found in this workspace.");
          if (
            !teamCapabilities(member.role).canManageRepositories &&
            linked.contributor_github_user_id !== identity.id
          )
            throw new Error("Only the workspace owner or repository contributor can remove it.");
          const { error } = await supabaseAdmin
            .from("team_workspace_repositories")
            .delete()
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository);
          if (error) throw new Error("Could not remove the repository from the workspace.");
          return json({ removed: true, repository });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

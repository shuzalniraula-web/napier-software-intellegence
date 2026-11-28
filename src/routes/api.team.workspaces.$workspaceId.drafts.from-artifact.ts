import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubCommit, githubContent, json } from "@/lib/integrations/github";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import {
  apiError,
  containsSecretMaterial,
  diffFileContent,
  getTeamIdentity,
  loadWorkspaceContext,
  readTeamJson,
  requireWorkspaceCapability,
} from "@/lib/team-workspaces.server";

const REPOSITORY_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** Turns an interactive Co Work artifact into a real shared code draft. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/drafts/from-artifact")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity, token } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canUseVirtualCoding");
          const body = await readTeamJson<Record<string, unknown>>(request, 520_000);
          const repository = typeof body["repository"] === "string" ? body["repository"].trim() : "";
          const path = typeof body["path"] === "string" ? body["path"].trim() : "";
          const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : "";
          const after = typeof body["after"] === "string" ? body["after"] : "";
          if (!REPOSITORY_NAME.test(repository) || !isSafeCoworkSourcePath(path))
            throw new Error("Choose a safe file in a repository shared with this workspace.");
          if (!prompt || prompt.length > 4000) throw new Error("Describe the proposed change first.");
          if (!after || after.length > 100_000) throw new Error("The artifact is too large to share.");
          if (containsSecretMaterial(after))
            throw new Error("The artifact contains credential-like data and cannot be shared.");

          const { data: linked, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkError || !linked)
            throw new Error("This repository is not shared with the workspace.");

          const rows = await loadWorkspaceContext(params.workspaceId, [repository]);
          const row = rows[0];
          const context = (row?.["context"] ?? {}) as Record<string, unknown>;
          const repoInfo = (context["repository"] ?? {}) as Record<string, unknown>;
          const branch =
            typeof repoInfo["default_branch"] === "string" ? repoInfo["default_branch"] : "main";
          const [owner, repo] = repository.split("/");
          const commit = await githubCommit(token, owner!, repo!, branch);
          const baseSha = commit.sha;
          if (!/^[a-f0-9]{40}$/i.test(baseSha)) throw new Error("GitHub did not return a valid baseline.");
          const file = await githubContent(token, owner!, repo!, path, baseSha);
          if (file.type !== "file" || !file.content)
            throw new Error("GitHub could not verify the baseline file.");
          const before = Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8");
          const diff = diffFileContent(before, after, path);
          if (diff.length > 450_000) throw new Error("The artifact diff is too large to share safely.");

          const { data, error } = await supabaseAdmin
            .from("team_workspace_code_drafts")
            .insert({
              workspace_id: params.workspaceId,
              repository_full_name: repository,
              path,
              base_branch: branch,
              base_sha: baseSha,
              prompt,
              before_content: before,
              after_content: after,
              diff,
              created_by_github_user_id: identity.id,
              created_by_github_login: identity.login,
            })
            .select(
              "id, repository_full_name, path, base_branch, base_sha, prompt, created_by_github_login, review_status, created_at",
            )
            .single();
          if (error || !data) throw new Error("Could not save the artifact as a draft.");
          return json({ draft: data }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

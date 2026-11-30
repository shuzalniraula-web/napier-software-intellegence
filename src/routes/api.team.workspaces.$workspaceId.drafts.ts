import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubCommit, githubContent, json } from "@/lib/integrations/github";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";
import {
  apiError,
  containsSecretMaterial,
  diffFileContent,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceCapability,
} from "@/lib/team-workspaces.server";

const REPOSITORY_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[a-f0-9]{7,64}$/i;
const DRAFT_FIELDS =
  "id, workspace_id, repository_full_name, path, base_branch, base_sha, prompt, before_content, after_content, diff, created_by_github_user_id, created_by_github_login, review_status, review_note, reviewed_by_github_user_id, reviewed_by_github_login, supersedes_draft_id, created_at, updated_at";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/drafts")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canUseVirtualCoding");
          const id = new URL(request.url).searchParams.get("id");
          if (id) {
            const { data, error } = await supabaseAdmin
              .from("team_workspace_code_drafts")
              .select(DRAFT_FIELDS)
              .eq("workspace_id", params.workspaceId)
              .eq("id", id)
              .maybeSingle();
            if (error || !data) throw new Error("Shared code draft not found.");
            return json({ draft: data });
          }
          const { data, error } = await supabaseAdmin
            .from("team_workspace_code_drafts")
            .select(
              "id, repository_full_name, path, base_branch, base_sha, prompt, created_by_github_login, review_status, review_note, reviewed_by_github_login, supersedes_draft_id, created_at, updated_at",
            )
            .eq("workspace_id", params.workspaceId)
            .order("created_at", { ascending: false })
            .limit(200);
          if (error) throw new Error("Could not load shared code drafts.");
          return json({ drafts: data ?? [] });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          const { identity, token } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canUseVirtualCoding");
          const body = await readTeamJson<Record<string, unknown>>(request, 520_000);
          const repository =
            typeof body["repository"] === "string" ? body["repository"].trim() : "";
          const path = typeof body["path"] === "string" ? body["path"].trim() : "";
          const branch = typeof body["baseBranch"] === "string" ? body["baseBranch"].trim() : "";
          const sha = typeof body["baseSha"] === "string" ? body["baseSha"].trim() : "";
          const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : "";
          const after = typeof body["after"] === "string" ? body["after"] : "";
          if (!REPOSITORY_NAME.test(repository) || !isSafeCoworkSourcePath(path))
            throw new Error("Choose a safe file in a repository shared with this workspace.");
          if (!branch || branch.length > 100 || branch.includes("..") || !SHA.test(sha))
            throw new Error("A valid baseline branch and revision are required.");
          if (!prompt || prompt.length > 4000)
            throw new Error("Describe the proposed change in 1–4,000 characters.");
          if (after.length > 100_000) throw new Error("This draft is too large to share safely.");
          if (containsSecretMaterial(after))
            throw new Error(
              "The proposed draft contains credential-like data and cannot be shared.",
            );
          const { data: linked, error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .eq("repository_full_name", repository)
            .maybeSingle();
          if (linkError || !linked)
            throw new Error("The target repository is not shared with this workspace.");
          const [owner, repo] = repository.split("/");
          if (!owner || !repo) throw new Error("Choose a valid GitHub repository.");
          const commit = await githubCommit(token, owner, repo, sha);
          if (!/^[a-f0-9]{40}$/i.test(commit.sha))
            throw new Error("The draft baseline is not a valid GitHub commit SHA.");
          const baseSha = commit.sha;
          const file = await githubContent(token, owner, repo, path, baseSha);
          if (file.type !== "file" || !file.content)
            throw new Error("GitHub could not verify the draft baseline file.");
          const before = Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8");
          if (before.length > 200_000)
            throw new Error("The baseline file is too large to share safely.");
          if (containsSecretMaterial(before))
            throw new Error(
              "This file appears to contain credential-like data and cannot be shared.",
            );
          const diff = diffFileContent(before, after, path);
          if (diff.length > 450_000)
            throw new Error("The generated draft diff is too large to share safely.");
          const supersedes =
            typeof body["supersedesDraftId"] === "string" ? body["supersedesDraftId"] : null;
          if (supersedes) {
            const { data: prior, error } = await supabaseAdmin
              .from("team_workspace_code_drafts")
              .select("id, repository_full_name, path")
              .eq("workspace_id", params.workspaceId)
              .eq("id", supersedes)
              .maybeSingle();
            if (error || !prior || prior.repository_full_name !== repository || prior.path !== path)
              throw new Error("The previous draft is not available for this file.");
          }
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
              supersedes_draft_id: supersedes,
            })
            .select(
              "id, repository_full_name, path, base_branch, base_sha, prompt, created_by_github_login, review_status, created_at, supersedes_draft_id",
            )
            .single();
          if (error || !data) throw new Error("Could not save the workspace draft.");
          return json({ draft: data }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
      PATCH: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspacePermission(params.workspaceId, identity, "approve");
          const body = await readTeamJson<Record<string, unknown>>(request, 4_096);
          const id = typeof body["id"] === "string" ? body["id"] : "";
          const reviewStatus = body["reviewStatus"];
          const reviewNote =
            typeof body["reviewNote"] === "string" ? body["reviewNote"].trim().slice(0, 2000) : "";
          if (!id || !["draft", "reviewed", "changes_requested"].includes(String(reviewStatus)))
            throw new Error("Choose a valid draft review status.");
          const { data, error } = await supabaseAdmin
            .from("team_workspace_code_drafts")
            .update({
              review_status: reviewStatus as "draft" | "reviewed" | "changes_requested",
              review_note: reviewNote || null,
              reviewed_by_github_user_id: identity.id,
              reviewed_by_github_login: identity.login,
              updated_at: new Date().toISOString(),
            })
            .eq("workspace_id", params.workspaceId)
            .eq("id", id)
            .select(
              "id, repository_full_name, path, review_status, review_note, reviewed_by_github_login, updated_at",
            )
            .maybeSingle();
          if (error || !data) throw new Error("Could not update this workspace draft review.");
          return json({ draft: data });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

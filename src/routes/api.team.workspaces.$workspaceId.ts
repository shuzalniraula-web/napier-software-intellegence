import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  assertSameOrigin,
  createInviteToken,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const membership = await requireWorkspaceMember(params.workspaceId, identity);
          const [
            { data: workspace, error: workspaceError },
            { data: members, error: membersError },
          ] = await Promise.all([
            supabaseAdmin
              .from("team_workspaces")
              .select("id, name, created_by_github_login, created_at")
              .eq("id", params.workspaceId)
              .maybeSingle(),
            supabaseAdmin
              .from("team_workspace_members")
              .select(
                "github_user_id, github_login, role, team_name, reports_to_github_user_id, technical_lead, joined_at, updated_at",
              )
              .eq("workspace_id", params.workspaceId)
              .order("joined_at", { ascending: true })
              .limit(100),
          ]);
          if (workspaceError || membersError || !workspace)
            throw new Error("Could not load the workspace.");
          return json({
            workspace: { ...workspace, role: membership.role },
            members: members ?? [],
          });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const membership = await requireWorkspaceMember(params.workspaceId, identity);
          if (membership.role !== "owner")
            throw new Error("Only a workspace owner can invite teammates.");
          await readTeamJson<Record<string, never>>(request);
          const { token, tokenHash } = createInviteToken();
          const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
          const { error } = await supabaseAdmin.from("team_workspace_invites").insert({
            workspace_id: params.workspaceId,
            token_hash: tokenHash,
            created_by_github_user_id: identity.id,
            expires_at: expiresAt,
          });
          if (error) throw new Error("Could not create a teammate invite.");
          const inviteUrl = new URL("/team", request.url);
          inviteUrl.hash = new URLSearchParams({ invite: token }).toString();
          return json({ inviteUrl: inviteUrl.toString(), expiresAt }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
      DELETE: async ({ request, params }) => {
        try {
          assertSameOrigin(request);
          const { identity } = await getTeamIdentity(request);
          const membership = await requireWorkspaceMember(params.workspaceId, identity);
          if (membership.role !== "owner")
            throw new Error("Only the workspace owner can remove this workspace.");
          const { error } = await supabaseAdmin
            .from("team_workspaces")
            .delete()
            .eq("id", params.workspaceId);
          if (error) throw new Error("Could not remove the workspace.");
          return json({ deleted: true, workspaceId: params.workspaceId });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

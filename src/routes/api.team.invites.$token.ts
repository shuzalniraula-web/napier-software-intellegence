import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  hashInviteToken,
  readTeamJson,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/invites/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const tokenHash = hashInviteToken(params.token);
          const { data: invite, error: inviteError } = await supabaseAdmin
            .from("team_workspace_invites")
            .select("workspace_id, expires_at")
            .eq("token_hash", tokenHash)
            .is("revoked_at", null)
            .gt("expires_at", new Date().toISOString())
            .maybeSingle();
          if (inviteError || !invite)
            throw new Error("This invite link is invalid or has expired.");
          const { data: workspace, error: workspaceError } = await supabaseAdmin
            .from("team_workspaces")
            .select("id, name")
            .eq("id", invite.workspace_id)
            .maybeSingle();
          if (workspaceError || !workspace)
            throw new Error("This invite link is invalid or has expired.");
          return json({ workspace, expiresAt: invite.expires_at });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          await readTeamJson<Record<string, never>>(request);
          const { identity } = await getTeamIdentity(request);
          const tokenHash = hashInviteToken(params.token);
          const { data: invite, error: inviteError } = await supabaseAdmin
            .from("team_workspace_invites")
            .select("workspace_id, expires_at")
            .eq("token_hash", tokenHash)
            .is("revoked_at", null)
            .gt("expires_at", new Date().toISOString())
            .maybeSingle();
          if (inviteError || !invite)
            throw new Error("This invite link is invalid or has expired.");
          const { data: existing, error: existingError } = await supabaseAdmin
            .from("team_workspace_members")
            .select("github_user_id")
            .eq("workspace_id", invite.workspace_id)
            .eq("github_user_id", identity.id)
            .maybeSingle();
          if (existingError) throw new Error("Could not check workspace membership.");
          if (existing)
            return json({ joined: true, alreadyMember: true, workspaceId: invite.workspace_id });
          const { error: memberError } = await supabaseAdmin.from("team_workspace_members").insert({
            workspace_id: invite.workspace_id,
            github_user_id: identity.id,
            github_login: identity.login,
            role: "member",
          });
          if (memberError) throw new Error("Could not join the workspace.");
          return json(
            { joined: true, alreadyMember: false, workspaceId: invite.workspace_id },
            { status: 201 },
          );
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

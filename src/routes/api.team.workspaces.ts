import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, readTeamJson } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const { data: memberships, error: membershipError } = await supabaseAdmin
            .from("team_workspace_members")
            .select("workspace_id, role, joined_at")
            .eq("github_user_id", identity.id)
            .order("joined_at", { ascending: false })
            .limit(100);
          if (membershipError) throw new Error("Could not load your team workspaces.");
          const ids = (memberships ?? []).map((item) => item.workspace_id);
          const { data: workspaces, error: workspaceError } = ids.length
            ? await supabaseAdmin
                .from("team_workspaces")
                .select("id, name, created_by_github_login, created_at")
                .in("id", ids)
                .limit(100)
            : { data: [], error: null };
          if (workspaceError) throw new Error("Could not load your team workspaces.");
          const roles = new Map((memberships ?? []).map((item) => [item.workspace_id, item.role]));
          return json({
            user: identity,
            workspaces: (workspaces ?? []).map((workspace) => ({
              ...workspace,
              role: roles.get(workspace.id) ?? "member",
            })),
          });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const body = await readTeamJson<{ name?: string }>(request);
          const name = body.name?.trim();
          if (!name || name.length > 80) throw new Error("Workspace name must be 1–80 characters.");
          const { data: workspace, error: workspaceError } = await supabaseAdmin
            .from("team_workspaces")
            .insert({
              name,
              created_by_github_user_id: identity.id,
              created_by_github_login: identity.login,
            })
            .select("id, name, created_by_github_login, created_at")
            .single();
          if (workspaceError || !workspace) throw new Error("Could not create the team workspace.");
          const { error: memberError } = await supabaseAdmin.from("team_workspace_members").insert({
            workspace_id: workspace.id,
            github_user_id: identity.id,
            github_login: identity.login,
            role: "owner",
          });
          if (memberError) {
            await supabaseAdmin.from("team_workspaces").delete().eq("id", workspace.id);
            throw new Error("Could not set up workspace ownership.");
          }
          return json({ workspace: { ...workspace, role: "owner" } }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

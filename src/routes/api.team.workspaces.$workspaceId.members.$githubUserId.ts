import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  isTeamRole,
  readTeamJson,
  requireWorkspaceMember,
  TEAM_ROLE_LABELS,
  type TeamRole,
} from "@/lib/team-workspaces.server";

function githubId(value: string) {
  return /^\d+$/.test(value) ? value : null;
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/members/$githubUserId")({
  server: {
    handlers: {
      PATCH: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const actor = await requireWorkspaceMember(params.workspaceId, identity);
          if (actor.role !== "owner")
            throw new Error("Only the workspace owner can change team roles.");
          const targetId = githubId(params.githubUserId);
          if (!targetId) throw new Error("This team member is invalid.");
          const body = await readTeamJson<{
            role?: unknown;
            teamName?: unknown;
            reportsToGithubUserId?: unknown;
            technicalLead?: unknown;
          }>(request);
          if (!isTeamRole(body.role)) throw new Error("Choose a valid team role.");
          if (targetId === identity.id && body.role !== "owner")
            throw new Error("The workspace owner cannot remove their own ownership.");
          if (targetId !== identity.id && body.role === "owner")
            throw new Error("Workspace ownership cannot be assigned to another member.");
          const teamName =
            typeof body.teamName === "string" && body.teamName.trim() ? body.teamName.trim() : null;
          if (teamName && teamName.length > 100)
            throw new Error("Team name must be 100 characters or fewer.");
          const reportsTo =
            typeof body.reportsToGithubUserId === "string" && body.reportsToGithubUserId.trim()
              ? body.reportsToGithubUserId.trim()
              : null;
          if (reportsTo && !/^\d+$/.test(reportsTo))
            throw new Error("Reporting manager is invalid.");
          if (reportsTo === targetId) throw new Error("A person cannot report to themselves.");
          if (reportsTo) {
            const { data: manager } = await supabaseAdmin
              .from("team_workspace_members")
              .select("github_user_id")
              .eq("workspace_id", params.workspaceId)
              .eq("github_user_id", reportsTo)
              .maybeSingle();
            if (!manager) throw new Error("The reporting manager must belong to this workspace.");
          }
          const { data: previous, error: previousError } = await supabaseAdmin
            .from("team_workspace_members")
            .select(
              "github_user_id, github_login, role, team_name, reports_to_github_user_id, technical_lead",
            )
            .eq("workspace_id", params.workspaceId)
            .eq("github_user_id", targetId)
            .maybeSingle();
          if (previousError || !previous) throw new Error("Team member not found.");
          const next = {
            role: body.role as TeamRole,
            team_name: teamName,
            reports_to_github_user_id: reportsTo,
            technical_lead: Boolean(body.technicalLead),
            updated_at: new Date().toISOString(),
          };
          const { data: updated, error: updateError } = await supabaseAdmin
            .from("team_workspace_members")
            .update(next)
            .eq("workspace_id", params.workspaceId)
            .eq("github_user_id", targetId)
            .select(
              "github_user_id, github_login, role, team_name, reports_to_github_user_id, technical_lead, joined_at",
            )
            .single();
          if (updateError || !updated) throw new Error("Could not update this team member.");
          const { error: auditError } = await supabaseAdmin
            .from("team_workspace_member_audit")
            .insert({
              workspace_id: params.workspaceId,
              target_github_user_id: targetId,
              changed_by_github_user_id: identity.id,
              previous_role: previous.role,
              next_role: next.role,
              previous_team_name: previous.team_name,
              next_team_name: next.team_name,
              previous_reports_to_github_user_id: previous.reports_to_github_user_id,
              next_reports_to_github_user_id: next.reports_to_github_user_id,
              previous_technical_lead: previous.technical_lead,
              next_technical_lead: next.technical_lead,
            });
          if (auditError)
            throw new Error("Member changed, but the governance audit could not be recorded.");
          return json({
            member: updated,
            roleLabel: TEAM_ROLE_LABELS[next.role],
            capabilities: "Role-aware permissions applied to this team workspace.",
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

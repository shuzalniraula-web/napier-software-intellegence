import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { TEAM_ROLE_LABELS } from "@/lib/team-roles";
import {
  requireWorkspaceMember,
  type TeamIdentity,
} from "@/lib/team-workspaces.server";
import {
  evaluatePermission,
  type PermissionAction,
  type PermissionGrant,
  type PermissionResource,
} from "@/lib/workspace-permissions";

type Row = {
  id: string;
  github_user_id: string;
  action: string;
  repository_full_name: string | null;
  path: string | null;
  effect: string;
  created_at: string;
};

type DeleteChain = Promise<{ error: { message: string } | null }> & {
  eq(column: string, value: string): Promise<{ error: { message: string } | null }>;
};

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
        };
      };
      insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
      delete(): { eq(column: string, value: string): DeleteChain };
    };
  };

function hydrate(row: Row): PermissionGrant {
  return {
    id: row.id,
    github_user_id: row.github_user_id,
    action: row.action as PermissionAction,
    repository: row.repository_full_name,
    path: row.path,
    effect: row.effect === "deny" ? "deny" : "allow",
    created_at: row.created_at,
  };
}

export async function loadGrants(workspaceId: string) {
  try {
    const { data, error } = await client()
      .from("team_workspace_permissions")
      .select("id, github_user_id, action, repository_full_name, path, effect, created_at")
      .eq("workspace_id", workspaceId)
      .limit(1_000);
    if (error) return [];
    return (data ?? []).map(hydrate);
  } catch {
    return [];
  }
}

export async function saveGrant(args: {
  workspaceId: string;
  githubUserId: string;
  action: PermissionAction;
  repository?: string | null;
  path?: string | null;
  effect: "allow" | "deny";
  actor: string;
}) {
  const { error } = await client().from("team_workspace_permissions").insert({
    workspace_id: args.workspaceId,
    github_user_id: args.githubUserId,
    action: args.action,
    repository_full_name: args.repository ?? null,
    path: args.path ?? null,
    effect: args.effect,
    created_by_github_login: args.actor,
    created_at: new Date().toISOString(),
  });
  if (error) throw new Error("Apply the finer-permissions migration to save grants.");
}

export async function deleteGrant(workspaceId: string, id: string) {
  const { error } = await client()
    .from("team_workspace_permissions")
    .delete()
    .eq("workspace_id", workspaceId)
    .eq("id", id);
  if (error) throw new Error("Could not remove that permission grant.");
}

export async function requireWorkspacePermission(
  workspaceId: string,
  identity: TeamIdentity,
  action: PermissionAction,
  resource: PermissionResource = {},
) {
  const member = await requireWorkspaceMember(workspaceId, identity);
  const grants = (await loadGrants(workspaceId)).filter(
    (grant) => grant.github_user_id === identity.id,
  );
  if (!evaluatePermission(member.role, grants, action, resource)) {
    throw new Response(
      JSON.stringify({
        error: `Your ${TEAM_ROLE_LABELS[member.role]} role cannot perform ${action} in this scope.`,
      }),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  }
  return member;
}

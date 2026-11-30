import { pathMatches } from "@/lib/part-health";
import { teamCapabilities, type TeamRole } from "@/lib/team-roles";

/** Finer permissions than role lenses: real scopes for real actions. */

export type PermissionAction =
  | "read"
  | "ask"
  | "draft"
  | "approve"
  | "publish"
  | "manage_policy"
  | "manage_members";

export const PERMISSION_ACTIONS: PermissionAction[] = [
  "read",
  "ask",
  "draft",
  "approve",
  "publish",
  "manage_policy",
  "manage_members",
];

export type PermissionGrant = {
  id: string;
  github_user_id: string;
  action: PermissionAction;
  repository: string | null;
  path: string | null;
  effect: "allow" | "deny";
  created_at: string;
};

export type PermissionResource = { repository?: string | null; path?: string | null };

const LEADERS: TeamRole[] = [
  "owner",
  "cto",
  "vp_engineering",
  "engineering_director",
  "engineering_manager",
  "team_lead",
];

export function defaultAllowed(role: TeamRole, action: PermissionAction) {
  if (action === "read" || action === "ask") return true;
  if (action === "manage_members") return role === "owner";
  if (action === "manage_policy") return teamCapabilities(role).canManageRepositories;
  if (action === "approve") return LEADERS.includes(role) || ["principal_engineer", "staff_engineer"].includes(role);
  if (action === "publish")
    return ["owner", "engineering_manager", "team_lead", "principal_engineer", "staff_engineer"].includes(role);
  if (action === "draft") return teamCapabilities(role).canUseVirtualCoding;
  return false;
}

function matches(grant: PermissionGrant, resource: PermissionResource) {
  if (grant.repository && resource.repository && grant.repository !== resource.repository) return false;
  if (grant.path && resource.path && !pathMatches(resource.path, grant.path)) return false;
  return true;
}

/**
 * Deny wins. A specific allow overrides a role default. Grants with no
 * repository/path apply to the whole workspace.
 */
export function evaluatePermission(
  role: TeamRole,
  grants: PermissionGrant[],
  action: PermissionAction,
  resource: PermissionResource = {},
) {
  const relevant = grants.filter((grant) => grant.action === action && matches(grant, resource));
  if (relevant.some((grant) => grant.effect === "deny")) return false;
  if (relevant.some((grant) => grant.effect === "allow")) return true;
  return defaultAllowed(role, action);
}

import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import { googleIdentity } from "@/lib/integrations/google.server";
import {
  isTeamRole,
  TEAM_ROLE_LABELS,
  TEAM_ROLES,
  teamCapabilities,
  type TeamCapability,
  type TeamRole,
} from "@/lib/team-roles";

export type TeamIdentity = { id: string; login: string };
export type TeamMember = {
  role: TeamRole;
  team_name: string | null;
  reports_to_github_user_id: string | null;
  technical_lead: boolean;
};

export {
  isTeamRole,
  TEAM_ROLE_LABELS,
  TEAM_ROLES,
  teamCapabilities,
  type TeamCapability,
  type TeamRole,
} from "@/lib/team-roles";

export function apiError(error: unknown) {
  if (error instanceof Response) return error;
  const message = error instanceof Error ? error.message : "Workspace request failed.";
  const status = /too large/i.test(message)
    ? 413
    : /only .* (owner|contributor)/i.test(message)
      ? 403
      : /not found|invalid or has expired/i.test(message)
        ? 404
        : /required|invalid|expired|limit|access|repositories|repository|select|GitHub|must be|valid/i.test(
              message,
            )
          ? 400
          : 500;
  return json(
    { error: status < 500 ? message : "Workspace request failed. Please try again." },
    { status },
  );
}

export async function getTeamIdentity(request: Request) {
  const githubToken = (() => {
    try {
      return requireGithubToken(request);
    } catch {
      return null;
    }
  })();
  if (githubToken) {
    const user = await githubUser(githubToken);
    return {
      token: githubToken,
      github: user,
      identity: { id: String(user.id), login: user.login } satisfies TeamIdentity,
    };
  }
  // Google identities are namespaced so they coexist with numeric GitHub ids
  // in the existing text identity columns.
  const google = await googleIdentity(request);
  if (!google)
    throw new Response(JSON.stringify({ error: "Connect GitHub or Google first." }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  return { token: google.token, github: null, identity: google.identity satisfies TeamIdentity };
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin && new URL(origin).origin !== new URL(request.url).origin)
    throw new Response(JSON.stringify({ error: "Cross-origin request blocked." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")
    throw new Response(JSON.stringify({ error: "Cross-origin request blocked." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
}

export async function readTeamJson<T>(request: Request, limit = 16_384): Promise<T> {
  assertSameOrigin(request);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > limit) throw new Error("Request is too large.");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > limit) throw new Error("Request is too large.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Invalid request body.");
  }
}

export function isWorkspaceId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function requireWorkspaceMember(workspaceId: string, identity: TeamIdentity) {
  if (!isWorkspaceId(workspaceId)) throw new Error("Workspace not found.");
  const { data, error } = await supabaseAdmin
    .from("team_workspace_members")
    .select("role, team_name, reports_to_github_user_id, technical_lead")
    .eq("workspace_id", workspaceId)
    .eq("github_user_id", identity.id)
    .maybeSingle();
  if (error) throw new Error("Could not check workspace access.");
  if (!data)
    throw new Response(JSON.stringify({ error: "Workspace not found or access denied." }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  return {
    role: isTeamRole(data.role) ? data.role : "member",
    team_name: data.team_name ?? null,
    reports_to_github_user_id: data.reports_to_github_user_id ?? null,
    technical_lead: Boolean(data.technical_lead),
  } satisfies TeamMember;
}

export async function requireWorkspaceCapability(
  workspaceId: string,
  identity: TeamIdentity,
  capability: TeamCapability,
) {
  const member = await requireWorkspaceMember(workspaceId, identity);
  if (!teamCapabilities(member.role)[capability]) {
    throw new Response(
      JSON.stringify({
        error: `Your ${TEAM_ROLE_LABELS[member.role]} role does not have access to this workspace capability.`,
      }),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  }
  return member;
}

export async function loadWorkspaceContext(workspaceId: string, repositoryNames?: string[]) {
  const { data, error } = await supabaseAdmin.rpc("team_workspace_shared_context", {
    p_workspace_id: workspaceId,
    p_repository_names: repositoryNames ?? null,
  });
  if (error) throw new Error("Could not load shared repository context.");
  return data ?? [];
}

export function createInviteToken() {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  return { token, tokenHash };
}

export function hashInviteToken(token: string) {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error("This invite link is invalid.");
  return createHash("sha256").update(token.toLowerCase()).digest("hex");
}

export function containsSecretMaterial(content: string) {
  return /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b|\b(?:api[_-]?key|secret|token|password|private[_-]?key)\b\s*[:=]\s*["'`]?[^\s"'`]{16,}/i.test(
    content,
  );
}

export function diffFileContent(before: string, after: string, path: string) {
  const original = before.split("\n");
  const proposed = after.split("\n");
  let start = 0;
  while (start < original.length && start < proposed.length && original[start] === proposed[start])
    start += 1;
  let endOriginal = original.length - 1;
  let endProposed = proposed.length - 1;
  while (
    endOriginal >= start &&
    endProposed >= start &&
    original[endOriginal] === proposed[endProposed]
  ) {
    endOriginal -= 1;
    endProposed -= 1;
  }
  const removed = original.slice(start, endOriginal + 1);
  const added = proposed.slice(start, endProposed + 1);
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@`,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
}

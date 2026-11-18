import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubUser, json, requireGithubToken } from "@/lib/integrations/github";

export type TeamIdentity = { id: string; login: string };
export type TeamMember = { role: "owner" | "member" };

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
  const token = requireGithubToken(request);
  const user = await githubUser(token);
  return {
    token,
    github: user,
    identity: { id: String(user.id), login: user.login } satisfies TeamIdentity,
  };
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
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("github_user_id", identity.id)
    .maybeSingle();
  if (error) throw new Error("Could not check workspace access.");
  if (!data)
    throw new Response(JSON.stringify({ error: "Workspace not found or access denied." }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  return data as TeamMember;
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

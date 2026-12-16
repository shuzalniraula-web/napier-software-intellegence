import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { bindInstallation } from "@/lib/github-app-installations.server";
import { maybeBackfillWorkspaceConsequence } from "@/lib/consequence-backfill.server";
import {
  getTeamIdentity,
  isWorkspaceId,
  requireWorkspaceMember,
  type TeamIdentity,
} from "@/lib/team-workspaces.server";

/**
 * GET /api/github/app/callback?installation_id=<id>&state=<workspaceId>
 *
 * The GitHub App Setup URL target: GitHub redirects the browser here right
 * after installation. Binds the installation to the workspace (from `state`
 * when the user is a member, else their first workspace) and shares the
 * granted repositories with it. Every failure path lands somewhere useful —
 * /team, or the workspace itself — never a dead end.
 */
async function firstWorkspaceForUser(identity: TeamIdentity): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("team_workspace_members")
      .select("workspace_id")
      .eq("github_user_id", identity.id)
      .limit(1);
    if (error) return null;
    return (data?.[0]?.workspace_id as string | undefined) ?? null;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/github/app/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const redirectTo = (path: string) =>
          new Response(null, {
            status: 302,
            headers: { location: new URL(path, request.url).toString() },
          });
        let identity: TeamIdentity;
        try {
          ({ identity } = await getTeamIdentity(request));
        } catch {
          return redirectTo("/team");
        }
        const params = new URL(request.url).searchParams;
        const installationId = params.get("installation_id") ?? "";
        if (!/^\d+$/.test(installationId)) return redirectTo("/team");

        const state = params.get("state") ?? "";
        let workspaceId: string | null = null;
        if (isWorkspaceId(state)) {
          try {
            await requireWorkspaceMember(state, identity);
            workspaceId = state;
          } catch {
            workspaceId = null;
          }
        }
        workspaceId ??= await firstWorkspaceForUser(identity);
        if (!workspaceId) return redirectTo("/team");

        await bindInstallation(installationId, workspaceId, {
          id: identity.id,
          login: identity.login,
        });
        // Seed consequence memory from the repos' real PR history in the
        // background (bounded + throttled inside), so the workspace the
        // user lands in already has lessons instead of an empty tab.
        try {
          const task = maybeBackfillWorkspaceConsequence(workspaceId, {
            deadlineMs: 120_000,
          }).catch((error) =>
            console.error(
              "[consequence-backfill] failed",
              error instanceof Error ? error.message : error,
            ),
          );
          const keepAlive = (request as { waitUntil?: (task: Promise<unknown>) => void }).waitUntil;
          if (keepAlive) keepAlive(task);
          else void task;
        } catch {
          // Backfill is additive; the consequence tab retries it on load.
        }
        return redirectTo(`/team/${encodeURIComponent(workspaceId)}`);
      },
    },
  },
});

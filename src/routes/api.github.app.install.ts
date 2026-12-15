import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  buildInstallUrl,
  githubAppInstallConfigured,
  resolveInstallSlug,
} from "@/lib/github-app-installations.server";
import {
  getTeamIdentity,
  isWorkspaceId,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

/**
 * GET /api/github/app/install?workspace=<id>
 *
 * Sends the signed-in user to GitHub's App install picker. The workspace id
 * rides along as `state` so the callback can bind the new installation to
 * exactly the workspace the user came from. Unauthenticated hits (and any
 * failure before GitHub) land back on /team instead of a raw error.
 */
export const Route = createFileRoute("/api/github/app/install")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const redirectTo = (path: string) =>
          new Response(null, {
            status: 302,
            headers: { location: new URL(path, request.url).toString() },
          });
        try {
          const { identity } = await getTeamIdentity(request);
          if (!githubAppInstallConfigured())
            return json(
              {
                error: "The GitHub App is not configured yet. Connect repositories the usual way.",
              },
              { status: 503 },
            );
          const workspaceId = new URL(request.url).searchParams.get("workspace") ?? "";
          let state: string | undefined;
          if (isWorkspaceId(workspaceId)) {
            try {
              await requireWorkspaceMember(workspaceId, identity);
              state = workspaceId;
            } catch {
              state = undefined; // not a member — callback binds the first workspace
            }
          }
          const slug = await resolveInstallSlug();
          return new Response(null, {
            status: 302,
            headers: { location: buildInstallUrl(state, slug) },
          });
        } catch (error) {
          if (error instanceof Response) return redirectTo("/team");
          return redirectTo("/team");
        }
      },
    },
  },
});

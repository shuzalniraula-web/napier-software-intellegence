import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  githubAppInstallConfigured,
  installationsForWorkspace,
  resolveInstallSlug,
} from "@/lib/github-app-installations.server";
import {
  apiError,
  getTeamIdentity,
  isWorkspaceId,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

/**
 * GET /api/github/app/status?workspaceId=<id>
 *
 * What the workspace sidebar renders: whether the App exists at all, and
 * which accounts/repositories are bound here. Fail-soft — the worst case
 * is "not configured, no installations", never an error page.
 */
export const Route = createFileRoute("/api/github/app/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "";
          if (!isWorkspaceId(workspaceId)) return json({ configured: false, installations: [] });
          await requireWorkspaceMember(workspaceId, identity);
          const configured = githubAppInstallConfigured();
          return json({
            configured,
            slug: configured ? await resolveInstallSlug() : null,
            installations: configured ? await installationsForWorkspace(workspaceId) : [],
          });
        } catch (error) {
          if (error instanceof Response) return error;
          return apiError(error);
        }
      },
    },
  },
});

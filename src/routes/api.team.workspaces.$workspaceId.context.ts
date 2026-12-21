import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/context")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const repositories = await loadWorkspaceContext(params.workspaceId);
          return json({ repositories }, { headers: { "cache-control": "no-store" } });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { loadMetering } from "@/lib/observability.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/metering")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          return json({ totals: await loadMetering(params.workspaceId) });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

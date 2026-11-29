import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { loadSlo } from "@/lib/observability.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/slo")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const service = new URL(request.url).searchParams.get("service") ?? undefined;
          return json(await loadSlo(params.workspaceId, service));
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

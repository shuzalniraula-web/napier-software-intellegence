import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

/** The workspace's whole recent activity in one request. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/signals")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);
          const since = url.searchParams.get("since");
          const result = await loadWorkspaceSignals(params.workspaceId, since, 200);
          const counts: Record<string, number> = {};
          for (const signal of result.signals)
            counts[signal.source] = (counts[signal.source] ?? 0) + 1;
          return json({ ...result, counts, total: result.signals.length });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

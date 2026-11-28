import { createFileRoute } from "@tanstack/react-router";
import { loadIntentBrief } from "@/lib/workspace-brief.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";

/** Proactive briefing — value before the user thinks to ask. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/brief")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const member = await requireWorkspaceMember(params.workspaceId, identity);
          const brief = await loadIntentBrief(params.workspaceId, member);
          return json(brief);
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

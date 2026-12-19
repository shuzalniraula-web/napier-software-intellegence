import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { listConsequenceRecords } from "@/lib/consequence-records.server";

/**
 * GET /api/teams/$teamId/memory/consequences
 * Cross-repo view: every consequence record in the team (workspace),
 * ordered by impact_count then recency. $teamId is the workspace id.
 */
export const Route = createFileRoute("/api/teams/$teamId/memory/consequences")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.teamId, identity);
          const url = new URL(request.url);
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
          const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
          const isSolvedRaw = url.searchParams.get("is_solved");
          const result = await listConsequenceRecords({
            workspaceId: params.teamId,
            repository: url.searchParams.get("repository") ?? undefined,
            isSolved: isSolvedRaw === null ? undefined : isSolvedRaw === "true",
            resolutionStatus: url.searchParams.get("resolution_status") ?? undefined,
            severity: url.searchParams.get("severity") ?? undefined,
            limit,
            offset,
          });
          return json({ ...result, limit, offset });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

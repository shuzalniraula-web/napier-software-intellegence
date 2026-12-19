import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { listConsequenceRecords } from "@/lib/consequence-records.server";

/**
 * GET /api/team/workspaces/$workspaceId/consequence-records
 * Evidence-backed causal records (previous error, why it came, root cause,
 * dependencies, affected items, resolution, fix logic), paginated and
 * filterable. Strict JSON; degrades to an empty list with a note when the
 * consequence_memories table is unavailable.
 */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/consequence-records")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
          const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
          const isSolvedRaw = url.searchParams.get("is_solved");
          const result = await listConsequenceRecords({
            workspaceId: params.workspaceId,
            id: url.searchParams.get("id") ?? undefined,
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

import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { listConsequenceRecords } from "@/lib/consequence-records.server";
import { pillarEnvelope, pillarErrorEnvelope } from "@/lib/pillar-envelope";

export const Route = createFileRoute("/api/teams/$teamId/pillars/memory")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const fallbackProvenance = {
          source: "consequence_memories (webhook-driven causal records)",
          syncedAt: new Date().toISOString(),
          repoCount: 0,
          coverage: 0,
          isEstimated: false,
        };
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.teamId, identity);
          const url = new URL(request.url);
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
          const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
          const isSolvedRaw = url.searchParams.get("is_solved");
          const result = await listConsequenceRecords({
            workspaceId: params.teamId,
            isSolved: isSolvedRaw === null ? undefined : isSolvedRaw === "true",
            resolutionStatus: url.searchParams.get("resolution_status") ?? undefined,
            severity: url.searchParams.get("severity") ?? undefined,
            limit,
            offset,
          });
          if (result.note)
            return json(
              pillarErrorEnvelope("consequence_memories_unavailable", result.note, true, fallbackProvenance),
              { status: 503 },
            );
          const repos = [...new Set(result.records.map((r) => r.repo_id))];
          const provenance = {
            source: fallbackProvenance.source,
            syncedAt: result.records[0]?.last_seen_at ?? new Date().toISOString(),
            repoCount: repos.length,
            coverage: repos.length ? 1 : 0,
            isEstimated: false,
          };
          return json(
            pillarEnvelope(
              result.records.length ? "ok" : "empty",
              { records: result.records, total: result.total, limit, offset },
              provenance,
            ),
          );
        } catch (error) {
          if (error instanceof Response) return error;
          const failure =
            error instanceof Error ? error : new Error("Memory pillar failed.");
          return json(
            pillarErrorEnvelope("memory_failed", failure.message, true, fallbackProvenance),
            { status: 500 },
          );
        }
      },
    },
  },
});

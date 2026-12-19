import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import {
  loadRepoFacts,
  provenanceFor,
  sharedSurfacesFor,
} from "@/lib/pillars.server";
import { listConsequenceRecords } from "@/lib/consequence-records.server";
import { pillarEnvelope, pillarErrorEnvelope } from "@/lib/pillar-envelope";

export const Route = createFileRoute("/api/teams/$teamId/pillars/impact")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const fallbackProvenance = {
          source: "cross-repo shared-surface reach from stored analyses + open incidents",
          syncedAt: new Date().toISOString(),
          repoCount: 0,
          coverage: 0,
          isEstimated: false,
        };
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.teamId, identity);
          const facts = await loadRepoFacts(params.teamId);
          const provenance = provenanceFor(facts, fallbackProvenance.source);
          const surfaces = sharedSurfacesFor(facts);
          // Exact blast radius: a surface change seeded by EVERY file that
          // uses it reaches every other repo using the same surface.
          const byRepo = new Map<string, { files: string[]; surfaces: string[] }>();
          for (const surface of surfaces) {
            for (const usage of surface.usage) {
              for (const other of surface.usage) {
                if (other.repository === usage.repository) continue;
                const entry = byRepo.get(other.repository) ?? { files: [], surfaces: [] };
                for (const file of other.files)
                  if (!entry.files.includes(file)) entry.files.push(file);
                if (!entry.surfaces.includes(surface.name)) entry.surfaces.push(surface.name);
                byRepo.set(other.repository, entry);
              }
            }
          }
          const incidents = await listConsequenceRecords({
            workspaceId: params.teamId,
            isSolved: false,
            limit: 100,
            offset: 0,
          }).catch(() => ({ records: [], total: 0 }));
          const data = {
            blastRadius: [...byRepo.entries()]
              .map(([repository, value]) => ({ repository, ...value }))
              .sort((a, b) => b.files.length - a.files.length || a.repository.localeCompare(b.repository)),
            openIncidents: incidents.total,
            recentIncidentIds: incidents.records.slice(0, 10).map((r) => r.id),
          };
          const status = !facts.length
            ? "empty"
            : facts.every((f) => f.analyzed)
              ? "ok"
              : "partial";
          return json(pillarEnvelope(status, data, provenance));
        } catch (error) {
          if (error instanceof Response) return error;
          const failure =
            error instanceof Error ? error : new Error("Impact pillar failed.");
          return json(
            pillarErrorEnvelope("impact_failed", failure.message, true, fallbackProvenance),
            { status: 500 },
          );
        }
      },
    },
  },
});

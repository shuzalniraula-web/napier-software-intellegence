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
import { pillarEnvelope, pillarErrorEnvelope } from "@/lib/pillar-envelope";

export const Route = createFileRoute("/api/teams/$teamId/pillars/architecture")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const fallbackProvenance = {
          source: "stored_compiler_analyses + shared surface edges",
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
          if (!facts.length)
            return json(pillarEnvelope("empty", { repos: [], edges: [] }, provenance));
          const surfaces = sharedSurfacesFor(facts);
          const edges = surfaces.flatMap((surface) =>
            surface.usage.flatMap((from) =>
              surface.usage
                .filter((to) => to.repository !== from.repository)
                .map((to) => ({
                  from: from.repository,
                  to: to.repository,
                  surface: surface.name,
                  kind: surface.kind,
                  files: to.files.length,
                })),
            ),
          );
          const data = {
            repos: facts.map((fact) => ({
              repository: fact.repository,
              owner: fact.owner,
              analyzed: fact.analyzed,
              files: fact.fileCount,
              internalEdges: fact.internalEdges,
              services: fact.services.length,
              resources: fact.resources.length,
            })),
            edges,
          };
          const status = facts.every((f) => f.analyzed) ? "ok" : "partial";
          return json(pillarEnvelope(status, data, provenance));
        } catch (error) {
          if (error instanceof Response) return error;
          const failure =
            error instanceof Error ? error : new Error("Architecture pillar failed.");
          return json(
            pillarErrorEnvelope("architecture_failed", failure.message, true, fallbackProvenance),
            { status: 500 },
          );
        }
      },
    },
  },
});

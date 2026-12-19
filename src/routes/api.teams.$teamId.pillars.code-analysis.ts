import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import {
  loadRepoFacts,
  provenanceFor,
  sharedSurfacesFor,
} from "@/lib/pillars.server";
import { pillarEnvelope, pillarErrorEnvelope } from "@/lib/pillar-envelope";

export const Route = createFileRoute("/api/teams/$teamId/pillars/code-analysis")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const fallbackProvenance = {
          source: "stored_compiler_analyses (workspace context)",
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
            return json(pillarEnvelope("empty", { repos: [], sharedSurfaces: [] }, provenance));
          const data = {
            repos: facts.map((fact) => ({
              repository: fact.repository,
              analyzed: fact.analyzed,
              files: fact.fileCount,
              internalEdges: fact.internalEdges,
              exports: fact.exports,
              services: fact.services.map((s) => s.name),
              resources: fact.resources.map((r) => r.name),
              envVars: fact.envVars,
            })),
            sharedSurfaces: sharedSurfacesFor(facts),
          };
          const status =
            facts.every((f) => f.analyzed) && data.sharedSurfaces.length ? "ok" : "partial";
          return json(pillarEnvelope(status, data, provenance));
        } catch (error) {
          if (error instanceof Response) return error;
          const failure =
            error instanceof Error ? error : new Error("Code analysis pillar failed.");
          return json(
            pillarErrorEnvelope("code_analysis_failed", failure.message, true, fallbackProvenance),
            { status: 500 },
          );
        }
      },
    },
  },
});

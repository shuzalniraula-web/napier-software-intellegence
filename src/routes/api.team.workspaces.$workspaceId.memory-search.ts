import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { collectWorkspaceMemoryEvidence, memoryTerms } from "@/lib/workspace-memory.server";

/** Searchable company memory. Answers are evidence cards with citations. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/memory-search")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 200);
          if (!query) return json({ results: [], total: 0, query });
          const words = memoryTerms(query);
          if (words.length === 1 && query.length < 3)
            return json({ results: [], total: 0, query });

          const ranked = await collectWorkspaceMemoryEvidence(params.workspaceId, query);
          return json({ results: ranked.slice(0, 25), total: ranked.length, query });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

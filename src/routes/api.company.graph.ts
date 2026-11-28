import { createFileRoute } from "@tanstack/react-router";
import { loadCompanyGraph } from "@/lib/company-graph.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/company/graph")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          return json(await loadCompanyGraph(identity.id));
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

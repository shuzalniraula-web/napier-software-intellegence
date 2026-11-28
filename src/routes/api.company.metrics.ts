import { createFileRoute } from "@tanstack/react-router";
import { loadCompanyMetrics } from "@/lib/analytics.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/company/metrics")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          return json(await loadCompanyMetrics(identity.id));
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

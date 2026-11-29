import { createFileRoute } from "@tanstack/react-router";
import { loadInfrastructureStatus } from "@/lib/infrastructure-status.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/company/infrastructure")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await getTeamIdentity(request);
          return json(await loadInfrastructureStatus());
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { loadCompanyReport } from "@/lib/company-report.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/company/report")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          return json(await loadCompanyReport(identity.id));
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

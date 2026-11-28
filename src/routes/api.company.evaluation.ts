import { createFileRoute } from "@tanstack/react-router";
import { loadEvaluation } from "@/lib/evaluation.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/company/evaluation")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          return json(await loadEvaluation(identity.id));
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

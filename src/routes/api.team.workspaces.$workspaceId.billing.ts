import { createFileRoute } from "@tanstack/react-router";
import { allocate, valueRatio } from "@/lib/billing";
import { loadEvaluation } from "@/lib/evaluation.server";
import { json } from "@/lib/integrations/github";
import { loadMetering } from "@/lib/observability.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/billing")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const [totals, evaluation] = await Promise.all([
            loadMetering(params.workspaceId),
            loadEvaluation(params.workspaceId),
          ]);
          const allocation = allocate(totals);
          return json({
            ...allocation,
            evidence: {
              coverage: evaluation.coverage,
              creditsSaved: evaluation.creditsSaved,
              risksCaught: evaluation.risksCaught,
              valueRatio:
                evaluation.coverage === "measured"
                  ? valueRatio(allocation.subtotal, evaluation.creditsSaved, evaluation.risksCaught)
                  : null,
            },
            note: "Allocation only — Napier does not charge or collect payments.",
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

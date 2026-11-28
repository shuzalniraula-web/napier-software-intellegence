import { createFileRoute } from "@tanstack/react-router";
import { readDecisionLedger, verifyDecisionLedger } from "@/lib/decision-ledger.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

/** Append-only audit trail for guarded actions and policy changes. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/decisions")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const [entries, verification] = await Promise.all([
            readDecisionLedger(params.workspaceId),
            verifyDecisionLedger(params.workspaceId),
          ]);
          return json({ entries, verification });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

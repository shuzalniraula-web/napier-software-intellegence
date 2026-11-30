import { createFileRoute } from "@tanstack/react-router";
import {
  loadLedgerSettings,
  saveLedgerSettings,
} from "@/lib/decision-ledger.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/decisions/settings")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          return json(await loadLedgerSettings(params.workspaceId));
        } catch (error) {
          return apiError(error);
        }
      },
      PUT: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspacePermission(params.workspaceId, identity, "manage_policy");
          const body = await readTeamJson<{ retentionDays?: unknown }>(request, 16_384);
          return json(
            await saveLedgerSettings({
              workspaceId: params.workspaceId,
              retentionDays: Number(body.retentionDays ?? 2_557),
              actor: identity.login,
            }),
          );
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

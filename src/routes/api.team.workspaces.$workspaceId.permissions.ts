import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { PERMISSION_ACTIONS, type PermissionAction } from "@/lib/workspace-permissions";
import {
  deleteGrant,
  loadGrants,
  requireWorkspacePermission,
  saveGrant,
} from "@/lib/workspace-permissions.server";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/permissions")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          return json({
            grants: await loadGrants(params.workspaceId),
            actions: PERMISSION_ACTIONS,
          });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const member = await requireWorkspacePermission(
            params.workspaceId,
            identity,
            "manage_policy",
          );
          const body = await readTeamJson<Record<string, unknown>>(request, 16_384);
          const action = String(body["action"] ?? "") as PermissionAction;
          const githubUserId = String(body["githubUserId"] ?? "");
          const effect = body["effect"] === "deny" ? "deny" : "allow";
          if (!PERMISSION_ACTIONS.includes(action) || !githubUserId)
            return json({ error: "A valid member and action are required." }, { status: 400 });
          await saveGrant({
            workspaceId: params.workspaceId,
            githubUserId,
            action,
            repository: typeof body["repository"] === "string" ? body["repository"].trim() : null,
            path: typeof body["path"] === "string" ? body["path"].trim() : null,
            effect,
            actor: identity.login,
          });
          return json({ grants: await loadGrants(params.workspaceId), role: member.role }, { status: 201 });
        } catch (error) {
          return apiError(error);
        }
      },
      DELETE: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspacePermission(params.workspaceId, identity, "manage_policy");
          const body = await readTeamJson<{ id?: unknown }>(request, 16_384);
          const id = typeof body.id === "string" ? body.id : "";
          if (!/^[0-9a-f-]{36}$/i.test(id))
            return json({ error: "Invalid grant id." }, { status: 400 });
          await deleteGrant(params.workspaceId, id);
          return json({ grants: await loadGrants(params.workspaceId) });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

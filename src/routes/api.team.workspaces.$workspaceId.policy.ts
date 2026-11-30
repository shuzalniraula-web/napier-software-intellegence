import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { DEFAULT_POLICY, type WorkspacePolicy } from "@/lib/workspace-policy";
import { appendDecision } from "@/lib/decision-ledger.server";
import { loadWorkspacePolicy, saveWorkspacePolicy } from "@/lib/workspace-policy.server";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/policy")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          return json({ policy: await loadWorkspacePolicy(params.workspaceId) });
        } catch (error) {
          return apiError(error);
        }
      },
      PUT: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspacePermission(params.workspaceId, identity, "manage_policy");
          const body = await readTeamJson<Partial<WorkspacePolicy>>(request, 16_384);
          const policy: WorkspacePolicy = {
            maxRiskScore: Math.max(
              0,
              Math.min(100, Math.round(Number(body.maxRiskScore ?? DEFAULT_POLICY.maxRiskScore))),
            ),
            requireReviewForHighBlast: Boolean(
              body.requireReviewForHighBlast ?? DEFAULT_POLICY.requireReviewForHighBlast,
            ),
            protectedPaths: Array.isArray(body.protectedPaths)
              ? body.protectedPaths.filter((item): item is string => typeof item === "string").slice(0, 100)
              : [],
            ownerOverrides:
              body.ownerOverrides && typeof body.ownerOverrides === "object" && !Array.isArray(body.ownerOverrides)
                ? Object.fromEntries(
                    Object.entries(body.ownerOverrides)
                      .filter(([, value]) => typeof value === "string")
                      .slice(0, 100),
                  )
                : {},
            updatedAt: null,
            updatedBy: identity.login,
          };
          await saveWorkspacePolicy(params.workspaceId, policy, identity.login);
          try {
            await appendDecision({
              workspaceId: params.workspaceId,
              actor: identity.login,
              eventType: "policy_saved",
              subject: "workspace-policy",
              payload: {
                maxRiskScore: policy.maxRiskScore,
                requireReviewForHighBlast: policy.requireReviewForHighBlast,
                protectedPaths: policy.protectedPaths.length,
                ownerOverrides: Object.keys(policy.ownerOverrides).length,
              },
            });
          } catch {
            // Ledger migration is optional; never block a policy save.
          }
          return json({ policy: await loadWorkspacePolicy(params.workspaceId) });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

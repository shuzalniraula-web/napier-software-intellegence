import { createFileRoute } from "@tanstack/react-router";
import { loadCompanyPolicy, saveCompanyPolicy } from "@/lib/company-graph.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
} from "@/lib/team-workspaces.server";
import { DEFAULT_POLICY, type WorkspacePolicy } from "@/lib/workspace-policy";

export const Route = createFileRoute("/api/company/policy")({
  server: {
    handlers: {
      PUT: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const body = await readTeamJson<Partial<WorkspacePolicy>>(request, 16_384);
          const policy: WorkspacePolicy = {
            maxRiskScore: Math.max(0, Math.min(100, Math.round(Number(body.maxRiskScore ?? DEFAULT_POLICY.maxRiskScore)))),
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
          await saveCompanyPolicy(identity.id, policy, identity.login);
          return json({ policy: await loadCompanyPolicy(identity.id) });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

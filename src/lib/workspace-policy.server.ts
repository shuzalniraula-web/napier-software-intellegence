import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { DEFAULT_POLICY, type WorkspacePolicy } from "@/lib/workspace-policy";

type Row = {
  max_risk_score: number;
  require_review_for_high_blast: boolean;
  protected_paths: unknown;
  owner_overrides: unknown;
  updated_at: string | null;
  updated_by_github_login: string | null;
};

function client() {
  return supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          maybeSingle(): Promise<{ data: Row | null; error: { message: string } | null }>;
        };
      };
      upsert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    };
  };
}

export async function hasWorkspacePolicy(workspaceId: string) {
  try {
    const { data } = await client()
      .from("team_workspace_policies")
      .select("workspace_id")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    return Boolean(data);
  } catch {
    return false;
  }
}

/** Missing migration = safe defaults, never a broken workspace. */
export async function loadWorkspacePolicy(workspaceId: string): Promise<WorkspacePolicy> {
  try {
    const { data, error } = await client()
      .from("team_workspace_policies")
      .select(
        "max_risk_score, require_review_for_high_blast, protected_paths, owner_overrides, updated_at, updated_by_github_login",
      )
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error || !data) return DEFAULT_POLICY;
    return {
      maxRiskScore: Math.max(0, Math.min(100, Number(data.max_risk_score) || 0)),
      requireReviewForHighBlast: Boolean(data.require_review_for_high_blast),
      protectedPaths: Array.isArray(data.protected_paths)
        ? data.protected_paths.filter((item): item is string => typeof item === "string").slice(0, 100)
        : [],
      ownerOverrides:
        data.owner_overrides && typeof data.owner_overrides === "object" && !Array.isArray(data.owner_overrides)
          ? Object.fromEntries(
              Object.entries(data.owner_overrides as Record<string, unknown>)
                .filter((entry): entry is [string, string] => typeof entry[1] === "string")
                .slice(0, 100),
            )
          : {},
      updatedAt: data.updated_at,
      updatedBy: data.updated_by_github_login,
    };
  } catch {
    return DEFAULT_POLICY;
  }
}

export async function saveWorkspacePolicy(
  workspaceId: string,
  policy: WorkspacePolicy,
  login: string,
) {
  const { error } = await client().from("team_workspace_policies").upsert({
    workspace_id: workspaceId,
    max_risk_score: policy.maxRiskScore,
    require_review_for_high_blast: policy.requireReviewForHighBlast,
    protected_paths: policy.protectedPaths.slice(0, 100),
    owner_overrides: policy.ownerOverrides,
    updated_at: new Date().toISOString(),
    updated_by_github_login: login,
  });
  if (error) throw new Error("Apply 20261128000000_workspace_policies.sql to save policies.");
}

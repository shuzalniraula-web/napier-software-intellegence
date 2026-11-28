import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { DEFAULT_POLICY, type WorkspacePolicy } from "@/lib/workspace-policy";
import { hasWorkspacePolicy, loadWorkspacePolicy } from "@/lib/workspace-policy.server";

type PolicyRow = {
  max_risk_score: number;
  require_review_for_high_blast: boolean;
  protected_paths: unknown;
  owner_overrides: unknown;
  updated_at: string | null;
  updated_by_github_login: string | null;
};

const policyClient = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          maybeSingle(): Promise<{ data: PolicyRow | null; error: { message: string } | null }>;
        };
      };
    };
  };

export async function loadCompanyPolicy(ownerId: string): Promise<WorkspacePolicy> {
  try {
    const { data, error } = await policyClient()
      .from("team_company_policies")
      .select(
        "max_risk_score, require_review_for_high_blast, protected_paths, owner_overrides, updated_at, updated_by_github_login",
      )
      .eq("owner_github_user_id", ownerId)
      .maybeSingle();
    if (error || !data) return DEFAULT_POLICY;
    return {
      maxRiskScore: Math.max(0, Math.min(100, Number(data.max_risk_score) || 0)),
      requireReviewForHighBlast: Boolean(data.require_review_for_high_blast),
      protectedPaths: Array.isArray(data.protected_paths)
        ? data.protected_paths.filter((item): item is string => typeof item === "string")
        : [],
      ownerOverrides:
        data.owner_overrides && typeof data.owner_overrides === "object" && !Array.isArray(data.owner_overrides)
          ? Object.fromEntries(
              Object.entries(data.owner_overrides as Record<string, unknown>).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            )
          : {},
      updatedAt: data.updated_at,
      updatedBy: data.updated_by_github_login,
    };
  } catch {
    return DEFAULT_POLICY;
  }
}

export async function saveCompanyPolicy(ownerId: string, policy: WorkspacePolicy, login: string) {
  const { error } = await (
    supabaseAdmin as unknown as {
      from(name: string): { upsert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }> };
    }
  )
    .from("team_company_policies")
    .upsert({
      owner_github_user_id: ownerId,
      max_risk_score: policy.maxRiskScore,
      require_review_for_high_blast: policy.requireReviewForHighBlast,
      protected_paths: policy.protectedPaths.slice(0, 100),
      owner_overrides: policy.ownerOverrides,
      updated_at: new Date().toISOString(),
      updated_by_github_login: login,
    });
  if (error) throw new Error("Apply 20261128020000_company_graph.sql to save company policy.");
}

/** All workspaces this person can see, with inherited policy applied. */
export async function loadCompanyGraph(userId: string) {
  const [owned, member] = await Promise.all([
    supabaseAdmin
      .from("team_workspaces")
      .select("id, name, created_at")
      .eq("created_by_github_user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
    supabaseAdmin
      .from("team_workspace_members")
      .select("workspace_id")
      .eq("github_user_id", userId)
      .limit(50),
  ]);
  const memberIds = (member.data ?? []).map((row) => String(row.workspace_id));
  const workspaces = [...(owned.data ?? [])];
  for (const id of memberIds) {
    if (!workspaces.some((workspace) => workspace.id === id)) {
      workspaces.push({ id, name: "Shared workspace", created_at: new Date().toISOString() });
    }
  }

  const companyPolicy = await loadCompanyPolicy(userId);
  const items = await Promise.all(
    workspaces.slice(0, 50).map(async (workspace) => {
      const [repos, overridden] = await Promise.all([
        supabaseAdmin
          .from("team_workspace_repositories")
          .select("repository_full_name")
          .eq("workspace_id", workspace.id)
          .limit(100),
        hasWorkspacePolicy(workspace.id),
      ]);
      return {
        id: workspace.id,
        name: workspace.name,
        repositories: (repos.data ?? []).map((row) => String(row.repository_full_name)),
        policy: overridden ? await loadWorkspacePolicy(workspace.id) : companyPolicy,
        inherited: !overridden,
      };
    }),
  );
  return {
    owner: userId,
    workspaces: items,
    companyPolicy,
    repositories: [...new Set(items.flatMap((item) => item.repositories))].sort(),
  };
}

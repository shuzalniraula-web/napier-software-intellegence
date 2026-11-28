import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadWorkspaceLedger } from "@/lib/workspace-ledger.server";
import { tunePolicy, type TunedPolicy } from "@/lib/self-tuning-policy";

type EventRow = { props: Record<string, unknown>; created_at: string };

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: EventRow[] | null; error: { message: string } | null }>;
          };
        };
      };
      insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    };
  };

function latestBudgets(rows: EventRow[]) {
  const byPath = new Map<string, number>();
  for (const row of rows) {
    const path = row.props["path"];
    const score = row.props["score"];
    if (typeof path === "string" && typeof score === "number") byPath.set(path, score);
  }
  return byPath;
}

/** Called when a real outcome arrives — no user request required. */
export async function retuneWorkspacesForRepository(repository: string) {
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("workspace_id")
    .eq("repository_full_name", repository)
    .limit(100);
  const workspaceIds = [...new Set((links.data ?? []).map((row) => String(row.workspace_id)))];
  const applied: Array<{ workspaceId: string; path: string; score: number }> = [];

  for (const workspaceId of workspaceIds) {
    try {
      const [{ risk }, prior] = await Promise.all([
        loadWorkspaceLedger(workspaceId),
        client()
          .from("nykst_activation_events")
          .select("props, created_at")
          .eq("event", "guard_retuned")
          .order("created_at", { ascending: false })
          .limit(5_000),
      ]);
      const previous = latestBudgets(prior.data ?? []);
      for (const budget of tunePolicy(risk.areas, 60).budgets) {
        if (budget.delta === 0 || previous.get(budget.path) === budget.score) continue;
        const { error } = await client().from("nykst_activation_events").insert({
          session_id: `retune-${workspaceId}-${budget.path}`,
          github_user_id: null,
          event: "guard_retuned",
          props: {
            workspace_id: workspaceId,
            repository,
            path: budget.path,
            score: budget.score,
            delta: budget.delta,
            reason: budget.reason,
            source: "webhook",
          },
          path: "/api/webhooks/github",
          created_at: new Date().toISOString(),
        });
        if (!error) applied.push({ workspaceId, path: budget.path, score: budget.score });
      }
    } catch {
      // Learning must never fail the webhook that delivered the outcome.
    }
  }
  return applied;
}

/** Latest learned budgets for a workspace, used by the act guard. */
export async function loadLearnedBudgets(workspaceId: string): Promise<TunedPolicy> {
  try {
    const { data } = await client()
      .from("nykst_activation_events")
      .select("props, created_at")
      .eq("event", "guard_retuned")
      .order("created_at", { ascending: false })
      .limit(5_000);
    const budgets = (data ?? [])
      .filter((row) => row.props["workspace_id"] === workspaceId)
      .map((row) => {
        const path = row.props["path"];
        const score = row.props["score"];
        return typeof path === "string" && typeof score === "number"
          ? {
              path,
              score,
              delta: Number(row.props["delta"] ?? 0),
              accuracy: null,
              calibration: "learned",
              resolved: 0,
              breaks: 0,
              reason: String(row.props["reason"] ?? "Learned from outcomes."),
            }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .filter((item, index, items) => items.findIndex((other) => other.path === item.path) === index);
    return { budgets, changes: budgets.length };
  } catch {
    return { budgets: [], changes: 0 };
  }
}

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadWorkspaceContext } from "@/lib/team-workspaces.server";

/**
 * Every signal in a workspace passes through here. Redacting at this one
 * boundary means a credential pasted into any source — MCP, a webhook, a
 * Gmail sync, a cowork run — cannot be written to a table everyone reads.
 * The original is still shown to the person who wrote it, where it matters.
 */
const SECRET_VALUE =
  /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{12,}|\b(?:api[_-]?key|secret|token|password|private[_-]?key)\b\s*[:=]\s*["'`]?[^\s"'`]{16,})/gi;

function redact(row: InsertRow): InsertRow {
  const clean = (value: string) => value.replace(SECRET_VALUE, "<redacted>");
  return {
    ...row,
    title: clean(row.title),
    summary: clean(row.summary),
    actor: row.actor ? clean(row.actor) : row.actor,
    payload: JSON.parse(clean(JSON.stringify(row.payload))) as Record<string, unknown>,
  };
}

export type WorkspaceSignal = {
  id: string;
  source: string;
  source_id: string | null;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
  payload: Record<string, unknown>;
};

type InsertRow = {
  workspace_id: string;
  source: string;
  source_id: string | null;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
  payload: Record<string, unknown>;
};

const TABLE = "workspace_signals";

/** Best-effort write: the app still works before the migration is applied. */
export async function insertWorkspaceSignal(row: InsertRow) {
  try {
    const client = supabaseAdmin as unknown as {
      from(name: string): { insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }> };
    };
    const { error } = await client.from(TABLE).insert(redact(row) as unknown as Record<string, unknown>);
    if (error) return false;
    return true;
  } catch {
    return false;
  }
}

/** Resolves which workspaces contain a repository so a webhook can fan out once. */
export async function workspacesForRepository(repository: string) {
  try {
    const { data, error } = await supabaseAdmin
      .from("team_workspace_repositories")
      .select("workspace_id")
      .eq("repository_full_name", repository)
      .limit(50);
    if (error) return [];
    return (data ?? []).map((row) => row.workspace_id as string);
  } catch {
    return [];
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function fallbackSignals(rows: unknown[]): WorkspaceSignal[] {
  const signals: WorkspaceSignal[] = [];
  for (const row of rows) {
    const record = asObject(row);
    const repository = text(record["repository_full_name"]);
    const actor = text(record["contributor_github_login"]) || null;
    const context = asObject(record["context"]);
    const commits = Array.isArray(context["commits"]) ? context["commits"] : [];
    const pulls = Array.isArray(context["pull_requests"]) ? context["pull_requests"] : [];
    for (const item of commits.slice(0, 8)) {
      const commit = asObject(item);
      signals.push({
        id: `commit-${text(commit["sha"])}-${signals.length}`,
        source: "github",
        source_id: text(commit["sha"]) || null,
        repository_full_name: repository || null,
        path: null,
        actor,
        severity: "info",
        title: text(commit["message"], "Commit").slice(0, 160),
        summary: `Recent commit in ${repository}`,
        occurred_at: text(commit["date"]) || new Date().toISOString(),
        payload: commit as Record<string, unknown>,
      });
    }
    for (const item of pulls.slice(0, 8)) {
      const pull = asObject(item);
      signals.push({
        id: `pull-${text(pull["number"])}-${signals.length}`,
        source: "github",
        source_id: text(pull["number"]) || null,
        repository_full_name: repository || null,
        path: null,
        actor,
        severity: "info",
        title: text(pull["title"], "Pull request").slice(0, 160),
        summary: `Pull request in ${repository}`,
        occurred_at: text(pull["merged_at"]) || new Date().toISOString(),
        payload: pull as Record<string, unknown>,
      });
    }
  }
  return signals.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)).slice(0, 200);
}

/** One request for the whole workspace. Falls back to compact repo context before migration. */
export async function loadWorkspaceSignals(
  workspaceId: string,
  since: string | null = null,
  limit = 200,
): Promise<{ signals: WorkspaceSignal[]; source: "rpc" | "context" }> {
  try {
    const client = supabaseAdmin as unknown as {
      rpc(name: string, args: Record<string, unknown>): Promise<{
        data: WorkspaceSignal[] | null;
        error: { message: string } | null;
      }>;
    };
    const { data, error } = await client.rpc("team_workspace_signal_feed", {
      p_workspace_id: workspaceId,
      p_since: since,
      p_limit: limit,
    });
    if (!error && data) return { signals: data, source: "rpc" };
  } catch {
    /* fall through */
  }
  const rows = await loadWorkspaceContext(workspaceId);
  return { signals: fallbackSignals(rows), source: "context" };
}

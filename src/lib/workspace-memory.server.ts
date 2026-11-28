import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadWorkspaceContext, type TeamIdentity } from "@/lib/team-workspaces.server";
import { insertWorkspaceSignal, loadWorkspaceSignals } from "@/lib/workspace-signals.server";

export type MemoryEvidence = {
  source: string;
  title: string;
  detail: string;
  repository: string | null;
  path: string | null;
  actor: string | null;
  at: string;
  strength: "direct" | "supporting";
};

export function memoryTerms(query: string) {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 2)
    .slice(0, 12);
}

function score(text: string, words: string[]) {
  const lower = text.toLowerCase();
  return words.reduce((total, word) => total + (lower.includes(word) ? 1 : 0), 0);
}

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function rank(results: MemoryEvidence[]) {
  return results.sort((a, b) => {
    const bySource = (a.strength === "direct" ? 1 : 0) - (b.strength === "direct" ? 1 : 0);
    if (bySource) return -bySource;
    return Date.parse(b.at) - Date.parse(a.at);
  });
}

/**
 * One gatherer for company memory: signals, past Co Work decisions and saved
 * repository context. Both search and the answer engine read the same sources.
 */
export async function collectWorkspaceMemoryEvidence(
  workspaceId: string,
  query: string,
  options: { includeRecentFallback?: boolean } = {},
): Promise<MemoryEvidence[]> {
  const words = memoryTerms(query);
  const results: MemoryEvidence[] = [];

  const { signals } = await loadWorkspaceSignals(workspaceId, null, 200);
  for (const signal of signals) {
    if (score(`${signal.title} ${signal.summary} ${signal.actor ?? ""}`, words)) {
      results.push({
        source: signal.source,
        title: signal.title,
        detail: signal.summary,
        repository: signal.repository_full_name,
        path: signal.path,
        actor: signal.actor,
        at: signal.occurred_at,
        strength: "direct",
      });
    }
  }

  const { data: runs } = await supabaseAdmin
    .from("team_workspace_cowork_runs")
    .select("question, summary, report, repository_names, created_at")
    .eq("workspace_id", workspaceId)
    .limit(100);
  for (const run of runs ?? []) {
    if (!score(`${run.question} ${run.summary ?? ""}`, words)) continue;
    results.push({
      source: "decision",
      title: run.question,
      detail: text(run.summary).slice(0, 400),
      repository: Array.isArray(run.repository_names) ? String(run.repository_names[0]) : null,
      path: null,
      actor: null,
      at: run.created_at,
      strength: "supporting",
    });
  }

  const contextRows = await loadWorkspaceContext(workspaceId);
  for (const row of contextRows) {
    const record = object(row);
    const context = object(record["context"]);
    const analysis = object(context["analysis"]);
    const stats = object(analysis["stats"]);
    const repo = text(record["repository_full_name"]);
    if (
      !score(
        `${repo} ${JSON.stringify(analysis["packages"] ?? [])} ${text(context["summary"])} ${JSON.stringify(stats)}`,
        words,
      )
    )
      continue;
    results.push({
      source: "repository",
      title: repo || "Repository context",
      detail: `${stats["sourceFiles"] ?? "?"} source files · ${stats["internalEdges"] ?? "?"} import edges · ${text(context["snapshot_created_at"])} snapshot`,
      repository: repo || null,
      path: null,
      actor: text(record["contributor_github_login"]) || null,
      at: text(context["snapshot_created_at"]) || new Date().toISOString(),
      strength: "supporting",
    });
  }

  // The answer engine can reason over recent activity when a question has no
  // keyword match, but labels it as supporting context, never as a direct hit.
  if (options.includeRecentFallback && results.length < 3) {
    for (const signal of signals.slice(0, 5)) {
      results.push({
        source: signal.source,
        title: `Recent activity · ${signal.title}`,
        detail: signal.summary,
        repository: signal.repository_full_name,
        path: signal.path,
        actor: signal.actor,
        at: signal.occurred_at,
        strength: "supporting",
      });
    }
  }

  return rank(results);
}

/** Persist an answer as a searchable signal in the same workspace bus. */
export async function rememberAnswer(args: {
  workspaceId: string;
  identity: TeamIdentity;
  question: string;
  answer: string;
  evidence: MemoryEvidence[];
  provider: string;
}) {
  const repository = args.evidence.find((item) => item.repository)?.repository ?? null;
  return insertWorkspaceSignal({
    workspace_id: args.workspaceId,
    source: "system",
    source_id: null,
    repository_full_name: repository,
    path: null,
    actor: args.identity.login,
    severity: "info",
    title: args.question.slice(0, 400),
    summary: args.answer.slice(0, 6000),
    occurred_at: new Date().toISOString(),
    payload: {
      kind: "answer",
      provider: args.provider,
      evidence: args.evidence.map(({ source, title, repository: repo, path, at }) => ({
        source,
        title,
        repository: repo,
        path,
        at,
      })),
    },
  });
}

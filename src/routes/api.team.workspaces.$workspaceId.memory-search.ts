import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, loadWorkspaceContext, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

type Result = {
  source: string;
  title: string;
  detail: string;
  repository: string | null;
  path: string | null;
  actor: string | null;
  at: string;
  strength: "direct" | "supporting";
};

function terms(query: string) {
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

/** Searchable company memory. Answers are evidence cards with citations. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/memory-search")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 200);
          const words = terms(query);
          if (words.length === 1 && query.length < 3)
            return json({ results: [], total: 0, query });

          const results: Result[] = [];

          const { signals } = await loadWorkspaceSignals(params.workspaceId, null, 200);
          for (const signal of signals) {
            const rank = score(`${signal.title} ${signal.summary} ${signal.actor ?? ""}`, words);
            if (!rank) continue;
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

          const { data: runs } = await supabaseAdmin
            .from("team_workspace_cowork_runs")
            .select("question, summary, report, repository_names, created_at")
            .eq("workspace_id", params.workspaceId)
            .limit(100);
          for (const run of runs ?? []) {
            const rank = score(`${run.question} ${run.summary ?? ""}`, words);
            if (!rank) continue;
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

          const contextRows = await loadWorkspaceContext(params.workspaceId);
          for (const row of contextRows) {
            const record = object(row);
            const context = object(record["context"]);
            const analysis = object(context["analysis"]);
            const stats = object(analysis["stats"]);
            const repo = text(record["repository_full_name"]);
            const rank = score(
              `${repo} ${JSON.stringify(analysis["packages"] ?? [])} ${text(context["summary"])} ${JSON.stringify(stats)}`,
              words,
            );
            if (!rank) continue;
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

          const ranked = results.sort((a, b) => {
            const bySource = (a.strength === "direct" ? 1 : 0) - (b.strength === "direct" ? 1 : 0);
            if (bySource) return -bySource;
            return Date.parse(b.at) - Date.parse(a.at);
          });

          return json({ results: ranked.slice(0, 25), total: ranked.length, query });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

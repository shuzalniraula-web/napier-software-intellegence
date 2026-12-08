import { createFileRoute } from "@tanstack/react-router";
import { blastRadiusCheck, type BlastChange, type BlastReport, type TeamRepo } from "@/lib/blast-radius";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * Pre-commit guard: run Nykst's blast_radius on a real change, before the commit.
 *
 * The rule this route exists to enforce is one line long — a guard that cannot
 * say "block" is not a guard. The version before this one took file paths and
 * no contents, invented a placeholder string, and handed the same string to the
 * gate as both `before` and `after`. With no analysis and no change there was
 * nothing to diff, so it reported "all changed files passed analysis, commit
 * allowed" on every run. That is the single most dangerous reply in the product.
 *
 * So the contract changed to match what blast_radius actually needs:
 *
 *   POST /api/precommit/guard
 *   { changes: [{ path, before, after }] }        → real verdicts
 *
 * `before` and `after` are the current and proposed file contents, which is the
 * same shape every other Nykst caller sends. When either is missing the file is
 * reported as `unverifiable` with the reason, and it is never counted as passed.
 * When no analysis is stored the route says so rather than approving blind.
 */

/** Shape one caller sends for one file. */
type RawChange = {
  path?: unknown;
  before?: unknown;
  after?: unknown;
};

function readChanges(body: Record<string, unknown>): {
  changes: BlastChange[];
  unverifiable: Array<{ path: string; reason: string }>;
} {
  const changes: BlastChange[] = [];
  const unverifiable: Array<{ path: string; reason: string }> = [];
  const raw = body["changes"];

  if (Array.isArray(raw)) {
    for (const item of raw as RawChange[]) {
      if (!item || typeof item !== "object") continue;
      const path = typeof item.path === "string" ? item.path.trim() : "";
      if (!path) continue;
      const before = typeof item.before === "string" ? item.before : undefined;
      const after = typeof item.after === "string" ? item.after : undefined;
      // A change with neither side is a rename or a mode change: there is no
      // content to reason about, so it is named rather than waved through.
      if (before === undefined && after === undefined) {
        unverifiable.push({
          path,
          reason:
            "No before or after contents were sent, so there is no change to check. Send the current and proposed contents for this file.",
        });
        continue;
      }
      changes.push({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) });
    }
  }

  // The old shape is still accepted, because a caller sending paths alone is
  // trying to do the right thing and deserves to be told what is missing.
  const legacy = body["changedFiles"];
  if (Array.isArray(legacy)) {
    for (const item of legacy as unknown[]) {
      if (typeof item !== "string" || !item.trim()) continue;
      unverifiable.push({
        path: item.trim(),
        reason:
          "Only a file path was sent. A guard needs the contents to check: send changes: [{ path, before, after }] so Nykst can diff what is about to change.",
      });
    }
  }

  return { changes, unverifiable };
}

type IngestRow = {
  repository_full_name: string;
  payload: { analysis?: RepoAnalysis; history?: RepoHistory } | null;
};

/**
 * The most recent analysis for any repository, plus the other repositories of a
 * workspace so cross-repo importers are part of the verdict.
 *
 * Nothing here invents a repository: when nothing is stored the caller is told,
 * and a guard with no map does not claim to have checked anything.
 */
async function loadAnalysis(): Promise<{
  repository: string;
  analysis: RepoAnalysis;
  history?: RepoHistory;
  teamRepos: TeamRepo[];
} | null> {
  try {
    const { data, error } = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          select(columns: string): {
            eq(column: string, value: string): {
              order(
                column: string,
                options: { ascending: boolean },
              ): { limit(count: number): Promise<{ data: IngestRow[] | null; error: unknown }> };
            };
          };
        };
      }
    )
      .from("repository_ingestions")
      .select("repository_full_name, payload")
      .eq("provider", "github")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return null;

    const withAnalysis = (data ?? []).filter((row) => row.payload?.analysis?.files);
    if (!withAnalysis.length) return null;
    const head = withAnalysis[0]!;
    const teamRepos: TeamRepo[] = withAnalysis
      .slice(1)
      .map((row) => ({
        repository: row.repository_full_name,
        analysis: row.payload!.analysis!,
      }));
    return {
      repository: head.repository_full_name,
      analysis: head.payload!.analysis!,
      ...(head.payload!.history ? { history: head.payload!.history } : {}),
      teamRepos,
    };
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/precommit/guard")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const body = (await request.json()) as Record<string, unknown>;
          const { changes, unverifiable } = readChanges(body);

          if (!changes.length) {
            return Response.json(
              {
                // Not blocked, and explicitly not approved: nothing was checked.
                blocked: false,
                verdict: "not-checked",
                checkedFiles: 0,
                unverifiable,
                reason:
                  "No file contents were sent, so Nykst did not check anything. This is not a pass. Send changes: [{ path, before, after }] with the contents of each file you are about to commit.",
                howToEnable: [
                  "Send the current contents as `before` and your edit as `after` for each changed file.",
                  "Nykst diffs the real change against the stored import graph and returns clear, warn or block.",
                ],
              },
              { status: 400 },
            );
          }

          const stored = await loadAnalysis();
          if (!stored) {
            return Response.json(
              {
                blocked: false,
                verdict: "no-analysis",
                checkedFiles: 0,
                unverifiable,
                reason:
                  "No repository analysis is stored yet, so Nykst has no import graph to check this change against. Map and analyze a repository first — until then this guard cannot say anything about your change.",
                howToEnable: [
                  "Map a repository from the dashboard so Nykst can build its compiler-backed map.",
                  "Then re-run the guard with the same contents.",
                ],
              },
              { status: 200, headers: { "cache-control": "no-store" } },
            );
          }

          // Consequence memory is not loaded here: a lesson needs a workspace id,
          // and this endpoint is called by a local git hook with no session.
          // The guard therefore reports on the import graph alone and says so,
          // rather than fetching a workspace it cannot identify.
          const results: Array<{ path: string; verdict: string; reasons: string[]; impactLevel: string; runtimeDependents: number }> = [];
          const reports: Array<{ path: string; report: BlastReport }> = [];

          for (const change of changes) {
            const report = await blastRadiusCheck({
              analysis: stored.analysis,
              history: stored.history,
              repository: stored.repository,
              changes: [change],
              teamRepos: stored.teamRepos,
              filePath: change.path,
            });
            results.push({
              path: change.path,
              verdict: report.verdict,
              reasons: report.reasons,
              impactLevel: report.impact.level,
              runtimeDependents: report.impact.runtimeDependents,
            });
            reports.push({ path: change.path, report });
          }

          const blocked = reports.find((entry) => entry.report.verdict === "block");
          if (blocked) {
            return Response.json(
              {
                blocked: true,
                verdict: "block",
                repository: stored.repository,
                blockedFile: blocked.path,
                reason: blocked.report.reasons[0] ?? "Nykst blocked this change.",
                reasons: blocked.report.reasons,
                // The named importers are the evidence: a block that does not say
                // who breaks is an assertion, not a finding.
                breaks: blocked.report.breaks.slice(0, 12).map((entry) => ({
                  // The dependent that breaks, the file it imports, and the exact line.
                  path: entry.path,
                  imports: entry.importing,
                  line: entry.line,
                  certainty: entry.certainty,
                  exports: entry.exports,
                  note: entry.note,
                })),
                impact: blocked.report.impact,
                results,
                unverifiable,
                nextSteps: [
                  "Read the named importers above — those are the files this change breaks.",
                  "Run this same before/after through blast_radius to see the full chain.",
                  ...(unverifiable.length
                    ? [`${unverifiable.length} file(s) were not checked — see unverifiable.`]
                    : []),
                ],
              },
              { status: 200, headers: { "cache-control": "no-store" } },
            );
          }

          const warns = results.filter((r) => r.verdict === "warn").length;
          return Response.json(
            {
              blocked: false,
              verdict: warns ? "warn" : "clear",
              repository: stored.repository,
              results,
              unverifiable,
              checkedFiles: results.length,
              message: warns
                ? `Nykst checked ${results.length} file(s): ${warns} warned, none blocked. Read the warnings before committing.`
                : `Nykst checked ${results.length} file(s) against the stored import graph: nothing broke.`,
              // A partial check is a partial answer, and it has to read as one.
              ...(unverifiable.length
                ? {
                    partialCheck: true,
                    partialNote: `${unverifiable.length} file(s) were not checked because their contents were not sent. This verdict covers ${results.length} file(s) only.`,
                  }
                : {}),
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          console.error("Pre-commit guard error:", error);
          return Response.json(
            { error: error instanceof Error ? error.message : "Guard check failed" },
            { status: 500 },
          );
        }
      },
    },
  },
});
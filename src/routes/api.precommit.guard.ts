import { createFileRoute } from "@tanstack/react-router";
import { blastRadiusCheck, type BlastChange, type BlastReport, type TeamRepo } from "@/lib/blast-radius";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * Pre-commit guard: run Napier's blast_radius on a real change, before the commit.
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
 * same shape every other Napier caller sends. When either is missing the file is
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
          "Only a file path was sent. A guard needs the contents to check: send changes: [{ path, before, after }] so Napier can diff what is about to change.",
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
 * The analysis to check against, plus the other ingested repositories so
 * cross-repo importers are part of the verdict.
 *
 * A git hook has no Napier session, so this cannot resolve "your" analysis the
 * way a signed-in request does. It therefore checks the repository named in the
 * request — `git remote get-url origin` is a normal thing for a hook to know —
 * and refuses to guess when it is not given one. Falling back to whatever
 * ingestion happened to be latest would check one team's change against
 * another team's map and report a confident answer about the wrong repository.
 */
async function loadAnalysis(repository: string): Promise<{
  repository: string;
  analysis: RepoAnalysis;
  history?: RepoHistory;
  teamRepos: TeamRepo[];
} | null> {
  const table = (
    supabaseAdmin as unknown as {
      from(name: string): {
        select(columns: string): {
          eq(column: string, value: string): {
            order(
              column: string,
              options: { ascending: boolean },
            ): {
              limit(count: number): Promise<{ data: IngestRow[] | null; error: unknown }>;
            };
          };
        };
      };
    }
  ).from("repository_ingestions");

  try {
    let rows: IngestRow[];
    if (repository) {
      const { data, error } = await table
        .select("repository_full_name, payload")
        .eq("provider", "github")
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return null;
      // Filtered in code rather than by a second `eq`: Supabase's fluent surface
      // types this chain one level deep, and the repository filter is one line.
      rows = (data ?? []).filter((row) => row.repository_full_name === repository).slice(0, 1);
    } else {
      const { data, error } = await table
        .select("repository_full_name, payload")
        .eq("provider", "github")
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return null;
      rows = data ?? [];
    }

    const withAnalysis = rows.filter((row) => row.payload?.analysis?.files);
    if (!withAnalysis.length) return null;

    // Without a named repository the guard only proceeds when every stored
    // analysis is the same repository; otherwise it would be guessing whose
    // map it is using.
    if (!repository) {
      const names = new Set(withAnalysis.map((row) => row.repository_full_name));
      if (names.size > 1) return null;
    }

    const head = withAnalysis[0]!;
    const teamRepos: TeamRepo[] = withAnalysis
      .slice(1)
      .filter((row) => row.repository_full_name !== head.repository_full_name)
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
          const repository = typeof body["repository"] === "string" ? body["repository"].trim() : "";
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
                  "No file contents were sent, so Napier did not check anything. This is not a pass. Send changes: [{ path, before, after }] with the contents of each file you are about to commit.",
                howToEnable: [
                  "Send the current contents as `before` and your edit as `after` for each changed file.",
                  "Napier diffs the real change against the stored import graph and returns clear, warn or block.",
                ],
              },
              { status: 400 },
            );
          }

          const stored = await loadAnalysis(repository);
          if (!stored) {
            return Response.json(
              {
                blocked: false,
                verdict: "no-analysis",
                checkedFiles: 0,
                unverifiable,
                reason: repository
                  ? `No analysis is stored for ${repository}, so Napier has no import graph to check this change against. Analyze that repository first — until then this guard cannot say anything about your change.`
                  : "No repository analysis is stored, or more than one repository has been analyzed and this request did not say which one. Either way Napier has no single map to check against, so it is not approving your change.",
                howToEnable: [
                  "Analyze the repository you are changing, so Napier can build its compiler-backed map.",
                  "Pass repository: \"owner/name\" in the request — a hook gets it from `git remote get-url origin`.",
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
                reason: blocked.report.reasons[0] ?? "Napier blocked this change.",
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
                ? `Napier checked ${results.length} file(s): ${warns} warned, none blocked. Read the warnings before committing.`
                : `Napier checked ${results.length} file(s) against the stored import graph: nothing broke.`,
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
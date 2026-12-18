import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ensureRepositoryWebhook, json } from "@/lib/integrations/github";
import { mapConcurrent } from "@/lib/map-concurrent";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import {
  loadStoredLessons,
  loadStoredLessonById,
  loadStoredLessonsPage,
  consequenceOverview,
  consequenceReport,
} from "@/lib/consequence-memory.server";
import { consequenceForecast } from "@/lib/consequence-memory.server";
import { maybeBackfillWorkspaceConsequence } from "@/lib/consequence-backfill.server";
import { consequenceSummary, forecastConsequence } from "@/lib/neural-consequence";

/** Per-isolate throttle for live-feed heal attempts (repo -> last attempt at). */
const healAttempts = new Map<string, number>();

/** Neural consequence memory for a workspace: what the company actually learned. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/consequence")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity, token, github } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);

          const url = new URL(request.url);
          const repository = url.searchParams.get("repository") ?? "";
          const path = url.searchParams.get("path") ?? "";

          // Single-lesson mode (dedicated lesson page): one exact lookup
          // plus same-repository context. No full-memory payload.
          const lessonId = url.searchParams.get("lessonId") ?? "";
          if (lessonId) {
            const lesson = await loadStoredLessonById(params.workspaceId, lessonId).catch(
              () => null,
            );
            if (!lesson) return json({ error: "Lesson not found.", lesson: null }, { status: 404 });
            const relatedPage = await loadStoredLessonsPage(params.workspaceId, {
              q: lesson.repository,
              limit: 9,
              offset: 0,
            }).catch(() => null);
            const related = (relatedPage?.page ?? []).filter((l) => l.id !== lesson.id).slice(0, 8);
            return json({ lesson, related });
          }

          // Degrade, never explode: a ledger read failure returns an honest
          // empty memory with a note, so the tab explains itself instead of
          // surfacing a raw HTTP error to the user.
          // Report runs concurrently with the overview (its internal
          // overview call hits the same 60s memo, so this costs one read).
          const reportPromise = consequenceReport(params.workspaceId).catch(() => null);
          let overview: Awaited<ReturnType<typeof consequenceOverview>>;
          let degradedNote: string | null = null;
          try {
            overview = await consequenceOverview(params.workspaceId);
          } catch (cause) {
            degradedNote = `Consequence ledger unavailable: ${cause instanceof Error ? cause.message.slice(0, 160) : "unknown error"}`;
            overview = {
              lessons: [],
              summary: consequenceSummary([]),
              generatedAt: new Date().toISOString(),
            };
          }
          // consequenceForecast blends the industry benchmark in when the
          // workspace has no history of its own for this path.
          const forecast =
            repository && path
              ? await consequenceForecast(params.workspaceId, repository, path).catch(() =>
                  forecastConsequence(overview.lessons, repository, path),
                )
              : null;
          // The Report tab needs the evidence quality, the open questions, the
          // verdict history and the industry layer — not just the lesson list.
          const report = await reportPromise;

          // Live-feed heal: memory with no joined outcomes usually means no
          // webhook ever streamed events for these repos (connected before
          // auto-registration existed, or never shared since). Register it
          // now with the caller's own GitHub token — throttled per isolate,
          // admin-gated, best-effort. The App install remains the path for
          // repos the caller cannot administer.
          const needsFeed =
            overview.lessons.length === 0 || overview.lessons.every((l) => l.resolved === 0);
          // Heal + backfill run AFTER this response is sent (below): awaiting
          // them here pushed exactly the first loads that need them (no
          // outcomes yet) past the tab's abort timeout, so the memory tab
          // reliably errored instead of answering. Both steps stay
          // throttled/deduped internally, and a completed backfill persists
          // lessons + clears the overview memo, so the next load reads them.
          const scheduleBackground = (task: Promise<unknown>) => {
            const keepAlive = (request as { waitUntil?: (task: Promise<unknown>) => void })
              .waitUntil;
            if (keepAlive) keepAlive(task);
            else void task;
          };
          let liveFeed: Record<string, string> | null = null;
          const healAndBackfill = async () => {
          if (github && needsFeed) {
            try {
              const { data: repoRows } = await supabaseAdmin
                .from("team_workspace_repositories")
                .select("repository_full_name")
                .eq("workspace_id", params.workspaceId)
                .limit(20);
              const names = [
                ...new Set(
                  ((repoRows ?? []) as Array<{ repository_full_name: string }>).map(
                    (r) => r.repository_full_name,
                  ),
                ),
              ];
              const now = Date.now();
              const due = names.filter((name) => {
                const key = `${params.workspaceId}:${name}`;
                if (now - (healAttempts.get(key) ?? 0) < 3_600_000) return false;
                healAttempts.set(key, now);
                return true;
              });
              if (due.length) {
                const secret = process.env["GITHUB_WEBHOOK_SECRET"]?.trim() ?? "";
                const origin = new URL(request.url).origin;
                const results = await mapConcurrent(due, 3, (name) =>
                  secret
                    ? ensureRepositoryWebhook(token, name, `${origin}/api/webhooks/github`, secret)
                    : Promise.resolve("unavailable" as const),
                );
                liveFeed = Object.fromEntries(due.map((name, i) => [name, results[i]!]));
              }
            } catch {
              // Healing is best-effort; the read itself already succeeded.
            }
          }

          // History backfill: an App (or fresh OAuth) install has repos but
          // no prediction/outcome pairs yet — memory would stay empty until
          // the first post-install PR merges. Replay recent real PRs
          // through the deterministic gate + their real CI outcomes
          // (throttled, deadline-bounded) in the background; the pour
          // refreshes stored lessons and clears the overview memo.
          if (needsFeed) {
            await maybeBackfillWorkspaceConsequence(params.workspaceId, {
              oauthToken: github ? token : null,
              deadlineMs: 25_000,
            }).catch(() => null);
          }
          };
          if (needsFeed) scheduleBackground(healAndBackfill().catch(() => undefined));

          // Scalable paging: when the tab asks for a page (search / kind /
          // limit / offset), serve exactly that page from storage instead
          // of the full lesson list — thousands of lessons stay navigable.
          const pagingRequested =
            url.searchParams.has("q") ||
            url.searchParams.has("kind") ||
            url.searchParams.has("limit") ||
            url.searchParams.has("offset");
          const paged = pagingRequested
            ? await loadStoredLessonsPage(params.workspaceId, {
                q: url.searchParams.get("q") ?? undefined,
                kind: url.searchParams.get("kind") ?? undefined,
                limit: Number(url.searchParams.get("limit") ?? 25),
                offset: Number(url.searchParams.get("offset") ?? 0),
              }).catch(() => null)
            : null;

          return json({
            lessons: paged ? paged.page : overview.lessons,
            ...(paged ? { total: paged.total, hasMore: paged.hasMore } : {}),
            summary: overview.summary,
            scorecard: {
              ...overview.summary,
              verifiedOutcomes: overview.summary.outcomesExplained,
            },
            calibration: overview.summary.calibration,
            forecast,
            ...(degradedNote ? { degraded: true, note: degradedNote } : {}),
            ...(!degradedNote && overview.lessons.length === 0
              ? {
                  note: "No joined outcomes yet. Napier learns from changes it reviews after the live feed connects — reconnect a repository, or install the GitHub App so every PR is gated and streamed.",
                }
              : {}),
            ...(liveFeed ? { liveFeed } : {}),
            ...(report
              ? {
                  attribution: report.attribution,
                  outstanding: report.outstanding,
                  verdicts: report.verdicts,
                  verdictLatency: report.verdictLatency,
                  industry: report.industry,
                  industryAvailable: report.industryAvailable,
                }
              : {}),
            generatedAt: overview.generatedAt,
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

export { loadStoredLessons };

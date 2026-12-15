import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import {
  loadStoredLessons,
  consequenceOverview,
  consequenceReport,
} from "@/lib/consequence-memory.server";
import { consequenceForecast } from "@/lib/consequence-memory.server";
import { consequenceSummary, forecastConsequence } from "@/lib/neural-consequence";

/** Neural consequence memory for a workspace: what the company actually learned. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/consequence")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);

          const url = new URL(request.url);
          const repository = url.searchParams.get("repository") ?? "";
          const path = url.searchParams.get("path") ?? "";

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

          return json({
            lessons: overview.lessons,
            summary: overview.summary,
            scorecard: {
              ...overview.summary,
              verifiedOutcomes: overview.summary.outcomesExplained,
            },
            calibration: overview.summary.calibration,
            forecast,
            ...(degradedNote ? { degraded: true, note: degradedNote } : {}),
            ...(report
              ? {
                  attribution: report.attribution,
                  outstanding: report.outstanding,
                  verdicts: report.verdicts,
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

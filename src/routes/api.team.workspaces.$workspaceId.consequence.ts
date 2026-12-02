import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { loadStoredLessons, consequenceOverview, consequenceReport } from "@/lib/consequence-memory.server";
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

          const overview = await consequenceOverview(params.workspaceId);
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
          const report = await consequenceReport(params.workspaceId).catch(() => null);

          return json({
            lessons: overview.lessons,
            summary: overview.summary,
            scorecard: { ...overview.summary, verifiedOutcomes: overview.summary.outcomesExplained },
            calibration: overview.summary.calibration,
            forecast,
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

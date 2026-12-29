import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  authorizeRepoAccess,
  loadRepoScorecard,
  REPOSITORY_RE,
} from "@/lib/scorecard-ledger.server";

/**
 * GET /api/scorecard/ledger?repo=owner/repo
 * Personal (non-team) single-repo Scorecard data in the Phase2Snapshot
 * shape: paginated ledger events for THIS caller + THIS repo only,
 * joined with normalized SHA/PR keys. Access requires the caller to own
 * an analysis of the repo or belong to a workspace linking it.
 */
export const Route = createFileRoute("/api/scorecard/ledger")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const repository = new URL(request.url).searchParams.get("repo")?.trim() ?? "";
          if (!REPOSITORY_RE.test(repository))
            return json({ error: "Pass repo=owner/name." }, { status: 400 });
          const access = await authorizeRepoAccess(String(user.id), repository);
          if (!access.ok)
            return json({ error: "You don't have access to this repository's scorecard." }, { status: 403 });
          const data = await loadRepoScorecard(String(user.id), repository, access.workspaceIds);
          return json({
            health: [],
            risk: data.risk,
            repositories: [repository],
            generatedAt: new Date().toISOString(),
            learning: {
              predictions: data.rollup.predictions,
              outcomes: data.rollup.outcomes,
              resolved: data.rollup.resolved,
              caught: data.rollup.caught,
              lastOutcomeAt: data.rollup.lastOutcomeAt,
              repository,
            },
            consequence: { lessons: data.lessons, summary: data.summary },
          });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

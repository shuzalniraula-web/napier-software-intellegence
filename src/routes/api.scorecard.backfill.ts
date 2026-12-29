import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  authorizeRepoAccess,
  loadRepoScorecard,
  persistRepoLessons,
  REPOSITORY_RE,
} from "@/lib/scorecard-ledger.server";

/**
 * POST /api/scorecard/backfill { repository }
 * Re-joins this repo's STORED predictions × stored CI outcomes with the
 * normalized keys (lowercase SHA, PR-number fallback for squash merges,
 * unified verdict vocabulary) and refreshes persisted lessons for the
 * caller's workspace when the repo belongs to one. It fabricates nothing:
 * outcomes come only from webhook/ledger events already recorded — repos
 * whose CI history predates the GitHub App/webhook show only what was
 * actually captured since.
 */
export const Route = createFileRoute("/api/scorecard/backfill")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const body = (await request.json().catch(() => null)) as { repository?: unknown } | null;
          const repository = typeof body?.repository === "string" ? body.repository.trim() : "";
          if (!REPOSITORY_RE.test(repository))
            return json({ error: "Pass { repository: 'owner/repo' }." }, { status: 400 });
          const access = await authorizeRepoAccess(String(user.id), repository);
          if (!access.ok)
            return json({ error: "You don't have access to this repository's scorecard." }, { status: 403 });
          const data = await loadRepoScorecard(String(user.id), repository, access.workspaceIds);
          const persisted = await persistRepoLessons(data).catch(() => 0);
          return json({
            repository,
            predictions: data.rollup.predictions,
            outcomes: data.rollup.outcomes,
            resolved: data.rollup.resolved,
            caught: data.rollup.caught,
            breaks: data.rollup.breaks,
            unresolved: data.rollup.unresolved,
            attribution: data.rollup.attribution,
            lessons: data.lessons.length,
            persistedLessons: persisted,
            persistedToWorkspace: data.primaryWorkspaceId,
            note: "Re-joined stored predictions and CI outcomes with normalized SHA/PR keys. No CI results were fabricated — repos connected before webhooks were installed only have outcomes captured since.",
          });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  authorizeRepoAccess,
  evidencePage,
  loadRepoScorecard,
  REPOSITORY_RE,
} from "@/lib/scorecard-ledger.server";

/**
 * GET /api/scorecard/evidence?repo=owner/repo&limit=20&offset=0
 * The causal artifact behind the Scorecard counts: each resolved pair is
 * prediction (verdict, ref/PR, paths, time) → CI outcome (broke/held,
 * summary, time, attribution). Same repo-access check as the ledger.
 */
export const Route = createFileRoute("/api/scorecard/evidence")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const url = new URL(request.url);
          const repository = url.searchParams.get("repo")?.trim() ?? "";
          if (!REPOSITORY_RE.test(repository))
            return json({ error: "Pass repo=owner/name." }, { status: 400 });
          const access = await authorizeRepoAccess(String(user.id), repository);
          if (!access.ok)
            return json({ error: "You don't have access to this repository's scorecard." }, { status: 403 });
          const limit = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get("limit") ?? 20)) || 20));
          const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
          const data = await loadRepoScorecard(String(user.id), repository, access.workspaceIds);
          return json(evidencePage(data, limit, offset));
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

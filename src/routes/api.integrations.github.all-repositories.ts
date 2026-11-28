import { createFileRoute } from "@tanstack/react-router";
import { githubManageUrl } from "@/lib/integrations/github-flow.server";
import {
  githubAccessibleRepositories,
  githubAppMode,
  githubError,
  json,
  requireGithubToken,
} from "@/lib/integrations/github";

export const Route = createFileRoute("/api/integrations/github/all-repositories")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const appMode = githubAppMode(request);
          const repositories = await githubAccessibleRepositories(token, appMode);
          // perRepository: access is granted per repository through the GitHub App.
          // PAT connections use the token's own repository access instead.
          return json({
            repositories,
            count: repositories.length,
            perRepository: appMode,
            manageUrl: appMode ? githubManageUrl(request) : null,
          });
        } catch (error) {
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});

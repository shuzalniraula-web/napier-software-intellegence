import { createFileRoute } from "@tanstack/react-router";
import { githubManageUrl } from "@/lib/integrations/github-flow.server";
import {
  githubAccessibleRepositories,
  githubError,
  githubIsApp,
  json,
  requireGithubToken,
} from "@/lib/integrations/github";

export const Route = createFileRoute("/api/integrations/github/all-repositories")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const repositories = await githubAccessibleRepositories(token);
          // perRepository: access is granted per repository through the GitHub App.
          // manageUrl (needs the app slug) links to GitHub's repository picker.
          return json({
            repositories,
            count: repositories.length,
            perRepository: githubIsApp(),
            manageUrl: githubIsApp() ? githubManageUrl(request) : null,
          });
        } catch (error) {
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});

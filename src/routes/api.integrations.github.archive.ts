import { createFileRoute } from "@tanstack/react-router";
import {
  GITHUB_USER_AGENT,
  githubError,
  requireGithubToken,
} from "@/lib/integrations/github";
import { withGithubRateLimitRetry } from "@/lib/integrations/github-rate-limit";

const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;
const SAFE_REF = /^[A-Za-z0-9_./-]+$/;

/**
 * Streams the GitHub repository archive straight to the browser. The Worker does
 * not buffer, unzip or parse the bytes — it only authenticates and pipes the body.
 */
export const Route = createFileRoute("/api/integrations/github/archive")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const body = (await request.json()) as {
            owner?: string;
            repo?: string;
            ref?: string;
          };
          const owner = body.owner ?? "";
          const repo = body.repo ?? "";
          const ref = body.ref ?? "main";
          if (!SAFE_NAME.test(owner) || !SAFE_NAME.test(repo) || !SAFE_REF.test(ref))
            throw new Error("A valid repository and ref are required.");

          const response = await withGithubRateLimitRetry(() =>
            fetch(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${encodeURIComponent(ref)}`,
              {
                headers: {
                  Accept: "application/vnd.github+json",
                  Authorization: `Bearer ${token}`,
                  "X-GitHub-Api-Version": "2022-11-28",
                  "User-Agent": GITHUB_USER_AGENT,
                },
                redirect: "follow",
              },
            ),
          );
          if (!response.ok || !response.body)
            throw new Error(`GitHub archive download failed with status ${response.status}.`);
          return new Response(response.body, {
            status: 200,
            headers: {
              "content-type": "application/gzip",
              "content-disposition": `attachment; filename="${repo}.tar.gz"`,
              "cache-control": "no-store",
            },
          });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

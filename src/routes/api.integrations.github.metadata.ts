import { createFileRoute } from "@tanstack/react-router";
import {
  fetchGithubMetadata,
  githubError,
  json,
  requireGithubToken,
} from "@/lib/integrations/github";

/** Repository metadata + history only. No archive, no file parsing, no AST work. */
export const Route = createFileRoute("/api/integrations/github/metadata")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const body = (await request.json()) as { owner?: string; repo?: string };
          if (!body.owner || !body.repo)
            return json({ error: "Repository owner and name are required." }, { status: 400 });
          return json(await fetchGithubMetadata(token, body.owner, body.repo));
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

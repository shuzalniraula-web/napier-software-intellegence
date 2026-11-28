import { createFileRoute } from "@tanstack/react-router";
import { handleGithubCallback } from "@/lib/integrations/github-flow.server";

export const Route = createFileRoute("/api/integrations/github/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => handleGithubCallback(request),
    },
  },
});

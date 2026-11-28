import { createFileRoute } from "@tanstack/react-router";
import { startGithubConnection } from "@/lib/integrations/github-flow.server";

export const Route = createFileRoute("/api/integrations/github/start")({
  server: {
    handlers: {
      GET: async ({ request }) => startGithubConnection(request),
    },
  },
});

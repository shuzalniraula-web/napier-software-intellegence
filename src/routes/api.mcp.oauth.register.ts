import { createFileRoute } from "@tanstack/react-router";
import { handleClientRegistration, handleOAuthOptions } from "@/lib/mcp-oauth.server";

// RFC 7591 dynamic client registration for MCP connectors (Claude, ChatGPT, ...).
export const Route = createFileRoute("/api/mcp/oauth/register")({
  server: {
    handlers: {
      POST: ({ request }) => handleClientRegistration(request),
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

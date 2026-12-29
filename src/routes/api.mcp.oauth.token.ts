import { createFileRoute } from "@tanstack/react-router";
import { handleTokenRequest, handleOAuthOptions } from "@/lib/mcp-oauth.server";

// OAuth token endpoint: authorization_code (PKCE S256) and refresh_token grants.
export const Route = createFileRoute("/api/mcp/oauth/token")({
  server: {
    handlers: {
      POST: ({ request }) => handleTokenRequest(request),
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

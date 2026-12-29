import { createFileRoute } from "@tanstack/react-router";
import { handleAuthorizeGet, handleAuthorizePost, handleOAuthOptions } from "@/lib/mcp-oauth.server";

// OAuth authorization endpoint: GitHub sign-in (when needed), then a consent
// page, then a redirect back to the client's registered callback with a code.
export const Route = createFileRoute("/api/mcp/oauth/authorize")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuthorizeGet(request),
      POST: ({ request }) => handleAuthorizePost(request),
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

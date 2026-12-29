import { createFileRoute } from "@tanstack/react-router";
import { handleProtectedResource, handleOAuthOptions } from "@/lib/mcp-oauth.server";

// RFC 9728 protected-resource metadata, also served at
// /.well-known/oauth-protected-resource (see the well-known catch-all route).
export const Route = createFileRoute("/api/mcp/oauth/protected-resource")({
  server: {
    handlers: {
      GET: ({ request }) => handleProtectedResource(request),
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

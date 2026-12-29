import { createFileRoute } from "@tanstack/react-router";
import { handleClientRegistration, handleOAuthOptions } from "@/lib/mcp-oauth.server";

// Some OAuth clients probe {issuer}/register for dynamic client registration
// (RFC 7591). The canonical endpoint is /api/mcp/oauth/register; this alias
// accepts the same registrations.
export const Route = createFileRoute("/register")({
  server: {
    handlers: {
      POST: ({ request }) => handleClientRegistration(request),
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

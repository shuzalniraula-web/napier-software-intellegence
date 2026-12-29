import { createFileRoute } from "@tanstack/react-router";
import {
  handleAuthorizationServerMetadata,
  handleOAuthOptions,
  handleProtectedResource,
  mcpCorsHeaders,
} from "@/lib/mcp-oauth.server";

// OAuth discovery for MCP clients. Claude, ChatGPT and OAuth-capable coding
// tools probe these paths after a 401; answering with real metadata (instead
// of the site's HTML 404) is what lets them connect with sign-in. Static
// `nyk_…` bearer tokens still work for clients that send headers.
const dispatch = ({ request }: { request: Request }) => {
  const splat = new URL(request.url).pathname.replace(/^\/\.well-known\//, "");
  if (splat === "oauth-protected-resource" || splat.startsWith("oauth-protected-resource/"))
    return handleProtectedResource(request);
  if (splat === "oauth-authorization-server" || splat === "openid-configuration")
    return handleAuthorizationServerMetadata(request);
  return Response.json(
    {
      error: "not_found",
      error_description:
        "OAuth metadata lives at /.well-known/oauth-protected-resource and /.well-known/oauth-authorization-server.",
    },
    { status: 404, headers: mcpCorsHeaders },
  );
};

export const Route = createFileRoute("/.well-known/$")({
  server: {
    handlers: {
      GET: dispatch,
      POST: dispatch,
      OPTIONS: () => handleOAuthOptions(),
    },
  },
});

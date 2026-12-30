import { createFileRoute } from "@tanstack/react-router";
import { listMcpToolDefinitions } from "@/lib/mcp.server";
import { mcpCorsHeaders, MCP_SCOPE } from "@/lib/mcp-oauth.server";

/**
 * GET /api/mcp/tools.json — the MCP tool contracts as plain JSON function
 * definitions for non-MCP agents (OpenAI/Codex/custom function calling).
 * Generated from the same definitions the MCP server serves, so the two
 * surfaces cannot drift. Calling the tools still goes through POST /api/mcp
 * (streamable HTTP) with a bearer credential; this document is read-only.
 */
export const Route = createFileRoute("/api/mcp/tools.json")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const origin = new URL(request.url).origin;
        return Response.json(
          {
            name: "napier",
            title: "Napier software graph + monitoring",
            version: "0.2.0",
            transport: "streamable-http",
            endpoint: `${origin}/api/mcp`,
            auth: {
              schemes: ["oauth2://well-known", "bearer-static-token"],
              oauthResourceMetadata: `${origin}/.well-known/oauth-protected-resource`,
              oauthAuthorizationServer: `${origin}/.well-known/oauth-authorization-server`,
              scope: MCP_SCOPE,
              staticTokenHeader: "Authorization: Bearer napier_… (create one at /mcp)",
            },
            tools: listMcpToolDefinitions(),
          },
          {
            status: 200,
            headers: { ...mcpCorsHeaders, "cache-control": "public, max-age=300" },
          },
        );
      },
    },
  },
});

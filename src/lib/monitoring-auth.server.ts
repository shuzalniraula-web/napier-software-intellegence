import { githubToken } from "@/lib/integrations/github";
import { authenticateMcpUser } from "@/lib/mcp.server";

/**
 * Monitoring routes accept either the browser's GitHub session cookie (the
 * dashboard) or the same scoped credentials as the MCP endpoint (nyk_ token
 * or OAuth access token — the CLI and headless agents). Presence of the
 * cookie matches the routes' previous behavior; the MCP token path is
 * fully verified (hash lookup or OAuth signature + expiry).
 */
export async function requireMonitoringAccess(request: Request): Promise<boolean> {
  if (githubToken(request)) return true;
  return (await authenticateMcpUser(request)) !== null;
}

export const monitoringUnauthorized = () =>
  Response.json(
    {
      success: false,
      error:
        "Connect GitHub in Napier, or send Authorization: Bearer <napier_token> (create one at /mcp).",
    },
    { status: 200, headers: { "cache-control": "no-store" } },
  );

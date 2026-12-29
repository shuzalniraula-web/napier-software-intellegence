import { createFileRoute } from "@tanstack/react-router";
import { githubToken, githubUser } from "@/lib/integrations/github";
import { encodeSigned } from "@/lib/mcp-oauth.server";

/**
 * POST /api/buildspace/pty-token — issues a 5-minute signed token proving
 * this browser session belongs to a signed-in GitHub user, for the Build
 * Space PTY bridge. This is NAPIER authentication only: it carries no
 * Anthropic/OpenAI credential, and the bridge never sees one — users sign
 * in to Claude/Codex directly inside their container terminal.
 *
 * The bridge verifies the same HMAC with PTY_SHARED_SECRET, which ops set
 * to the same value as this Worker's PTY_JWT_SECRET.
 */
function signingSecret(): string | null {
  return (
    process.env["PTY_JWT_SECRET"]?.trim() ||
    process.env["NYKST_MCP_OAUTH_SECRET"]?.trim() ||
    process.env["CLIENT_SECRET"]?.trim() ||
    process.env["GITHUB_CLIENT_SECRET"]?.trim() ||
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim() ||
    null
  );
}

export const Route = createFileRoute("/api/buildspace/pty-token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = githubToken(request);
        if (!token)
          return Response.json(
            { configured: false, error: "Connect GitHub first, then open Build Space again." },
            { status: 401, headers: { "cache-control": "no-store" } },
          );
        const wsUrl = process.env["PTY_PUBLIC_URL"]?.trim() || null;
        if (!wsUrl)
          return Response.json(
            {
              configured: false,
              error:
                "The Build Space container is not configured on this deployment yet (PTY_PUBLIC_URL is unset). See sandbox/README.md.",
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        let user: { id: number; login: string };
        try {
          user = await githubUser(token);
        } catch {
          return Response.json(
            { configured: false, error: "Your GitHub session expired. Reconnect GitHub and retry." },
            { status: 401, headers: { "cache-control": "no-store" } },
          );
        }
        const secret = signingSecret();
        if (!secret)
          return Response.json(
            { configured: false, error: "PTY signing secret is not configured." },
            { status: 500, headers: { "cache-control": "no-store" } },
          );
        const now = Math.floor(Date.now() / 1000);
        const ptyToken = encodeSigned(
          { t: "pty", sub: String(user.id), login: user.login, exp: now + 300 },
          secret,
        );
        return Response.json(
          { configured: true, wsUrl, token: ptyToken, expiresAt: new Date((now + 300) * 1000).toISOString() },
          { status: 200, headers: { "cache-control": "no-store" } },
        );
      },
    },
  },
});

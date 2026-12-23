import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, json, requireGithubToken } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { currentUserId } from "@/lib/agent-connections.server";
import { CLAUDE_TICKET_TTL_SECONDS, mintClaudeTicket } from "@/lib/claude-ticket";
import { isSandboxNetworkError, sandboxUnreachable } from "@/lib/sandbox";

/**
 * Native Claude Code workspace sessions (control plane entry).
 *
 *   POST /api/claude/session  { cloneUrl? } -> { sessionId, authenticated, authUrl?, wsUrl }
 *   GET  /api/claude/session?sessionId=     -> sandbox session status
 *
 * The signed-in GitHub user is the isolation key: their id becomes the
 * per-user workspace identity on the sandbox host (`gh-<id>`), so one user's persistent
 * ~/.claude login can never bleed into another's. The browser receives a
 * short-lived HMAC ticket for the WebSocket — never the sandbox secret.
 */

function sandboxConfig() {
  const url = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
  const key = process.env["NAPIER_SANDBOX_KEY"] ?? "";
  return url && key ? { url, key } : null;
}

function notConfigured() {
  return json(
    {
      error:
        "Native Claude workspace is not configured on this deployment (missing NAPIER_SANDBOX_URL/NAPIER_SANDBOX_KEY).",
      configured: false,
    },
    { status: 503 },
  );
}

const CLONE_RE = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/;

async function readUpstream(response: Response): Promise<{ payload: unknown; status: number }> {
  const text = await response.text();
  try {
    return { payload: JSON.parse(text) as unknown, status: response.status };
  } catch {
    const snippet = text.trim().replace(/\s+/g, " ").slice(0, 300);
    return {
      payload: {
        error: `Claude bridge returned a non-JSON response (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`,
        upstreamStatus: response.status,
        bodyTail: text.slice(-2000),
      },
      status: response.status,
    };
  }
}

export const Route = createFileRoute("/api/claude/session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return notConfigured();
          const userId = await currentUserId(request);
          if (!userId)
            return json(
              { error: "Your GitHub session has expired. Reconnect GitHub, then retry." },
              { status: 401 },
            );
          const body = (await request.json().catch(() => null)) as {
            cloneUrl?: unknown;
          } | null;
          const cloneUrl =
            typeof body?.cloneUrl === "string" &&
            CLONE_RE.test(body.cloneUrl) &&
            !body.cloneUrl.includes("@")
              ? body.cloneUrl
              : undefined;
          if (typeof body?.cloneUrl === "string" && body.cloneUrl && !cloneUrl)
            return json(
              { error: "cloneUrl must be a plain https://github.com/owner/repo URL." },
              { status: 400 },
            );

          // Private-repo clones: mint a workspace-scoped token server-side
          // (OAuth cookie or App installation) — the browser never holds it.
          const cloneToken = cloneUrl
            ? await cloneTokenForRepository(
                cloneUrl.replace("https://github.com/", ""),
                githubToken(request),
              )
            : null;
          const upstream = await fetch(`${sandbox.url}/claude/session`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-napier-sandbox-key": sandbox.key,
            },
            body: JSON.stringify({
              userKey: `gh-${userId}`,
              ...(cloneUrl ? { cloneUrl } : {}),
              ...(cloneToken ? { cloneToken } : {}),
            }),
            signal: AbortSignal.timeout(120_000),
          });
          const { payload, status } = await readUpstream(upstream);
          if (!upstream.ok) return json(payload, { status });
          const data = payload as {
            sessionId?: unknown;
            authenticated?: unknown;
            authUrl?: unknown;
          };
          const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
          if (!sessionId)
            return json({ error: "Claude bridge did not return a session id." }, { status: 502 });
          const exp = Math.floor(Date.now() / 1000) + CLAUDE_TICKET_TTL_SECONDS;
          const ticket = mintClaudeTicket(sandbox.key, sessionId, exp);
          const wsBase = sandbox.url.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
          return json({
            sessionId,
            authenticated: Boolean(data.authenticated),
            authUrl: typeof data.authUrl === "string" ? data.authUrl : null,
            wsUrl: `${wsBase}/claude/ws/${encodeURIComponent(sessionId)}?exp=${exp}&ticket=${ticket}`,
          });
        } catch (error) {
          // Preserve the 401 thrown by requireGithubToken instead of
          // degrading it to a generic 400 the UI can't explain.
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url);
          return githubError(error);
        }
      },
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return notConfigured();
          const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
          if (!sessionId || sessionId.length > 200)
            return json({ error: "Pass ?sessionId= from the start response." }, { status: 400 });
          const upstream = await fetch(
            `${sandbox.url}/claude/session/${encodeURIComponent(sessionId)}/status`,
            { headers: { "x-napier-sandbox-key": sandbox.key } },
          );
          const { payload, status } = await readUpstream(upstream);
          return json(payload, { status });
        } catch (error) {
          // Preserve the 401 thrown by requireGithubToken instead of
          // degrading it to a generic 400 the UI can't explain.
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url);
          return githubError(error);
        }
      },
    },
  },
});

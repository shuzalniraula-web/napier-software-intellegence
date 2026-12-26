import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, json, requireGithubToken } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { currentUserId } from "@/lib/agent-connections.server";
import { CLAUDE_TICKET_TTL_SECONDS, mintClaudeTicket } from "@/lib/claude-ticket";
import {
  isSandboxNetworkError,
  sandboxConfig,
  sandboxFetchJson,
  sandboxNotConfiguredPayload,
  sandboxUnreachable,
} from "@/lib/sandbox";

const CLONE_RE = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/;

export const Route = createFileRoute("/api/claude/session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("claude.session"), { status: 503 });
          const userId = await currentUserId(request);
          if (!userId)
            return json({ ok: false, error: "Your GitHub session has expired. Reconnect GitHub, then retry." }, { status: 401 });
          const body = (await request.json().catch(() => null)) as { cloneUrl?: unknown; force?: unknown } | null;
          const cloneUrl =
            typeof body?.cloneUrl === "string" && CLONE_RE.test(body.cloneUrl) && !body.cloneUrl.includes("@")
              ? body.cloneUrl
              : undefined;
          if (typeof body?.cloneUrl === "string" && body.cloneUrl && !cloneUrl)
            return json({ ok: false, error: "cloneUrl must be a plain https://github.com/owner/repo URL." }, { status: 400 });
          const force = body?.force === true;

          const cloneToken = cloneUrl
            ? await cloneTokenForRepository(cloneUrl.replace("https://github.com/", ""), githubToken(request))
            : null;
          const upstream = await sandboxFetchJson(
            `${sandbox.url}/claude/session`,
            {
              method: "POST",
              headers: { "content-type": "application/json", "x-napier-sandbox-key": sandbox.key },
              body: JSON.stringify({
                userKey: `gh-${userId}`,
                ...(cloneUrl ? { cloneUrl } : {}),
                ...(cloneToken ? { cloneToken } : {}),
                ...(force ? { force: true } : {}),
              }),
              timeoutMs: 120_000,
            },
            "claude.session.create",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          const data = upstream.data as { sessionId?: unknown; authenticated?: unknown; authUrl?: unknown };
          const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
          if (!sessionId)
            return json({ ok: false, error: "Claude bridge did not return a session id.", stage: "upstream_error" }, { status: 502 });
          const exp = Math.floor(Date.now() / 1000) + CLAUDE_TICKET_TTL_SECONDS;
          const ticket = mintClaudeTicket(sandbox.key, sessionId, exp);
          const wsBase = sandbox.url.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
          return json({
            ok: true,
            sessionId,
            authenticated: Boolean(data.authenticated),
            authUrl: typeof data.authUrl === "string" ? data.authUrl : null,
            wsUrl: `${wsBase}/claude/ws/${encodeURIComponent(sessionId)}?exp=${exp}&ticket=${ticket}`,
          });
        } catch (error) {
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url, "claude.session.create");
          return githubError(error);
        }
      },
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("claude.session"), { status: 503 });
          const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
          if (!sessionId || sessionId.length > 200)
            return json({ ok: false, error: "Pass ?sessionId= from the start response." }, { status: 400 });
          const upstream = await sandboxFetchJson(
            `${sandbox.url}/claude/session/${encodeURIComponent(sessionId)}/status`,
            { headers: { "x-napier-sandbox-key": sandbox.key }, timeoutMs: 30_000 },
            "claude.session.status",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url, "claude.session.status");
          return githubError(error);
        }
      },
    },
  },
});

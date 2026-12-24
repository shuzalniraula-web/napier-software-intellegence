import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { currentUserId } from "@/lib/agent-connections.server";
import { sandboxConfig, sandboxFetchJson, sandboxNotConfiguredPayload } from "@/lib/sandbox";

export const Route = createFileRoute("/api/claude/rollback")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("claude.rollback"), { status: 503 });
          const userId = await currentUserId(request);
          if (!userId)
            return json({ ok: false, error: "Your GitHub session has expired. Reconnect GitHub, then retry." }, { status: 401 });
          const body = (await request.json().catch(() => null)) as { sessionId?: unknown; sha?: unknown } | null;
          const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
          if (!/^claude-[A-Za-z0-9._-]+$/.test(sessionId))
            return json({ ok: false, error: "Pass a valid sessionId." }, { status: 400 });
          if (sessionId !== `claude-gh-${userId}`)
            return json({ ok: false, error: "That session belongs to a different user." }, { status: 403 });

          const upstream = await sandboxFetchJson(
            `${sandbox.url}/claude/session/${encodeURIComponent(sessionId)}/rollback`,
            {
              method: "POST",
              headers: { "content-type": "application/json", "x-napier-sandbox-key": sandbox.key },
              body: JSON.stringify({
                ...(typeof body?.sha === "string" && body.sha ? { sha: body.sha } : {}),
              }),
              timeoutMs: 60_000,
            },
            "claude.rollback",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});

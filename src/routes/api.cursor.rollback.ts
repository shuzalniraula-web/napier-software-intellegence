import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { currentUserId } from "@/lib/agent-connections.server";

/**
 * Rollback for native Cursor workspaces: POST /api/cursor/rollback
 * { sessionId, sha? } -> sandbox git reset to the latest Napier checkpoint
 * (created by the beforeSubmitPrompt hook before every prompt).
 */

function sandboxConfig() {
  const url = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
  const key = process.env["NAPIER_SANDBOX_KEY"] ?? "";
  return url && key ? { url, key } : null;
}

async function readUpstream(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "(none)";
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    const snippet = text.trim().replace(/\s+/g, " ").slice(0, 300);
    return {
      error: `Cursor bridge returned HTTP ${response.status} without a JSON body.${snippet ? ` Upstream said: ${snippet}` : ""}`,
      upstreamStatus: response.status,
      contentType,
      bodyTail: text.slice(-2000),
    };
  }
}

export const Route = createFileRoute("/api/cursor/rollback")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox)
            return json(
              {
                error: "Native Cursor workspace is not configured on this deployment.",
                configured: false,
              },
              { status: 503 },
            );
          const userId = await currentUserId(request);
          if (!userId)
            return json(
              { error: "Your GitHub session has expired. Reconnect GitHub, then retry." },
              { status: 401 },
            );
          const body = (await request.json().catch(() => null)) as {
            sessionId?: unknown;
            sha?: unknown;
          } | null;
          const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
          if (!/^cursor-[A-Za-z0-9._-]+$/.test(sessionId))
            return json({ error: "Pass a valid sessionId." }, { status: 400 });
          // Sessions are per-user on the sandbox host; only the owner's id may roll back.
          if (sessionId !== `cursor-gh-${userId}`)
            return json({ error: "That session belongs to a different user." }, { status: 403 });

          const upstream = await fetch(
            `${sandbox.url}/cursor/session/${encodeURIComponent(sessionId)}/rollback`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-napier-sandbox-key": sandbox.key,
              },
              body: JSON.stringify({
                ...(typeof body?.sha === "string" && body.sha ? { sha: body.sha } : {}),
              }),
              signal: AbortSignal.timeout(60_000),
            },
          );
          const payload: unknown = await readUpstream(upstream);
          return json(payload, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});

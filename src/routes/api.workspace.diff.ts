import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { currentUserId } from "@/lib/agent-connections.server";
import {
  isSandboxNetworkError,
  sandboxConfig,
  sandboxFetchJson,
  sandboxNotConfiguredPayload,
  sandboxUnreachable,
} from "@/lib/sandbox";

/**
 * GET /api/workspace/diff?agent=claude|cursor|codex&sessionId=<id>
 *
 * Returns the changed files (HEAD vs worktree contents) from the
 * caller's own native workspace in the sandbox, so the UI can run
 * Napier's precommit guard and record a proposal without leaving the
 * workspace. Session ids embed the owner's GitHub user id
 * (`<agent>-gh-<userId>`); anything else is refused before proxying.
 */
const AGENTS = new Set(["claude", "cursor", "codex"]);

export const Route = createFileRoute("/api/workspace/diff")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("workspace.diff"), { status: 503 });
          const userId = await currentUserId(request);
          if (!userId)
            return json({ ok: false, error: "Your GitHub session has expired. Reconnect GitHub, then retry." }, { status: 401 });

          const url = new URL(request.url);
          const agent = url.searchParams.get("agent") ?? "";
          const sessionId = url.searchParams.get("sessionId") ?? "";
          if (!AGENTS.has(agent) || !sessionId.startsWith(`${agent}-gh-${userId}`)) {
            return json(
              { ok: false, error: "agent and a sessionId belonging to you are required." },
              { status: 400 },
            );
          }

          const upstream = await sandboxFetchJson(
            `${sandbox.url}/${agent}/session/${encodeURIComponent(sessionId)}/diff`,
            { headers: { "x-napier-sandbox-key": sandbox.key }, timeoutMs: 30_000 },
            "workspace.diff",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url, "workspace.diff");
          return githubError(error);
        }
      },
    },
  },
});

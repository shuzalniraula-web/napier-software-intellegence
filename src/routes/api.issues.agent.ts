import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Proxy to the native Rust agent runner (napier-worker/server on Fly.io).
 *
 * Claude Code / Codex / OpenCode CLIs run on the Fly sandbox server against
 * disposable clones — never in the browser, never in this worker. This
 * route requires the connected GitHub session and forwards with
 * NAPIER_SANDBOX_KEY from the main worker's environment; the browser never
 * holds the key. Unconfigured sandbox = explicit 503 naming the missing
 * secrets, never a faked run.
 *
 *   POST /api/issues/agent        start a run  -> 202 { runId, status }
 *   GET  /api/issues/agent?runId= poll status  -> { status, result?, error? }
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
        "Native agent sandbox is not configured on this deployment. Deploy napier-issues-native on Fly.io and set NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY (wrangler secrets) — see napier-worker/README.md.",
      configured: false,
    },
    { status: 503 },
  );
}

const AGENTS = new Set(["claude", "codex", "opencode"]);

export const Route = createFileRoute("/api/issues/agent")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return notConfigured();

          const body = (await request.json().catch(() => null)) as {
            cloneUrl?: unknown;
            agent?: unknown;
            prompt?: unknown;
          } | null;
          const cloneUrl = typeof body?.cloneUrl === "string" ? body.cloneUrl : "";
          const agent = typeof body?.agent === "string" ? body.agent : "";
          const prompt = typeof body?.prompt === "string" ? body.prompt : "";
          if (
            !/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/.test(cloneUrl) ||
            cloneUrl.includes("@")
          ) {
            return json(
              { error: "cloneUrl must be a plain https://github.com/owner/repo URL." },
              { status: 400 },
            );
          }
          if (!AGENTS.has(agent)) {
            return json(
              { error: "agent must be one of: claude, codex, opencode." },
              { status: 400 },
            );
          }
          if (!prompt.trim() || prompt.length > 4000) {
            return json(
              { error: "prompt must be non-empty and at most 4000 characters." },
              { status: 400 },
            );
          }

          const upstream = await fetch(`${sandbox.url}/agent/run`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-napier-sandbox-key": sandbox.key,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(30_000),
          });
          const payload: unknown = await upstream.json().catch(() => ({
            error: `Sandbox returned HTTP ${upstream.status} without a JSON body.`,
          }));
          return json(payload, { status: upstream.status });
        } catch (error) {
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
          const runId = new URL(request.url).searchParams.get("runId") ?? "";
          if (!runId || runId.length > 128) {
            return json({ error: "Pass ?runId= from the start response." }, { status: 400 });
          }
          const upstream = await fetch(`${sandbox.url}/agent/status/${encodeURIComponent(runId)}`, {
            headers: { "x-napier-sandbox-key": sandbox.key },
            signal: AbortSignal.timeout(30_000),
          });
          const payload: unknown = await upstream.json().catch(() => ({
            error: `Sandbox returned HTTP ${upstream.status} without a JSON body.`,
          }));
          return json(payload, { status: upstream.status });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

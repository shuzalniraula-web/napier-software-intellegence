import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, json, requireGithubToken } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import {
  AgentConnectionError,
  credentialFromByokForAgent,
  credentialFromByokKey,
  currentUserId,
  isConnectableAgent,
  loadAgentCredential,
  resolveFreeModelCredential,
} from "@/lib/agent-connections.server";
import { loadUserKey } from "@/lib/byok.server";
import { isSandboxNetworkError, sandboxUnreachable } from "@/lib/sandbox";

/**
 * Proxy to the native Rust agent runner (napier-worker/server on a sandbox host).
 *
 * Claude Code / Codex / OpenCode CLIs run on the sandbox server against
 * disposable clones — never in the browser, never in this worker. This
 * route requires the connected GitHub session and forwards with
 * NAPIER_SANDBOX_KEY from the main worker's environment; the browser never
 * holds the key. Unconfigured sandbox = explicit 503 naming the missing
 * secrets, never a faked run.
 *
 *   POST /api/issues/agent        start a run  -> 202 { runId, status }
 *   GET  /api/issues/agent?runId= poll status  -> { status, result?, error? }
 *
 * If the signed-in user connected their own Claude/Codex/Cursor credential
 * (see /api/issues/agent-connection), it is decrypted here and forwarded to
 * sandbox ONLY for this run (`userCredential`). The browser never sends a
 * credential, and the forwarded body is rebuilt from validated fields —
 * a client-supplied `userCredential` is discarded, never trusted.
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
        "Native agent sandbox is not configured on this deployment. Run napier-worker/server on a sandbox host (e.g. a Cloudflare Container) and set NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY (wrangler secrets) — see napier-worker/README.md.",
      configured: false,
    },
    { status: 503 },
  );
}

/**
 * Upstream body as JSON when it is JSON; otherwise an honest error that
 * carries the actual response snippet (Cloudflare edge errors like 530
 * "error code: 530" arrive as text/plain — naming the status alone left
 * users with no way to tell a dead tunnel from an agent failure).
 */
async function readUpstream(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "(none)";
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    const snippet = text.trim().replace(/\s+/g, " ").slice(0, 300);
    return {
      error: `Sandbox returned HTTP ${response.status} without a JSON body.${snippet ? ` Upstream said: ${snippet}` : ""}`,
      upstreamStatus: response.status,
      contentType,
      bodyTail: text.slice(-2000),
    };
  }
}

const AGENTS = new Set(["claude", "codex", "cursor", "gemini", "qwen", "opencode"]);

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
              { error: "agent must be one of: claude, codex, cursor, gemini, qwen, opencode." },
              { status: 400 },
            );
          }
          if (!prompt.trim() || prompt.length > 4000) {
            return json(
              { error: "prompt must be non-empty and at most 4000 characters." },
              { status: 400 },
            );
          }

          // Rebuild the forwarded body from validated fields only. Anything
          // else the client sent (including a forged userCredential) is dropped.
          const fields = (body ?? {}) as Record<string, unknown>;
          const rawContext = (fields["context"] ?? {}) as Record<string, unknown>;
          const str = (value: unknown) => (typeof value === "string" ? value : "");
          const forwarded: Record<string, unknown> = {
            repository: str(fields["repository"]),
            cloneUrl,
            agent,
            prompt,
            context: {
              title: str(rawContext["title"]),
              evidence: str(rawContext["evidence"]),
              files: Array.isArray(rawContext["files"])
                ? rawContext["files"].filter((f): f is string => typeof f === "string")
                : [],
              blastSummary: str(rawContext["blastSummary"]),
            },
          };
          if (typeof fields["issueId"] === "string" && fields["issueId"])
            forwarded["issueId"] = fields["issueId"];
          if (Array.isArray(fields["gateCommands"]))
            forwarded["gateCommands"] = fields["gateCommands"];
          if (Array.isArray(fields["setupCommands"]))
            forwarded["setupCommands"] = fields["setupCommands"];
          if (fields["classifyAfter"] && typeof fields["classifyAfter"] === "object")
            forwarded["classifyAfter"] = fields["classifyAfter"];

          // The user's own connected credential, when they have one for this
          // agent. Loaded server-side; the browser never holds it here.
          if (isConnectableAgent(agent)) {
            const userId = await currentUserId(request);
            if (!userId) {
              return json(
                { error: "Your GitHub session has expired. Reconnect GitHub, then retry." },
                { status: 401 },
              );
            }
            try {
              const stored = await loadAgentCredential(userId, agent);
              if (stored) {
                forwarded["userCredential"] = {
                  kind: stored.credentialKind,
                  value: stored.credential,
                };
              } else if (agent === "opencode" && typeof fields["freeModel"] === "string") {
                // OpenCode Free selected in the UI but not yet connected:
                // synthesize the keyless credential server-side (catalog-
                // validated model only — no secret is involved, and a
                // stored paid credential above always wins when present).
                forwarded["userCredential"] = {
                  kind: "api_key",
                  value: resolveFreeModelCredential(fields["freeModel"]),
                };
              } else if (agent === "opencode" && typeof fields["opencodeProvider"] === "string") {
                // No Buildspace connect step by design: reuse the key the
                // user already saved in API Settings for this provider.
                const byok = await loadUserKey(userId);
                const fromByok = byok ? credentialFromByokKey(byok.provider, byok.apiKey) : null;
                const wanted = fields["opencodeProvider"];
                if (fromByok && fromByok.value.includes(`"provider":"${wanted}"`)) {
                  forwarded["userCredential"] = fromByok;
                }
              } else if (agent !== "opencode") {
                // Claude/Codex/Gemini/Qwen: same one-place-to-connect rule —
                // the matching BYOK key from API Settings runs the agent.
                const byok = await loadUserKey(userId);
                const fromByok = byok
                  ? credentialFromByokForAgent(agent, byok.provider, byok.apiKey)
                  : null;
                if (fromByok) forwarded["userCredential"] = fromByok;
              }
            } catch (error) {
              if (error instanceof AgentConnectionError)
                return json({ error: error.message }, { status: error.status });
              throw error;
            }
          }

          // Private-repo clones: mint a workspace-scoped clone token
          // server-side (like userCredential above, never browser-held).
          const cloneToken = await cloneTokenForRepository(
            cloneUrl.replace("https://github.com/", ""),
            githubToken(request),
          );
          if (cloneToken) forwarded["cloneToken"] = cloneToken;

          const upstream = await fetch(`${sandbox.url}/agent/run`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-napier-sandbox-key": sandbox.key,
            },
            body: JSON.stringify(forwarded),
            signal: AbortSignal.timeout(30_000),
          });
          const payload: unknown = await readUpstream(upstream);
          return json(payload, { status: upstream.status });
        } catch (error) {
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
          const runId = new URL(request.url).searchParams.get("runId") ?? "";
          if (!runId || runId.length > 128) {
            return json({ error: "Pass ?runId= from the start response." }, { status: 400 });
          }
          const upstream = await fetch(`${sandbox.url}/agent/status/${encodeURIComponent(runId)}`, {
            headers: { "x-napier-sandbox-key": sandbox.key },
            signal: AbortSignal.timeout(30_000),
          });
          const payload: unknown = await readUpstream(upstream);
          return json(payload, { status: upstream.status });
        } catch (error) {
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url);
          return githubError(error);
        }
      },
    },
  },
});

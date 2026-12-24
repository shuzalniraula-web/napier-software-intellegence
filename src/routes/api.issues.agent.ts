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
import {
  isSandboxNetworkError,
  sandboxConfig,
  sandboxFetchJson,
  sandboxNotConfiguredPayload,
  sandboxUnreachable,
} from "@/lib/sandbox";

/**
 * Proxy to the native agent runner (napier-worker/server on a sandbox host).
 *
 *   POST /api/issues/agent        start a run  -> 202 { runId, status }
 *   GET  /api/issues/agent?runId= poll status  -> { status, result?, error? }
 */

const AGENTS = new Set(["claude", "codex", "cursor", "gemini", "qwen", "opencode"]);

export const Route = createFileRoute("/api/issues/agent")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("issues.agent"), { status: 503 });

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
              { ok: false, error: "cloneUrl must be a plain https://github.com/owner/repo URL." },
              { status: 400 },
            );
          }
          if (!AGENTS.has(agent)) {
            return json(
              { ok: false, error: "agent must be one of: claude, codex, cursor, gemini, qwen, opencode." },
              { status: 400 },
            );
          }
          if (!prompt.trim() || prompt.length > 4000) {
            return json(
              { ok: false, error: "prompt must be non-empty and at most 4000 characters." },
              { status: 400 },
            );
          }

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
          if (Array.isArray(fields["gateCommands"])) forwarded["gateCommands"] = fields["gateCommands"];
          if (Array.isArray(fields["setupCommands"])) forwarded["setupCommands"] = fields["setupCommands"];
          if (fields["classifyAfter"] && typeof fields["classifyAfter"] === "object")
            forwarded["classifyAfter"] = fields["classifyAfter"];

          if (isConnectableAgent(agent)) {
            const userId = await currentUserId(request);
            if (!userId) {
              return json(
                { ok: false, error: "Your GitHub session has expired. Reconnect GitHub, then retry." },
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
                forwarded["userCredential"] = {
                  kind: "api_key",
                  value: resolveFreeModelCredential(fields["freeModel"]),
                };
              } else if (agent === "opencode" && typeof fields["opencodeProvider"] === "string") {
                const byok = await loadUserKey(userId);
                const fromByok = byok ? credentialFromByokKey(byok.provider, byok.apiKey) : null;
                const wanted = fields["opencodeProvider"];
                if (fromByok && fromByok.value.includes(`"provider":"${wanted}"`)) {
                  forwarded["userCredential"] = fromByok;
                }
              } else if (agent !== "opencode") {
                const byok = await loadUserKey(userId);
                const fromByok = byok
                  ? credentialFromByokForAgent(agent, byok.provider, byok.apiKey)
                  : null;
                if (fromByok) forwarded["userCredential"] = fromByok;
              }
            } catch (error) {
              if (error instanceof AgentConnectionError)
                return json({ ok: false, error: error.message, stage: "auth" }, { status: error.status });
              throw error;
            }
          }

          const cloneToken = await cloneTokenForRepository(
            cloneUrl.replace("https://github.com/", ""),
            githubToken(request),
          );
          if (cloneToken) forwarded["cloneToken"] = cloneToken;

          const upstream = await sandboxFetchJson(
            `${sandbox.url}/agent/run`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-napier-sandbox-key": sandbox.key,
              },
              body: JSON.stringify(forwarded),
              timeoutMs: 30_000,
            },
            "issues.agent.start",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url, "issues.agent.start");
          return githubError(error);
        }
      },
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("issues.agent"), { status: 503 });
          const runId = new URL(request.url).searchParams.get("runId") ?? "";
          if (!runId || runId.length > 128) {
            return json({ ok: false, error: "Pass ?runId= from the start response." }, { status: 400 });
          }
          const upstream = await sandboxFetchJson(
            `${sandbox.url}/agent/status/${encodeURIComponent(runId)}`,
            { headers: { "x-napier-sandbox-key": sandbox.key }, timeoutMs: 30_000 },
            "issues.agent.status",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Response) return error;
          if (isSandboxNetworkError(error)) return sandboxUnreachable(sandboxConfig()?.url, "issues.agent.status");
          return githubError(error);
        }
      },
    },
  },
});

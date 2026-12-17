import { createFileRoute } from "@tanstack/react-router";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import {
  AgentConnectionError,
  currentUserId,
  deleteAgentConnection,
  isConnectableAgent,
  isCredentialKind,
  listAgentConnections,
  probeAgentCredential,
  saveAgentConnection,
  validateAgentCredential,
} from "@/lib/agent-connections.server";

/**
 * Connect / disconnect the signed-in user's own coding-agent credential for
 * Buildspace (Claude subscription token or API key, Codex access token /
 * auth.json or API key, Cursor API key).
 *
 *   GET    /api/issues/agent-connection  -> { connections: [{agent, credentialKind, last4, updatedAt}] }
 *   POST   /api/issues/agent-connection  { agent, credentialKind, credential } -> { ok, agent, credentialKind, last4 }
 *   DELETE /api/issues/agent-connection  { agent } -> { ok }
 *
 * The credential is validated, encrypted (AES-256-GCM) and stored server-side.
 * It is never echoed back — only its last 4 characters — and never logged.
 * Connecting requires the GitHub session, same as agent runs.
 */

function unauthorized() {
  return Response.json(
    {
      error:
        "Connect your GitHub organization first so we can store your agent credential securely.",
    },
    { status: 401 },
  );
}

function fail(error: unknown) {
  if (error instanceof AgentConnectionError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  return Response.json(
    {
      error: error instanceof Error ? error.message : "Agent connection failed. Please try again.",
    },
    { status: 500 },
  );
}

export const Route = createFileRoute("/api/issues/agent-connection")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          const userId = await currentUserId(request);
          if (!userId) return unauthorized();
          const connections = await listAgentConnections(userId);
          return Response.json({ connections });
        } catch (error) {
          return fail(error);
        }
      },
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          const userId = await currentUserId(request);
          if (!userId) return unauthorized();
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
          const agent = body?.["agent"];
          if (!isConnectableAgent(agent))
            return Response.json(
              { error: "Choose Claude Code, Codex, Cursor, Gemini, Qwen, or OpenCode." },
              { status: 400 },
            );
          // Connection test: probes the stored credential against the real
          // provider (server-side; the key never reaches the browser).
          if (body?.["action"] === "test") {
            const probe = await probeAgentCredential(userId, agent);
            return Response.json({ agent, ...probe });
          }
          const credentialKind = body?.["credentialKind"];
          if (!isCredentialKind(credentialKind))
            return Response.json(
              { error: "Choose subscription, API key, free local, or custom endpoint." },
              { status: 400 },
            );
          const credential = validateAgentCredential(agent, credentialKind, body?.["credential"]);
          const { last4 } = await saveAgentConnection(userId, agent, credentialKind, credential);
          return Response.json({ ok: true, agent, credentialKind, last4 });
        } catch (error) {
          return fail(error);
        }
      },
      DELETE: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          const userId = await currentUserId(request);
          if (!userId) return unauthorized();
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
          const agent = body?.["agent"] ?? new URL(request.url).searchParams.get("agent");
          if (!isConnectableAgent(agent))
            return Response.json(
              { error: "Choose Claude Code, Codex, or Cursor." },
              { status: 400 },
            );
          await deleteAgentConnection(userId, agent);
          return Response.json({ ok: true, agent });
        } catch (error) {
          return fail(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import {
  AiKeyError,
  chatWithUserKey,
  currentUserId,
  loadUserKey,
  platformGeminiKey,
} from "@/lib/byok.server";
import { systemForMode } from "@/lib/ai-prompts";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Keyless fallback shared by chat + Virtual Code Lab generation: when the
 * user has no BYOK key and no operator platform key is configured, ask the
 * sandbox sidecar to run OpenCode's free models (big-pickle) through the CLI.
 * The direct Zen API refuses anonymous server-IP calls, but the CLI's
 * keyless free tier answers (verified locally). Free quota is OpenCode's
 * and shared by this server's egress — exhaustion surfaces as an honest
 * 429, never a silent substitution. Returns null when no sandbox is
 * configured so the caller keeps the explicit needsKey response.
 */
async function chatWithFreeModels(
  system: string,
  prompt: string,
): Promise<{ answer: string } | { error: string; status: number } | null> {
  const url = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
  const sandboxKey = process.env["NAPIER_SANDBOX_KEY"] ?? "";
  if (!url || !sandboxKey) return null;
  let response: Response;
  try {
    response = await fetch(`${url}/free-gen`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-napier-sandbox-key": sandboxKey,
      },
      body: JSON.stringify({ system, prompt }),
      signal: AbortSignal.timeout(240_000),
    });
  } catch {
    return {
      error:
        "Free generation is busy or unreachable right now — try again shortly, or connect a provider in API Settings.",
      status: 502,
    };
  }
  const text = await response.text();
  let payload: { answer?: unknown; error?: unknown } | null = null;
  try {
    payload = JSON.parse(text) as { answer?: unknown; error?: unknown };
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const snippet = text.trim().replace(/\s+/g, " ").slice(0, 300);
    return {
      error:
        typeof payload?.error === "string"
          ? payload.error
          : snippet
            ? `OpenCode free models upstream returned HTTP ${response.status}: ${snippet}`
            : "OpenCode free models are busy or rate-limited right now — try again shortly, or connect a provider in API Settings.",
      status: response.status === 429 ? 429 : 502,
    };
  }
  const answer = typeof payload?.answer === "string" ? payload.answer : "";
  return answer ? { answer } : { error: "Free generation returned no text.", status: 502 };
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const maxBytes = 150_000;
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes)
    throw new Error("The AI request is too large.");
  if (!request.body) throw new Error("Invalid AI request.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel();
        throw new Error("The AI request is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

export const Route = createFileRoute("/api/ai/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get("origin");
        if (origin) {
          try {
            if (new URL(origin).origin !== new URL(request.url).origin)
              return Response.json(
                { error: "Cross-origin AI requests are not allowed." },
                { status: 403 },
              );
          } catch {
            return Response.json({ error: "The request origin is invalid." }, { status: 403 });
          }
        } else if (request.headers.get("sec-fetch-site") === "cross-site") {
          return Response.json(
            { error: "Cross-origin AI requests are not allowed." },
            { status: 403 },
          );
        }
        if (rateLimited(callerKey(request)))
          return Response.json(
            { error: "Too many requests. Try again shortly.", needsKey: false },
            { status: 429 },
          );
        const userId = await currentUserId(request);
        if (!userId)
          return Response.json(
            { error: "Connect your organization to use AI features.", needsKey: false },
            { status: 401 },
          );

        const personalKey = await loadUserKey(userId);
        const key = personalKey ?? platformGeminiKey();

        // A local runtime is unreachable from a Cloudflare Worker, so tell the
        // caller to run it in the browser instead of timing out against a
        // loopback address the Worker can never dial.
        if (key?.local)
          return Response.json(
            { error: "This provider runs on your own machine.", local: true, needsKey: false },
            { status: 409 },
          );

        try {
          const body = (await readBoundedJson(request)) as Record<string, unknown>;
          const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : "";
          const context = typeof body["context"] === "string" ? body["context"] : "";
          const mode = body["mode"] === "code" ? "code" : "navigator";
          if (!prompt) return Response.json({ error: "Ask a question first." }, { status: 400 });
          if (prompt.length > 12_000 || context.length > 40_000)
            return Response.json(
              { error: "The AI request exceeds the safe size limit." },
              { status: 400 },
            );

          const fullPrompt = context ? `Graph context:\n${context}\n\nQuestion: ${prompt}` : prompt;
          if (!key) {
            // No BYOK and no operator platform key: OpenCode free models via
            // the sandbox CLI (same free tier OpenCode users get in Buildspace).
            const free = await chatWithFreeModels(systemForMode(mode), fullPrompt);
            if (!free)
              return Response.json(
                {
                  error:
                    "Add your AI provider key in API Settings to run code intelligence and chat. (Free OpenCode generation is not available on this deployment.)",
                  needsKey: true,
                },
                { status: 428 },
              );
            if ("error" in free)
              return Response.json(
                { error: free.error, needsKey: false, freeLimit: free.status === 429 },
                { status: free.status },
              );
            return Response.json({
              answer: free.answer,
              provider: "opencode/big-pickle",
              platformFallback: true,
              free: true,
            });
          }

          const answer = await chatWithUserKey(key, systemForMode(mode), fullPrompt);
          return Response.json({
            answer,
            provider: key.provider,
            platformFallback: !personalKey,
          });
        } catch (error) {
          const status = error instanceof AiKeyError ? error.status : 500;
          const message =
            error instanceof Error && error instanceof AiKeyError
              ? error.message
              : "Napier could not complete that request. Please try again.";
          return Response.json({ error: message, needsKey: status === 401 }, { status });
        }
      },
    },
  },
});

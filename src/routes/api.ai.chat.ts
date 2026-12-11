import { createFileRoute } from "@tanstack/react-router";
import {
  AiKeyError,
  chatWithUserKey,
  currentUserId,
  loadUserKey,
  platformGeminiKey,
} from "@/lib/byok.server";
import { systemForMode } from "@/lib/ai-prompts";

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
        const userId = await currentUserId(request);
        if (!userId)
          return Response.json(
            { error: "Connect your organization to use AI features.", needsKey: false },
            { status: 401 },
          );

        const personalKey = await loadUserKey(userId);
        const key = personalKey ?? platformGeminiKey();
        if (!key)
          return Response.json(
            {
              error: "Add your AI provider key in API Settings to run code intelligence and chat.",
              needsKey: true,
            },
            { status: 428 },
          );

        // A local runtime is unreachable from a Cloudflare Worker, so tell the
        // caller to run it in the browser instead of timing out against a
        // loopback address the Worker can never dial.
        if (key.local)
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

          const answer = await chatWithUserKey(
            key,
            systemForMode(mode),
            context ? `Graph context:\n${context}\n\nQuestion: ${prompt}` : prompt,
          );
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

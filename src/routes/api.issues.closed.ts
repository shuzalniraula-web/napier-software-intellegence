import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { fetchRustWorker } from "@/lib/rust-worker.server";

/**
 * Closed-issue dossier proxy — Cloudflare-native, no Fly.
 *
 * The Rust/WASM worker (`napier-issues` on Cloudflare Workers) computes
 * the dossier from the same deterministic engine the native server
 * runs; the response is labelled `rust-wasm`. No LLM, and no claim that
 * a GitHub close is verified.
 */

async function readUpstream(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "(none)";
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    return {
      error: "Upstream returned non-JSON response",
      upstreamStatus: response.status,
      contentType,
      bodyTail: text.slice(-4000),
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

export const Route = createFileRoute("/api/issues/closed")({
  server: {
    handlers: {
      POST: async ({ request, context }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          // Bytes in, bytes out (see depth route): no JSON parse/re-serialize
          // in this proxy — that CPU cost pushed large responses over the
          // Free-plan limit.
          const body = await request.arrayBuffer();
          if (body.byteLength === 0 || body.byteLength > 8 * 1024 * 1024) {
            return json({ error: "Empty or oversized closed-issue request." }, { status: 400 });
          }
          const headers: Record<string, string> = { "content-type": "application/json" };

          const upstream = await fetchRustWorker(context, "/closed", {
            method: "POST",
            headers,
            body,
            signal: AbortSignal.timeout(30_000),
          });
          if (upstream.ok) {
            return new Response(upstream.body, {
              status: upstream.status,
              headers: {
                "content-type": "application/json",
                "x-closed-backend": "rust-wasm",
                "cache-control": "no-store",
              },
            });
          }
          return json(await readUpstream(upstream), {
            status: upstream.status,
            headers: { "x-closed-backend": "rust-wasm", "cache-control": "no-store" },
          });
        } catch (error) {
          if (error instanceof Error && /timeout/i.test(error.message)) {
            return json({ error: "Closed-issue analysis timed out." }, { status: 504 });
          }
          return githubError(error);
        }
      },
    },
  },
});

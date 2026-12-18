import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { fetchRustWorker } from "@/lib/rust-worker.server";

/**
 * Issue depth proxy — Cloudflare-native, no Fly.
 *
 * Depth is computed by the Rust/WASM worker (`napier-issues` on
 * Cloudflare Workers) from the same deterministic engine the native
 * server runs. The response is labelled `rust-wasm` so the UI can show
 * exactly which path ran. It never computes depth in TypeScript.
 */
async function readUpstream(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "(none)";
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    return {
      error: `Upstream returned non-JSON response`,
      upstreamStatus: response.status,
      contentType,
      bodyTail: text.slice(-4000),
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

export const Route = createFileRoute("/api/issues/depth")({
  server: {
    handlers: {
      POST: async ({ request, context }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          // Bytes in, bytes out: this proxy must not spend its 10ms Free-plan
          // CPU budget decoding/re-encoding multi-MB JSON. The previous
          // text() + TextEncoder + JSON.parse + re-serialize path pushed
          // real depth requests over the CPU limit ("Worker exceeded CPU
          // time limit") even when the Rust worker itself succeeded.
          const body = await request.arrayBuffer();
          if (body.byteLength === 0 || body.byteLength > 8 * 1024 * 1024) {
            return json({ error: "Empty or oversized depth request." }, { status: 400 });
          }

          const headers: Record<string, string> = { "content-type": "application/json" };

          // The Cloudflare Rust worker computes the deterministic depth
          // via WASM. The response is labelled so the UI can show which
          // path actually ran.
          // Via the NAPIER_RUST service binding when deployed — a
          // Worker-to-`*.workers.dev` fetch fails with Cloudflare error
          // 1042 (non-JSON 404), which is exactly the banner this replaces.
          const upstream = await fetchRustWorker(context, "/depth", {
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
                "x-depth-backend": "rust-wasm",
                "cache-control": "no-store",
              },
            });
          }
          const payload: unknown = await readUpstream(upstream);
          return json(payload, {
            status: upstream.status,
            headers: { "x-depth-backend": "rust-wasm", "cache-control": "no-store" },
          });
        } catch (error) {
          if (error instanceof Error && /timeout/i.test(error.message)) {
            return json(
              { error: "Depth computation timed out. Treat as unavailable." },
              { status: 504 },
            );
          }
          return githubError(error);
        }
      },
    },
  },
});

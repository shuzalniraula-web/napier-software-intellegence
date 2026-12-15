import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { ISSUES_WORKER_URL } from "@/lib/issue-intelligence";

/**
 * Issue depth proxy.
 *
 * When the native Fly server is configured, depth is orchestrated by Go
 * and computed by Rust: this worker → Fly `/go/depth` → Go `/api/depth`
 * → Rust `/depth`. No LLM, no API key, no model call.
 *
 * Without Fly configuration it falls back to the Rust/WASM worker on
 * Cloudflare and labels the response `rust-wasm`. It never computes
 * depth in TypeScript and never claims the Go path when it did not run.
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
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const body = await request.text();
          if (!body.trim() || new TextEncoder().encode(body).length > 8 * 1024 * 1024) {
            return json({ error: "Empty or oversized depth request." }, { status: 400 });
          }

          const sandboxUrl = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
          const sandboxKey = process.env["NAPIER_SANDBOX_KEY"] ?? "";
          const headers: Record<string, string> = { "content-type": "application/json" };

          if (sandboxUrl && sandboxKey) {
            try {
              const upstream = await fetch(`${sandboxUrl}/go/depth`, {
                method: "POST",
                headers: {
                  ...headers,
                  "x-napier-sandbox-key": sandboxKey,
                },
                body,
                signal: AbortSignal.timeout(30_000),
              });
              const payload: unknown = await readUpstream(upstream);
              return json(payload, {
                status: upstream.status,
                headers: { "x-depth-backend": "go-rust", "cache-control": "no-store" },
              });
            } catch {
              // Fly unreachable (app down/deleted): fall through to the
              // labelled wasm path below instead of failing the request.
            }
          }

          // Honest fallback: the Cloudflare Rust worker computes the same
          // deterministic depth via WASM. The response is labelled so the
          // UI can show which path actually ran.
          const upstream = await fetch(`${ISSUES_WORKER_URL}/depth`, {
            method: "POST",
            headers,
            body,
            signal: AbortSignal.timeout(30_000),
          });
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

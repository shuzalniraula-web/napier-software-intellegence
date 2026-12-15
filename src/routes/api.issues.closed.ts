import { createFileRoute } from "@tanstack/react-router";
import { githubError, json, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { ISSUES_WORKER_URL } from "@/lib/issue-intelligence";

/**
 * Closed-issue dossier proxy.
 *
 * With Fly configured: worker → `/go/closed` → Go orchestrator → Rust
 * `/closed`. Without Fly: explicit fallback to the Rust/WASM worker and a
 * labelled response. No LLM, and no claim that a GitHub close is verified.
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
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          requireGithubToken(request);
          const body = await request.text();
          if (!body.trim() || new TextEncoder().encode(body).length > 8 * 1024 * 1024) {
            return json({ error: "Empty or oversized closed-issue request." }, { status: 400 });
          }
          const headers: Record<string, string> = { "content-type": "application/json" };
          const sandboxUrl = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
          const sandboxKey = process.env["NAPIER_SANDBOX_KEY"] ?? "";

          if (sandboxUrl && sandboxKey) {
            try {
              const upstream = await fetch(`${sandboxUrl}/go/closed`, {
                method: "POST",
                headers: { ...headers, "x-napier-sandbox-key": sandboxKey },
                body,
                signal: AbortSignal.timeout(30_000),
              });
              return json(await readUpstream(upstream), {
                status: upstream.status,
                headers: { "x-closed-backend": "go-rust", "cache-control": "no-store" },
              });
            } catch {
              // Fly unreachable: fall through to the labelled wasm path.
            }
          }

          const upstream = await fetch(`${ISSUES_WORKER_URL}/closed`, {
            method: "POST",
            headers,
            body,
            signal: AbortSignal.timeout(30_000),
          });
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

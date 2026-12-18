import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, json, requireGithubToken } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Proxy to the native Rust sandbox server (napier-worker/server on a sandbox host).
 *
 * The browser never talks to the sandbox directly and never holds its key:
 * this route requires the connected GitHub session, then forwards with
 * `NAPIER_SANDBOX_KEY` from the main worker's environment. When the native
 * server is not configured the failure is explicit (503 with the exact
 * missing variables named) — verification is never faked.
 *
 * Environment (main worker secrets):
 *   NAPIER_SANDBOX_URL   sandbox server base URL (e.g. a Cloudflare
 *                        Container running napier-worker/server)
 *   NAPIER_SANDBOX_KEY   shared secret matching the sandbox server's
 *                        SANDBOX_SHARED_SECRET
 */

const MAX_PATCH_BYTES = 256 * 1024;

/**
 * Upstream body as JSON when it is JSON; otherwise an honest error
 * carrying the actual response snippet (a dead tunnel/origin surfaces
 * as a Cloudflare text/plain 530 — the snippet is what tells the user
 * the sandbox host is unreachable rather than the gate failing).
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

export const Route = createFileRoute("/api/issues/gates")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          requireGithubToken(request);

          const sandboxUrl = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
          const sandboxKey = process.env["NAPIER_SANDBOX_KEY"] ?? "";
          if (!sandboxUrl || !sandboxKey) {
            return json(
              {
                error:
                  "Native sandbox is not configured on this deployment. Set NAPIER_SANDBOX_URL and NAPIER_SANDBOX_KEY (wrangler secrets) matching the sandbox server (a Cloudflare Container running napier-worker/server).",
                configured: false,
              },
              { status: 503 },
            );
          }

          const body = (await request.json().catch(() => null)) as {
            cloneUrl?: unknown;
            patchDiff?: unknown;
          } | null;
          const cloneUrl = typeof body?.cloneUrl === "string" ? body.cloneUrl : "";
          const patchDiff = typeof body?.patchDiff === "string" ? body.patchDiff : "";
          if (
            !/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/.test(cloneUrl) ||
            cloneUrl.includes("@")
          ) {
            return json(
              { error: "cloneUrl must be a plain https://github.com/owner/repo URL." },
              { status: 400 },
            );
          }
          if (!patchDiff.trim() || patchDiff.length > MAX_PATCH_BYTES) {
            return json(
              { error: `patchDiff must be non-empty and at most ${MAX_PATCH_BYTES} bytes.` },
              { status: 400 },
            );
          }

          // Private-repo clones: drop any client-supplied clone token, then
          // mint a workspace-scoped one server-side (OAuth or App install).
          const forwarded: Record<string, unknown> = {
            ...((body ?? {}) as Record<string, unknown>),
          };
          delete forwarded["cloneToken"];
          const cloneToken = await cloneTokenForRepository(
            cloneUrl.replace("https://github.com/", ""),
            githubToken(request),
          );
          if (cloneToken) forwarded["cloneToken"] = cloneToken;

          const upstream = await fetch(`${sandboxUrl}/gates/run`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-napier-sandbox-key": sandboxKey,
            },
            body: JSON.stringify(forwarded),
            signal: AbortSignal.timeout(660_000),
          });
          const payload: unknown = await readUpstream(upstream);
          return json(payload, { status: upstream.status });
        } catch (error) {
          if (error instanceof Error && /timeout/i.test(error.message)) {
            return json(
              { error: "Sandbox gates timed out after 660s. Treat as not verified." },
              { status: 504 },
            );
          }
          return githubError(error);
        }
      },
    },
  },
});

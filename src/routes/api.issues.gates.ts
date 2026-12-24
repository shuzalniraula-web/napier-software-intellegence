import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubToken, json, requireGithubToken } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { sandboxConfig, sandboxFetchJson, sandboxNotConfiguredPayload } from "@/lib/sandbox";

/**
 * Proxy to the native Rust sandbox server (napier-worker/server).
 * The browser never talks to the sandbox directly and never holds its key.
 */
const MAX_PATCH_BYTES = 256 * 1024;

export const Route = createFileRoute("/api/issues/gates")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          requireGithubToken(request);

          const sandbox = sandboxConfig();
          if (!sandbox) return json(sandboxNotConfiguredPayload("issues.gates"), { status: 503 });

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
              { ok: false, error: "cloneUrl must be a plain https://github.com/owner/repo URL." },
              { status: 400 },
            );
          }
          if (!patchDiff.trim() || patchDiff.length > MAX_PATCH_BYTES) {
            return json(
              { ok: false, error: `patchDiff must be non-empty and at most ${MAX_PATCH_BYTES} bytes.` },
              { status: 400 },
            );
          }

          const forwarded: Record<string, unknown> = {
            ...((body ?? {}) as Record<string, unknown>),
          };
          delete forwarded["cloneToken"];
          const cloneToken = await cloneTokenForRepository(
            cloneUrl.replace("https://github.com/", ""),
            githubToken(request),
          );
          if (cloneToken) forwarded["cloneToken"] = cloneToken;

          const upstream = await sandboxFetchJson(
            `${sandbox.url}/gates/run`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-napier-sandbox-key": sandbox.key,
              },
              body: JSON.stringify(forwarded),
              timeoutMs: 660_000,
            },
            "issues.gates",
          );
          if (!upstream.ok) return json(upstream.error, { status: upstream.status });
          return json(upstream.data, { status: upstream.status });
        } catch (error) {
          if (error instanceof Error && /timeout/i.test(error.message)) {
            return json(
              { ok: false, error: "Sandbox gates timed out after 660s. Treat as not verified.", stage: "network" },
              { status: 504 },
            );
          }
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});

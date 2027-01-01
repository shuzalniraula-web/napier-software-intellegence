import { createFileRoute } from "@tanstack/react-router";
import { githubUser, requireGithubToken } from "@/lib/integrations/github";
import { resolvePaddlePublicConfig } from "@/lib/paddle-tiers";

/**
 * Public Paddle config for the pricing page — browser-safe values only.
 *
 * Reads PADDLE_CLIENT_TOKEN + PADDLE_ENVIRONMENT from server env (fails
 * loudly when unset), detects the visitor country from CDN headers
 * (Cloudflare `cf-ipcountry`, Vercel `x-vercel-ip-country`), and prefills
 * the signed-in user's email when a GitHub session cookie is present.
 * The server API key is never read or exposed here.
 */
export const Route = createFileRoute("/api/paddle/config")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const headers = request.headers;
          const country =
            headers.get("cf-ipcountry") ?? headers.get("x-vercel-ip-country");

          let email: string | null = null;
          try {
            const user = (await githubUser(requireGithubToken(request))) as {
              email?: string | null;
            };
            email = user.email ?? null;
          } catch {
            email = null; // signed-out visitor — checkout collects the email
          }

          const config = resolvePaddlePublicConfig(
            {
              PADDLE_CLIENT_TOKEN: process.env["PADDLE_CLIENT_TOKEN"],
              PADDLE_ENVIRONMENT: process.env["PADDLE_ENVIRONMENT"],
            },
            country,
            email,
          );
          return Response.json(config, {
            headers: { "cache-control": "no-store" },
          });
        } catch (cause) {
          const message =
            cause instanceof Error ? cause.message : "Paddle is not configured.";
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});

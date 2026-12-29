import { createFileRoute } from "@tanstack/react-router";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { githubAppConfigured } from "@/lib/github-app-auth";
import { ingestConfigured } from "@/lib/otel-ingestion.server";

/**
 * GET /api/health — liveness for the `napier health` CLI command and uptime
 * probes. Reports only what this response itself proves: the Worker is
 * serving. Monitoring depth lives at /api/monitoring/live.
 */
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        const origin = new URL(request.url).origin;
        return Response.json(
          {
            ok: true,
            service: "napier",
            time: new Date().toISOString(),
            monitoring: `${origin}/api/monitoring/live`,
            mcp: `${origin}/api/mcp`,
            // Configuration presence only (booleans — never secret values):
            // lets `napier health --json` prove the PR gate / ingestion
            // channels are actually armed on this deployment.
            integrations: {
              githubApp: githubAppConfigured(),
              githubWebhookSecret: Boolean(process.env["GITHUB_WEBHOOK_SECRET"]?.trim()),
              otelIngestion: ingestConfigured(),
              clickhouse: Boolean(process.env["CLICKHOUSE_URL"]?.trim()),
            },
          },
          { status: 200, headers: { "cache-control": "no-store" } },
        );
      },
    },
  },
});

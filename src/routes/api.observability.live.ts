import { createFileRoute } from "@tanstack/react-router";
import { githubToken } from "@/lib/integrations/github";
import { loadTelemetrySnapshot } from "@/lib/observability.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * GET /api/observability/live?repo=owner/repo&hours=24
 * Live OpenTelemetry aggregates from ClickHouse for the Scorecard and
 * Issues surfaces. Auth: signed-in GitHub session (same as monitoring).
 * Without CLICKHOUSE_URL configured this honestly reports
 * `configured: false` — static analysis remains the evidence base.
 */
export const Route = createFileRoute("/api/observability/live")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json(
            { configured: false, available: false, error: "Too many requests. Try again shortly." },
            { status: 429, headers: { "cache-control": "no-store" } },
          );
        if (!githubToken(request))
          return Response.json(
            {
              configured: false,
              available: false,
              error: "Connect GitHub first — telemetry is shown to signed-in users only.",
            },
            { status: 401, headers: { "cache-control": "no-store" } },
          );
        const url = new URL(request.url);
        const repository = url.searchParams.get("repo")?.trim() || null;
        if (repository && !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
          return Response.json(
            { configured: false, available: false, error: "Pass repo=owner/name." },
            { status: 400, headers: { "cache-control": "no-store" } },
          );
        const hours = Number(url.searchParams.get("hours") ?? 24);
        const snapshot = await loadTelemetrySnapshot({
          repository,
          hours: Number.isFinite(hours) ? hours : 24,
        });
        return Response.json(snapshot, {
          status: 200,
          headers: { "cache-control": "no-store" },
        });
      },
    },
  },
});

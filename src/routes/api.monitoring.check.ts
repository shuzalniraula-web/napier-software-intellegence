import { createFileRoute } from "@tanstack/react-router";
import { runRegisteredProbe } from "@/lib/monitoring.server";
import {
  requireMonitoringAccess,
  monitoringUnauthorized,
} from "@/lib/monitoring-auth.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * POST /api/monitoring/check { repository, url }
 * Immediate real probe of an already-registered live target (the watchdog
 * allowlist — never arbitrary URLs), persisted like a watchdog probe.
 * Auth: GitHub session cookie or MCP credential (nyk_ token / OAuth).
 */
export const Route = createFileRoute("/api/monitoring/check")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ success: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        if (!(await requireMonitoringAccess(request))) return monitoringUnauthorized();
        try {
          const body = (await request.json().catch(() => null)) as {
            repository?: unknown;
            url?: unknown;
          } | null;
          const repository = typeof body?.repository === "string" ? body.repository.trim() : "";
          const [owner, name] = repository.split("/");
          if (!owner || !name)
            return Response.json(
              { success: false, error: "Pass { repository: 'owner/repo', url }." },
              { status: 400, headers: { "cache-control": "no-store" } },
            );
          const probe = await runRegisteredProbe(repository, body?.url);
          return Response.json(
            { success: true, repository, probe, persisted: true },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          return Response.json(
            {
              success: false,
              error: cause instanceof Error ? cause.message : "Probe could not run.",
            },
            { status: 400, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});

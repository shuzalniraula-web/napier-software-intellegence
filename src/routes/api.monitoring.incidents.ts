import { createFileRoute } from "@tanstack/react-router";
import { loadMonitoringSnapshot } from "@/lib/monitoring.server";
import {
  requireMonitoringAccess,
  monitoringUnauthorized,
} from "@/lib/monitoring-auth.server";
import { authenticateMcpUser, loadSnapshot } from "@/lib/mcp.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * GET /api/monitoring/incidents?repo=owner/repo&limit=20
 * Open incidents + failing targets + recent error events with exact
 * timestamps, derived from persisted watchdog probes. Without `repo`, an
 * MCP-token caller defaults to their most recently analyzed repository
 * (what `napier incidents` does with no flags).
 */
export const Route = createFileRoute("/api/monitoring/incidents")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ success: false, error: "Too many requests. Try again shortly." }, { status: 429 });
        if (!(await requireMonitoringAccess(request))) return monitoringUnauthorized();
        try {
          const url = new URL(request.url);
          let repository = url.searchParams.get("repo")?.trim() ?? "";
          if (!repository) {
            const user = await authenticateMcpUser(request);
            if (!user)
              return Response.json(
                { success: false, error: "Pass repo=owner/name." },
                { status: 400, headers: { "cache-control": "no-store" } },
              );
            repository = (await loadSnapshot(user.provider_user_id)).repository_full_name;
          }
          const [owner, name] = repository.split("/");
          if (!owner || !name)
            return Response.json(
              { success: false, error: "Pass repo=owner/name." },
              { status: 400, headers: { "cache-control": "no-store" } },
            );
          const limit = Math.min(
            50,
            Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20),
          );
          const snapshot = await loadMonitoringSnapshot(repository);
          return Response.json(
            {
              success: true,
              repository,
              generatedAt: snapshot.generatedAt,
              openIncidents: snapshot.liveHealth.openIncidents.slice(0, limit),
              failingTargets: snapshot.liveHealth.targets.filter((t) => !t.ok).slice(0, limit),
              recentErrorEvents: snapshot.github.events
                .filter((event) => event.severity === "error")
                .slice(0, limit),
              totalTargets: snapshot.liveHealth.targets.length,
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          return Response.json(
            {
              success: false,
              error: cause instanceof Error ? cause.message : "Could not load incidents.",
            },
            { status: 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});

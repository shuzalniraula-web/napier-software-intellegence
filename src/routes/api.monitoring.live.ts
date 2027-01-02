import { createFileRoute } from "@tanstack/react-router";
import {
  requireMonitoringAccess,
  monitoringUnauthorized,
} from "@/lib/monitoring-auth.server";
import { asError } from "@/lib/self-heal/repository";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { loadMonitoringSnapshot, persistProbes, probeLiveUrl, registerLiveTarget } from "@/lib/monitoring.server";

/**
 * Unified real-data monitoring snapshot for one repository.
 *
 *   GET  /api/monitoring/live?repo=owner/repo
 *        -> { github: { lastEventAt, lastSyncAt, latestCommit*, events[] },
 *             liveHealth: { lastCheckedAt, targets[], openIncidents[] } }
 *        Every field comes from persisted production_signals rows (GitHub
 *        webhooks, API sync, cron probes). No rows yet = nulls and empty
 *        arrays; the UI renders an honest "waiting for first event" state.
 *
 *   POST /api/monitoring/live { repository, url }
 *        -> registers a live URL for the 5-minute watchdog probes.
 *        Auth: GitHub session cookie, or an MCP credential (nyk_ token /
 *        OAuth) as Authorization: Bearer — the path the CLI and agents use.
 */

function repoParam(request: Request): string {
  return new URL(request.url).searchParams.get("repo")?.trim() ?? "";
}

export const Route = createFileRoute("/api/monitoring/live")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          if (!(await requireMonitoringAccess(request))) return monitoringUnauthorized();
          const repository = repoParam(request);
          const [owner, name] = repository.split("/");
          if (!owner || !name)
            return Response.json({ error: "Pass repo=owner/name." }, { status: 400 });
          const snapshot = await loadMonitoringSnapshot(repository);
          return Response.json(
            { success: true, ...snapshot },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          const message = (await asError(cause)).message;
          const needsLogin = /connect github first/i.test(message);
          return Response.json(
            { success: false, error: message },
            { status: needsLogin ? 200 : 500, headers: { "cache-control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          if (!(await requireMonitoringAccess(request))) return monitoringUnauthorized();
          const body = (await request.json().catch(() => null)) as {
            repository?: unknown;
            url?: unknown;
          } | null;
          const repository = typeof body?.repository === "string" ? body.repository.trim() : "";
          const [owner, name] = repository.split("/");
          if (!owner || !name)
            return Response.json({ error: "Pass { repository: 'owner/repo', url }." }, { status: 400 });
          const url = await registerLiveTarget(repository, body?.url);
          // Probe immediately so the user sees real status now (not in 5 min),
          // and a transient failure can be cleared by re-watching.
          let probe: Awaited<ReturnType<typeof probeLiveUrl>> | null = null;
          try {
            probe = await probeLiveUrl(url, repository);
            await persistProbes([probe]);
          } catch {
            // Registration succeeded; the scheduled watchdog will probe it.
          }
          return Response.json(
            { success: true, repository, url, probedWithinMinutes: 5, probe },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          const message = (await asError(cause)).message;
          const needsLogin = /connect github first/i.test(message);
          return Response.json(
            { success: false, error: message },
            { status: needsLogin ? 200 : 400, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});

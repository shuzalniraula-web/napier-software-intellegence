/**
 * Cloudflare cron watchdog.
 *
 * Nitro's Cloudflare runtime invokes the "cloudflare:scheduled" hook on
 * every cron tick (wrangler.jsonc `triggers.crons`). Each tick runs the
 * monitoring pipeline in src/lib/monitoring.server.ts: GitHub API
 * fallback sync for team-linked repos, then a real HTTP probe of every
 * registered live URL (env NAPIER_LIVE_URLS, per-repo registrations,
 * repo homepages). Results persist to production_signals — the user's
 * PC being off changes nothing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default function watchdog(nitroApp: any) {
  nitroApp.hooks.hook("cloudflare:scheduled", async (hookCtx: { env?: Record<string, unknown> }) => {
    try {
      const { runMonitoringTick } = await import("../lib/monitoring.server");
      const raw = hookCtx?.env?.["NAPIER_LIVE_URLS"];
      const result = await runMonitoringTick({
        liveUrlsRaw: typeof raw === "string" ? raw : undefined,
      });
      console.info(
        `[watchdog] tick ${result.checkedAt} synced=${result.syncedRepos} probed=${result.probed}/${result.targets}`,
      );
    } catch (error) {
      console.error("[watchdog] tick failed", error instanceof Error ? error.message : error);
    }
    // OTel retention (Supabase path): spans older than 30 days are deleted
    // so the free-tier database never fills. ClickHouse has its own TTL.
    try {
      const { cleanupOldSpans } = await import("../lib/otel-ingestion.server");
      await cleanupOldSpans(30);
    } catch {
      // Table may not exist yet (migration not applied) — tick stays healthy.
    }
  });
}

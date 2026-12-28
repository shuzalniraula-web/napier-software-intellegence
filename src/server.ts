import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { setCloudflareEnv } from "./lib/cloudflare-env.server";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

/**
 * 24/7 watchdog registration. Nitro's Cloudflare runtime fires
 * "cloudflare:scheduled" hooks on every cron tick (wrangler.jsonc
 * triggers.crons), but this build's plugin scanning is bypassed
 * (verified: no plugin code lands in the bundle), so the hook is
 * registered here on the Nitro app instance the runtime itself created
 * (globalThis.__nitro__). Registration runs at module load and again on
 * the first fetch of each isolate — whichever happens first wins; the
 * guard keeps it to exactly one hook per isolate. The tick itself
 * (GitHub API sync + live-URL probes) lives in lib/monitoring.server.ts
 * and persists real results to production_signals.
 */
let watchdogRegistered = false;
function registerWatchdogHook(): void {
  if (watchdogRegistered) return;
  try {
    const app = (globalThis as unknown as { __nitro__?: Record<string, { hooks?: { hook?: unknown } }> })
      .__nitro__?.["default"];
    const hook = app?.hooks?.hook;
    if (typeof hook !== "function") return;
    watchdogRegistered = true;
    (hook as (name: string, fn: (ctx: { env?: Record<string, unknown> }) => Promise<void>) => void).call(
      app?.hooks,
      "cloudflare:scheduled",
      async ({ env }) => {
        try {
          const { runMonitoringTick } = await import("./lib/monitoring.server");
          const raw = env?.["NAPIER_LIVE_URLS"];
          const result = await runMonitoringTick({
            liveUrlsRaw: typeof raw === "string" ? raw : undefined,
          });
          console.info(
            `[watchdog] tick ${result.checkedAt} synced=${result.syncedRepos} probed=${result.probed}/${result.targets}`,
          );
        } catch (error) {
          console.error("[watchdog] tick failed", error instanceof Error ? error.message : error);
        }
      },
    );
  } catch {
    // Registration is best-effort at load; fetch() retries it below.
    watchdogRegistered = false;
  }
}
registerWatchdogHook();

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    registerWatchdogHook();
    // Stash bindings for route handlers: TanStack's handler `context`
    // does not reliably carry them (verified: deployed service binding
    // absent from context.env). This entrypoint always receives env.
    setCloudflareEnv(env);
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

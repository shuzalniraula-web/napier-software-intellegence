/**
 * The Cloudflare bindings object for this isolate, stashed by the server
 * entrypoint (`src/server.ts`) on every fetch.
 *
 * TanStack Start server-route `context` does not reliably carry Worker
 * bindings (verified in production: a deployed service binding was absent
 * from `context.env`, so binding-first code silently fell back to URL
 * fetches). The Workers entrypoint signature `fetch(request, env, ctx)`
 * always receives the real bindings — this module is the bridge between
 * that signature and route handlers deep in the call tree. One worker
 * version per isolate, so a module-level stash is safe.
 *
 * Note: in the Nitro production runtime the lazy SSR service invokes the
 * entrypoint with only the request (env is undefined there), so this
 * stash is normally empty in production — Nitro itself publishes the
 * bindings as `globalThis.__env__`, which is the primary source.
 * Consumers should check `__env__` first (see rust-worker.server).
 */

let currentEnv: Record<string, unknown> | undefined;

export function setCloudflareEnv(env: unknown): void {
  currentEnv =
    env && typeof env === "object" ? (env as Record<string, unknown>) : undefined;
}

export function getCloudflareEnv(): Record<string, unknown> | undefined {
  return currentEnv;
}

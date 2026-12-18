/**
 * Server-side client for the Rust `napier-issues` worker
 * (collisions/depth/closed/classify).
 *
 * Production path is the `NAPIER_RUST` Cloudflare Service Binding declared
 * in wrangler.jsonc: a Worker fetching another Worker's `*.workers.dev`
 * URL gets a non-JSON Cloudflare 404 (`error code: 1042`) instead of the
 * upstream response — the binding invokes the target worker directly.
 * The URL fetch remains as the fallback for local dev and any runtime
 * where the binding is absent, so behaviour degrades to the previous
 * path rather than failing outright.
 */

import { ISSUES_WORKER_URL } from "@/lib/issue-intelligence";
import { getCloudflareEnv } from "@/lib/cloudflare-env.server";

export type RustWorkerBinding = {
  fetch: (input: string | Request, init?: RequestInit) => Promise<Response>;
};

/**
 * The bound `napier-issues` worker, if any. Resolution order:
 *  1. `globalThis.__env__` — Nitro's Cloudflare module handler sets this
 *     to the real bindings object on every fetch before dispatching
 *     (verified in the built runtime: `globalThis.__env__ = env`). This
 *     is the production path.
 *  2. Handler `context.env` — not reliably populated by TanStack Start
 *     in this runtime (verified live: a deployed binding was absent
 *     there), kept for runtimes that do provide it.
 *  3. The server-entrypoint stash (`cloudflare-env.server`) — note
 *     Nitro's lazy SSR service invokes the entrypoint with only the
 *     request, so the stash is usually empty in production; it remains
 *     a fallback for direct-entrypoint runtimes and tests.
 */
export function rustWorkerBinding(context: unknown): RustWorkerBinding | null {
  const candidates: unknown[] = [
    (globalThis as { __env__?: Record<string, unknown> }).__env__?.["NAPIER_RUST"],
    (context as { env?: Record<string, unknown> } | undefined)?.env?.["NAPIER_RUST"],
    getCloudflareEnv()?.["NAPIER_RUST"],
  ];
  for (const candidate of candidates) {
    const binding = candidate as RustWorkerBinding | undefined;
    if (binding && typeof binding.fetch === "function") return binding;
  }
  return null;
}

/**
 * Calls the Rust issues worker at `path` (e.g. "/depth"). Prefers the
 * service binding; falls back to `NAPIER_RUST_URL` / the deployed
 * `ISSUES_WORKER_URL` when no binding is present (local dev).
 */
export async function fetchRustWorker(
  context: unknown,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const binding = rustWorkerBinding(context);
  if (binding) {
    const url = new URL(path, "https://napier-issues.internal");
    return binding.fetch(new Request(url, init));
  }
  const envUrl = (process.env["NAPIER_RUST_URL"] ?? "").replace(/\/$/, "");
  const base = envUrl || ISSUES_WORKER_URL;
  return fetch(`${base}${path.startsWith("/") ? path : `/${path}`}`, init);
}

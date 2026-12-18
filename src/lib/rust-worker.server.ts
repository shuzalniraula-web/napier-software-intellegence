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
 * The bound `napier-issues` worker, if any. Resolution order: explicit
 * handler `context.env` first, then the bindings object stashed by the
 * server entrypoint — in production the TanStack handler context does
 * NOT carry bindings (verified: deployed binding absent there, present
 * in the entrypoint `env`), so the stash is the path that actually runs.
 */
export function rustWorkerBinding(context: unknown): RustWorkerBinding | null {
  const fromContext = (context as { env?: Record<string, unknown> } | undefined)?.env?.[
    "NAPIER_RUST"
  ] as RustWorkerBinding | undefined;
  if (fromContext && typeof fromContext.fetch === "function") return fromContext;
  const fromStash = getCloudflareEnv()?.["NAPIER_RUST"] as RustWorkerBinding | undefined;
  return fromStash && typeof fromStash.fetch === "function" ? fromStash : null;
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

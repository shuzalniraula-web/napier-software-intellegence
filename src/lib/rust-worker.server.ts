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

export type RustWorkerBinding = {
  fetch: (input: string | Request, init?: RequestInit) => Promise<Response>;
};

/** The bound `napier-issues` worker from a route handler's context, if any. */
export function rustWorkerBinding(context: unknown): RustWorkerBinding | null {
  const env = (context as { env?: Record<string, unknown> } | undefined)?.env;
  const binding = env?.["NAPIER_RUST"] as RustWorkerBinding | undefined;
  return binding && typeof binding.fetch === "function" ? binding : null;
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

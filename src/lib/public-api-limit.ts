/**
 * A simple per-IP limiter for the public read APIs.
 *
 * These endpoints are deliberately unauthenticated so a first-time visitor can
 * see real evidence without a login. Unauthenticated also means anyone can hit
 * them, and each call scans thousands of stored events — so a burst from one
 * address is answered with 429 instead of a bill.
 *
 * Per-isolate memory is intentionally approximate: it throttles abuse, it does
 * not guarantee a global quota. Cloudflare's own rate limiting remains the
 * authoritative layer at the edge.
 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const counts = new Map<string, { count: number; resetAt: number }>();

/** True when this address has made too many calls in the current window. */
export function rateLimited(key: string): boolean {
  const now = Date.now();
  const entry = counts.get(key);
  if (!entry || entry.resetAt <= now) {
    counts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

/** A stable caller key: forwarding-aware, falling back to "unknown". */
export function callerKey(request: Request): string {
  const forwarded = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for");
  return (forwarded ?? "unknown").split(",")[0]!.trim() || "unknown";
}
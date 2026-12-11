/**
 * Redis caching adapter (3% of the allocation).
 *
 * Cloudflare Workers cannot open raw TCP sockets, so this uses Upstash's
 * HTTP REST interface. It is optional: without UPSTASH_REDIS_REST_URL and
 * UPSTASH_REDIS_REST_TOKEN every call is a clean cache miss and the caller
 * computes the result from PostgreSQL as before. Configuration is reported
 * openly by redisStatus() instead of being hidden behind a silent fallback.
 */

export type CacheSource = "redis" | "none";

let lastError: string | null = null;

export function redisEnabled(): boolean {
  return Boolean(
    process.env["UPSTASH_REDIS_REST_URL"]?.trim() &&
      process.env["UPSTASH_REDIS_REST_TOKEN"]?.trim(),
  );
}

export function redisStatus(): { enabled: boolean; backend: string; lastError: string | null } {
  return {
    enabled: redisEnabled(),
    backend: redisEnabled() ? "Redis (Upstash REST)" : "none",
    lastError,
  };
}

async function command<T>(segments: Array<string | number>): Promise<T | null> {
  const base = process.env["UPSTASH_REDIS_REST_URL"]!.trim().replace(/\/$/, "");
  const token = process.env["UPSTASH_REDIS_REST_TOKEN"]!.trim();
  const path = segments.map((segment) => encodeURIComponent(String(segment))).join("/");
  const response = await fetch(`${base}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Redis REST returned ${response.status}`);
  const body = (await response.json()) as { result?: T; error?: string };
  if (body.error) throw new Error(body.error);
  return body.result ?? null;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!redisEnabled()) return null;
  try {
    const raw = await command<string>(["get", key]);
    if (raw === null) return null;
    lastError = null;
    return JSON.parse(raw) as T;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    return null; // A cache failure must never break the underlying feature.
  }
}

export async function cacheSet<T>(key: string, value: T, ttlSeconds = 60): Promise<boolean> {
  if (!redisEnabled()) return false;
  try {
    await command(["set", key, JSON.stringify(value), "EX", Math.max(1, ttlSeconds)]);
    lastError = null;
    return true;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<{ value: T; source: CacheSource }> {
  const cached = await cacheGet<T>(key);
  if (cached !== null) return { value: cached, source: "redis" };
  const value = await loader();
  await cacheSet(key, value, ttlSeconds);
  return { value, source: redisEnabled() ? "redis" : "none" };
}

/** Test-only: clears the recorded adapter error between cases. */
export function resetRedisError(): void {
  lastError = null;
}

/**
 * A short-lived memory for expensive reads.
 *
 * The loop, the safety trend and the evidence lookup each scan thousands of
 * stored events. They change only when a new event arrives, so re-computing
 * them on every keystroke is waste the person feels as a spinner. A sixty-second
 * cache turns a repeat read into a few milliseconds; a cold read still pays the
 * full cost, and nobody is served data older than a minute.
 *
 * Per-isolate memory is intentional: it makes the common case fast, and a stale
 * answer for at most a minute is acceptable for a measurement that moves weekly.
 */

type Entry = { at: number; value: unknown };
const store = new Map<string, Entry>();
const TTL_MS = 60_000;

export async function cachedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value as T;
  const value = await load();
  store.set(key, { at: now, value });
  // Keep the cache from growing without bound.
  if (store.size > 200) {
    for (const [name, entry] of store) if (now - entry.at >= TTL_MS) store.delete(name);
  }
  return value;
}
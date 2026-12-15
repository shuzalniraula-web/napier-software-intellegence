/**
 * Issues page-0 cache — same pattern as org-cache: one fetch per workspace
 * per minute, shared across tab mounts, failures never cached. Only the
 * first page is cached (reset loads); "load more" always fetches live.
 * The Issues Refresh button clears it.
 */

type Entry = { at: number; promise: Promise<unknown> };

const cache = new Map<string, Entry>();

export function fetchIssuesPage0Cached<T>(
  workspaceId: string,
  fetcher: () => Promise<T>,
  ttlMs = 60_000,
): Promise<T> {
  const key = `${workspaceId}:0`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise as Promise<T>;
  const promise = fetcher().catch((cause) => {
    cache.delete(key);
    throw cause;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

export function clearIssuesCache(workspaceId?: string): void {
  if (workspaceId) cache.delete(`${workspaceId}:0`);
  else cache.clear();
}

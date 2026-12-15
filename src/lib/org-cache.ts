/**
 * Org payload cache — one fetch per workspace per minute, shared by every
 * tab that needs it (Company, Issues, Activity all read /org).
 *
 * The org route is the heaviest read in the team workspace (snapshots,
 * live PRs, timelines, lessons, Rust verdicts). Fetching it independently
 * in three components on every tab switch was the main source of the
 * workspace feeling slow. This cache deduplicates concurrent calls and
 * serves fresh-enough data instantly; Refresh buttons clear it.
 */

type Entry = { at: number; promise: Promise<unknown> };

const cache = new Map<string, Entry>();

export function fetchOrgCached<T>(
  workspaceId: string,
  fetcher: () => Promise<T | null>,
  ttlMs = 60_000,
): Promise<T | null> {
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise as Promise<T | null>;
  const promise = fetcher()
    .then((value) => {
      // Only keep successful payloads; failures may retry immediately.
      if (value === null) cache.delete(workspaceId);
      return value;
    })
    .catch((cause) => {
      cache.delete(workspaceId);
      throw cause;
    });
  cache.set(workspaceId, { at: Date.now(), promise });
  return promise;
}

export function clearOrgCache(workspaceId?: string): void {
  if (workspaceId) cache.delete(workspaceId);
  else cache.clear();
}

/**
 * Warms the org cache right after the workspace shell loads, so the first
 * tab click (Company/Issues/Activity) is a cache hit instead of a fresh
 * heavy fetch. Fail-soft: returns null on any failure.
 */
export function fetchOrgPayload(workspaceId: string): Promise<unknown> {
  return fetchOrgCached(workspaceId, async () => {
    const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    return (await response.json().catch(() => null)) as unknown;
  });
}

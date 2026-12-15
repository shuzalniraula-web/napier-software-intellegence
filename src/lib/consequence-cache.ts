import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

/**
 * Consequence payload cache — one fetch per workspace per minute, shared by
 * Company (memory numbers), Consequence Memory, and The Scorecard. The
 * ledger aggregation behind /consequence is the second-heaviest read in the
 * workspace; fetching it fresh on every tab mount made tab switches feel
 * slow. Failures are never cached; the Retry button clears the entry.
 */

const cache = new Map<string, { at: number; promise: Promise<unknown> }>();

export async function fetchConsequenceCached(
  workspaceId: string,
  ttlMs = 60_000,
): Promise<unknown> {
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = (async () => {
    const response = await fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence`,
      { signal: AbortSignal.timeout(15_000) },
    );
    const raw = await readJsonSafe(response);
    if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
    if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
    return raw;
  })().catch((cause) => {
    cache.delete(workspaceId);
    throw cause;
  });
  cache.set(workspaceId, { at: Date.now(), promise });
  return promise;
}

export function clearConsequenceCache(workspaceId?: string): void {
  if (workspaceId) cache.delete(workspaceId);
  else cache.clear();
}

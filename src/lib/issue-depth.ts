/**
 * Live-row enrichment for issue depth.
 *
 * The depth computation itself lives in Rust (`napier-core::depth`,
 * served at POST /depth) — this module keeps only the small TypeScript
 * glue that gives live GitHub rows the file evidence they arrive
 * without, so the Rust engine receives rows it can compute depth for.
 * No depth verdict is computed here anymore.
 */

/**
 * Gives live GitHub rows the file evidence they arrive without.
 *
 * Live rows (read straight from GitHub after connecting) carry no likely
 * files, so depth computed from them would be empty. Enrichment is honest
 * matching against stored data only, in order:
 *  1. same issue id in the snapshot problems → reuse its likely files
 *     (and its evidence when the live row has none);
 *  2. otherwise the first analyzed file whose basename stem is named in
 *     the issue title/body — the same keyword evidence the live-state
 *     tracker uses, never a guess beyond the text GitHub returned.
 * Rows with no match keep their empty likelyFiles and depth says so.
 */
export function enrichLiveIssueFiles<
  T extends { id: string; title: string; likelyFiles: string[]; evidence: string },
>(
  live: T[],
  snapshotIssues: Array<{ id: string; likelyFiles?: string[]; evidence?: string }>,
  analyzedFiles: Array<{ path: string }> | undefined,
): T[] {
  if (!live.length) return live;
  const byId = new Map(snapshotIssues.map((issue) => [issue.id, issue]));
  return live.map((issue) => {
    if (issue.likelyFiles.length) return issue;
    const snapshotHit = byId.get(issue.id);
    if (snapshotHit?.likelyFiles?.length) {
      return {
        ...issue,
        likelyFiles: snapshotHit.likelyFiles,
        evidence: issue.evidence || snapshotHit.evidence || issue.evidence,
      };
    }
    const haystack = `${issue.title} ${issue.evidence}`.toLowerCase();
    const hit = (analyzedFiles ?? []).find((file) => {
      const stem =
        file.path
          .split("/")
          .pop()
          ?.replace(/\.[^.]+$/, "") ?? "";
      return stem.length > 3 && haystack.includes(stem.toLowerCase());
    });
    return hit ? { ...issue, likelyFiles: [hit.path] } : issue;
  });
}

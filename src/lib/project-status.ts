/**
 * Zero-manual-entry project status.
 *
 * Nobody updates a card by hand. Status is derived, deterministically, from
 * the same signal stream the Activity feed already reads — GitHub commits
 * and pull requests, Gmail/Jira/Slack feedback, deploys — plus the org
 * objects (open root-cause threads, pending merge bundles). If a source
 * hasn't synced, its count is simply absent from the feed: nothing here is
 * estimated, and an empty window reads as zero, never as a guess.
 */

export type StatusSignal = {
  source: string;
  sourceId?: string | null;
  repositoryFullName?: string | null;
  path?: string | null;
  severity?: string | null;
  occurredAt: string;
  payload?: Record<string, unknown> | null;
};

export type ProjectStatus = {
  /** GitHub signals in the last 7 days (commits, PRs, issues, CI) */
  shippedLast7Days: number;
  /** customer-feedback signals (Gmail, Jira, Slack) in the feed window */
  feedbackSignals: number;
  /** warning/error/critical signals needing attention */
  attentionSignals: number;
  /** open root-cause threads (from the org object) */
  openThreads: number;
  /** pending merge bundles (from the org object) */
  pendingBundles: number;
  /** most recent signal time in the feed, or null */
  lastActivityAt: string | null;
  /** top touched areas by signal count */
  topAreas: Array<{ area: string; count: number }>;
};

const FEEDBACK_SOURCES = new Set(["gmail", "jira", "slack"]);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function areaOf(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.replace(/\\/g, "/").split("/");
  const meaningful = parts.filter((p) => p && p !== "src" && p !== "app");
  return meaningful[0]?.replace(/\.[^.]+$/, "") ?? null;
}

export function deriveProjectStatus(input: {
  signals: StatusSignal[];
  openThreads: number;
  pendingBundles: number;
  now?: Date;
}): ProjectStatus {
  const now = input.now ?? new Date();
  const weekStart = now.getTime() - WEEK_MS;

  let shippedLast7Days = 0;
  let feedbackSignals = 0;
  let attentionSignals = 0;
  let lastActivityAt: string | null = null;
  const areas = new Map<string, number>();

  for (const signal of input.signals) {
    const at = Date.parse(signal.occurredAt);
    if (Number.isFinite(at)) {
      if (!lastActivityAt || at > Date.parse(lastActivityAt)) lastActivityAt = signal.occurredAt;
      if (at >= weekStart && signal.source === "github") shippedLast7Days += 1;
    }
    if (FEEDBACK_SOURCES.has(signal.source)) feedbackSignals += 1;
    if (
      signal.severity === "warning" ||
      signal.severity === "error" ||
      signal.severity === "critical"
    )
      attentionSignals += 1;
    const area = areaOf(signal.path);
    if (area) areas.set(area, (areas.get(area) ?? 0) + 1);
  }

  return {
    shippedLast7Days,
    feedbackSignals,
    attentionSignals,
    openThreads: input.openThreads,
    pendingBundles: input.pendingBundles,
    lastActivityAt,
    topAreas: [...areas.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 4)
      .map(([area, count]) => ({ area, count })),
  };
}

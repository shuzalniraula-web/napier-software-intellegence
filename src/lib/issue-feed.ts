/**
 * Universal issue-feed hygiene (repo-agnostic, no LLM, no hardcoded repo names).
 *
 * One identity: (tenant_id, repo_full_name, source_kind, external_id).
 * Noise is classified from universal metadata only (PR/closed/bot account).
 */

export type IssueSourceKind = "github_issue" | "github_pull_request";

export type NormalizedIssue = {
  tenant_id: string;
  repository_full_name: string;
  source_kind: IssueSourceKind;
  external_id: string;
  issue_number: string;
  title: string;
  body: string;
  state: "open" | "closed" | "unknown";
  url: string;
  issue_updated_at: string;
  created_at: string;
  labels: string[];
  author_login: string;
  author_type: string;
  is_pull_request: boolean;
  comments: number;
  touchedPaths: string[];
  evidence: string;
};

export type IssueNoiseReason = "pull_request" | "closed" | "bot_author" | "duplicate";

export type IssueClassification = {
  key: string;
  included: boolean;
  reasons: IssueNoiseReason[];
};

const BOT_LOGIN_RE = /\[bot\]$/i;
const BOT_TYPE_RE = /^(bot)$/i;

export function normalizeState(value: unknown): "open" | "closed" | "unknown" {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (v === "open") return "open";
  if (v === "closed") return "closed";
  return "unknown";
}

export function isBotAuthor(login: unknown, authorType?: unknown): boolean {
  const name = typeof login === "string" ? login.trim() : "";
  const type = typeof authorType === "string" ? authorType.trim() : "";
  return BOT_LOGIN_RE.test(name) || BOT_TYPE_RE.test(type);
}

export function issueSourceKind(isPullRequest: boolean): IssueSourceKind {
  return isPullRequest ? "github_pull_request" : "github_issue";
}

export function issueIdentity(input: {
  tenant_id: string;
  repository_full_name: string;
  source_kind: IssueSourceKind;
  external_id: string;
}): string {
  return [
    input.tenant_id,
    input.repository_full_name.toLowerCase(),
    input.source_kind,
    input.external_id,
  ].join("|");
}

export function classifyIssueNoise(issue: {
  is_pull_request: boolean;
  state: "open" | "closed" | "unknown";
  author_login: string;
  author_type?: string;
}, opts?: { includePullRequests?: boolean; includeClosed?: boolean; includeBots?: boolean }): IssueNoiseReason[] {
  const reasons: IssueNoiseReason[] = [];
  if (issue.is_pull_request && !opts?.includePullRequests) reasons.push("pull_request");
  if (issue.state === "closed" && !opts?.includeClosed) reasons.push("closed");
  if (isBotAuthor(issue.author_login, issue.author_type) && !opts?.includeBots) reasons.push("bot_author");
  return reasons;
}

export function dedupeIssues<T extends {
  tenant_id: string;
  repository_full_name: string;
  source_kind: IssueSourceKind;
  external_id: string;
  issue_updated_at: string;
  state: "open" | "closed" | "unknown";
  touchedPaths?: string[];
  body?: string;
}>(items: T[]): { issues: T[]; duplicatesDropped: number } {
  const byKey = new Map<string, T>();
  let duplicatesDropped = 0;
  for (const item of items) {
    const key = issueIdentity(item);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    duplicatesDropped += 1;
    // Prefer the fresher row; on a tie prefer the one with more evidence.
    const newer = item.issue_updated_at.localeCompare(existing.issue_updated_at);
    const itemEvidence = (item.touchedPaths?.length ?? 0) + (item.body ? 1 : 0);
    const existingEvidence = (existing.touchedPaths?.length ?? 0) + (existing.body ? 1 : 0);
    if (newer > 0 || (newer === 0 && itemEvidence > existingEvidence)) {
      byKey.set(key, item);
    }
  }
  return { issues: [...byKey.values()], duplicatesDropped };
}

export function buildIssueFeed<T extends {
  tenant_id: string;
  repository_full_name: string;
  source_kind: IssueSourceKind;
  external_id: string;
  issue_updated_at: string;
  state: "open" | "closed" | "unknown";
  author_login: string;
  author_type?: string;
  is_pull_request: boolean;
  touchedPaths?: string[];
  body?: string;
}>(items: T[], opts?: { includePullRequests?: boolean; includeClosed?: boolean; includeBots?: boolean; limit?: number }) {
  const { issues: deduped, duplicatesDropped } = dedupeIssues(items);
  const classified = deduped.map((issue) => {
    const reasons = classifyIssueNoise(issue, opts);
    return { issue, key: issueIdentity(issue), included: reasons.length === 0, reasons };
  });
  const included = classified.filter((c) => c.included).map((c) => c.issue);
  included.sort((a, b) => b.issue_updated_at.localeCompare(a.issue_updated_at) || b.external_id.localeCompare(a.external_id));
  const limited = typeof opts?.limit === "number" ? included.slice(0, opts.limit) : included;
  const openCount = included.filter((i) => i.state === "open").length;
  return {
    issues: limited,
    totalIncluded: included.length,
    openCount,
    duplicatesDropped,
    excluded: classified.length - included.length,
  };
}

export function hasLinkedTraceEvidence(input: {
  linkedCommitShas?: string[];
  linkedPullNumbers?: string[];
  ciRunIds?: string[];
  evidence?: string | null;
}): boolean {
  if ((input.linkedCommitShas?.length ?? 0) > 0) return true;
  if ((input.linkedPullNumbers?.length ?? 0) > 0) return true;
  if ((input.ciRunIds?.length ?? 0) > 0) return true;
  return false;
}

export function causalWhyText(input: {
  verified: boolean;
  linkedCommitShas?: string[];
  linkedPullNumbers?: string[];
  ciRunIds?: string[];
  fallback?: string | null;
}): string {
  if (input.verified) {
    const refs = [
      ...(input.linkedCommitShas ?? []).slice(0, 2).map((s) => `commit ${s.slice(0, 7)}`),
      ...(input.linkedPullNumbers ?? []).slice(0, 2).map((n) => `PR #${n}`),
      ...(input.ciRunIds ?? []).slice(0, 1).map((id) => `CI run ${id}`),
    ];
    const refText = refs.length ? ` Linked trace: ${refs.join(", ")}.` : "";
    return `${input.fallback?.trim() || "Linked code/CI evidence is attached."}${refText}`;
  }
  return "Unverified — no linked commit/CI trace yet.";
}

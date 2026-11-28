import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { scopeSnapshotToNode } from "@/lib/node-evidence";

/**
 * Institutional memory for one node. Unlike a saved-chat "memory", every
 * entry here is a real repository fact: who shaped this code, which decision
 * introduced it, what broke afterwards, and whether it was corrected.
 */

export type MemoryEntry = {
  id: string;
  kind: "origin" | "decision" | "change" | "fix" | "revert" | "outcome" | "answer";
  title: string;
  detail: string;
  actor: string | null;
  at: string;
  url: string | null;
  strength: "proven" | "supporting";
};

export type NodeMemory = {
  depth: "strong" | "building" | "thin";
  score: number;
  counts: {
    commits: number;
    pullRequests: number;
    issues: number;
    reverts: number;
    fixes: number;
    decisions: number;
    answers: number;
    people: number;
    days: number;
  };
  people: { actor: string; count: number }[];
  entries: MemoryEntry[];
};

function iso(value: unknown) {
  return typeof value === "string" && value ? value : "1970-01-01T00:00:00Z";
}

/**
 * Builds a node's memory timeline from the connected repository only.
 * No inference is presented as fact: missing history stays missing.
 */
export function buildNodeMemory(args: {
  node: GraphNode;
  snapshot: RepositorySnapshot | null;
  answers: { question: string; createdAt: number; pillar: string }[];
}): NodeMemory {
  const snapshot = args.snapshot;
  if (!snapshot) {
    return {
      depth: "thin",
      score: 0,
      counts: {
        commits: 0,
        pullRequests: 0,
        issues: 0,
        reverts: 0,
        fixes: 0,
        decisions: 0,
        answers: args.answers.length,
        people: 0,
        days: 0,
      },
      people: [],
      entries: [],
    };
  }

  const scoped = scopeSnapshotToNode(snapshot, args.node);
  const base = snapshot.repository?.html_url?.replace(/\/$/, "") ?? "";
  const commits = scoped.history?.commits ?? [];
  const pulls = scoped.history?.pullRequests ?? [];
  const issues = scoped.issues ?? [];
  const byDate = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);

  const chronological = [...commits].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const oldest = chronological[0];
  const newest = chronological.at(-1);
  const days = oldest && newest ? Math.max(1, Math.ceil((Date.parse(newest.date) - Date.parse(oldest.date)) / 86_400_000)) : 0;

  const entries: MemoryEntry[] = [];

  if (oldest) {
    entries.push({
      id: "origin",
      kind: "origin",
      title: `First recorded change: ${oldest.message.split("\n")[0] ?? oldest.message}`,
      detail: `Origin in captured GitHub history · ${oldest.date.slice(0, 10)}`,
      actor: oldest.author,
      at: oldest.date,
      url: base ? `${base}/commit/${oldest.sha}` : null,
      strength: "proven",
    });
  }

  for (const pull of pulls) {
    const isDecision = /\badr\b|decid|decision|design|\brfc\b/i.test(pull.title);
    const merged = pull.state === "merged" || Boolean(pull.mergedAt);
    if (!isDecision && !merged) continue;
    entries.push({
      id: `pr-${pull.number}`,
      kind: isDecision ? "decision" : "outcome",
      title: pull.title,
      detail: isDecision
        ? `Decision recorded in PR #${pull.number}${merged ? " · merged" : ` · ${pull.state}`}`
        : `Merged ${pull.mergedAt?.slice(0, 10) ?? ""} · PR #${pull.number}`,
      actor: pull.author,
      at: pull.mergedAt ?? iso(pull.mergedAt),
      url: base ? `${base}/pull/${pull.number}` : null,
      strength: "proven",
    });
  }

  for (const commit of commits) {
    const revert = /revert/i.test(commit.message);
    const fix = /fix|bug|patch/i.test(commit.message);
    if (!revert && !fix) continue;
    entries.push({
      id: `commit-${commit.sha}`,
      kind: revert ? "revert" : "fix",
      title: commit.message.split("\n")[0] ?? commit.message,
      detail: `${revert ? "Revert" : "Fix"} in this path · ${commit.date.slice(0, 10)}`,
      actor: commit.author,
      at: commit.date,
      url: base ? `${base}/commit/${commit.sha}` : null,
      strength: "proven",
    });
  }

  for (const answer of args.answers.slice(0, 6)) {
    entries.push({
      id: `answer-${answer.createdAt}`,
      kind: "answer",
      title: answer.question,
      detail: `Answered with evidence · ${answer.pillar}`,
      actor: null,
      at: new Date(answer.createdAt).toISOString(),
      url: null,
      strength: "supporting",
    });
  }

  const reverts = entries.filter((entry) => entry.kind === "revert").length;
  const fixes = entries.filter((entry) => entry.kind === "fix").length;
  const decisions = entries.filter((entry) => entry.kind === "decision").length;
  const authors = new Map<string, number>();
  for (const commit of commits) authors.set(commit.author, (authors.get(commit.author) ?? 0) + 1);
  const people = [...authors.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([actor, count]) => ({ actor, count }));

  const score = Math.min(
    100,
    commits.length * 3 +
      pulls.length * 4 +
      issues.length * 2 +
      reverts * 6 +
      fixes * 4 +
      decisions * 7 +
      args.answers.length * 3 +
      people.length * 2,
  );

  return {
    depth: score >= 60 ? "strong" : score >= 25 ? "building" : "thin",
    score,
    counts: {
      commits: commits.length,
      pullRequests: pulls.length,
      issues: issues.length,
      reverts,
      fixes,
      decisions,
      answers: args.answers.length,
      people: people.length,
      days,
    },
    people,
    entries: entries.sort((a, b) => byDate(a, b)).slice(0, 14),
  };
}

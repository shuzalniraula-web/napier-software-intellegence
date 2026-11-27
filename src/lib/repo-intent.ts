import type { RepositorySnapshot } from "@/lib/repository-graph";
import { buildIntentBrief, type BriefQuestion, type BriefSignal, type IntentBrief } from "@/lib/workspace-intent";

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/**
 * Maps a single repository snapshot into the same intent engine the team
 * workspace uses. No server call is needed — the connected snapshot already
 * contains the history and issues that matter.
 */
export function buildRepoIntentBrief(args: {
  snapshot: RepositorySnapshot | null;
  questions: BriefQuestion[];
  role: string;
  perspectiveId: string;
  perspectiveName: string;
  perspectiveFocus: string;
  now?: number;
}): IntentBrief {
  const now = args.now ?? Date.now();
  const signals: BriefSignal[] = [];

  for (const commit of args.snapshot?.history?.commits ?? []) {
    const files = commit.files ?? [];
    signals.push({
      id: `commit-${commit.sha}`,
      source: "github",
      severity: /revert/i.test(commit.message)
        ? "critical"
        : /fix|bug|patch/i.test(commit.message)
          ? "warning"
          : "info",
      title: commit.message.split("\n")[0] ?? commit.message,
      summary: `${files.length} file${files.length === 1 ? "" : "s"} changed`,
      repository_full_name: args.snapshot?.repository?.full_name ?? null,
      path: files[0] ?? null,
      actor: commit.author,
      occurred_at: commit.date,
    });
  }

  for (const pull of args.snapshot?.history?.pullRequests ?? []) {
    const files = pull.files ?? [];
    signals.push({
      id: `pull-${pull.number}`,
      source: "github",
      severity: pull.state === "merged" ? "info" : "warning",
      title: pull.title,
      summary: `PR #${pull.number} · ${pull.state} · ${files.length} file${files.length === 1 ? "" : "s"}`,
      repository_full_name: args.snapshot?.repository?.full_name ?? null,
      path: files[0] ?? null,
      actor: pull.author,
      occurred_at: pull.mergedAt ?? new Date(now).toISOString(),
    });
  }

  for (const [index, issue] of (args.snapshot?.issues ?? []).entries()) {
    const record = issue as Record<string, unknown>;
    const title = stringValue(record["title"]);
    if (!title) continue;
    signals.push({
      id: `issue-${index}`,
      source: "github",
      severity: /bug|fail|error|critical/i.test(title) ? "warning" : "info",
      title,
      summary: stringValue(record["body"]).slice(0, 200),
      repository_full_name: args.snapshot?.repository?.full_name ?? null,
      path: null,
      actor: stringValue(record["actor"]) || null,
      occurred_at:
        stringValue(record["updated_at"]) ||
        stringValue(record["created_at"]) ||
        new Date(now).toISOString(),
    });
  }

  return buildIntentBrief({
    signals,
    questions: args.questions,
    role: args.role,
    perspectiveId: args.perspectiveId,
    perspectiveName: args.perspectiveName,
    perspectiveFocus: args.perspectiveFocus,
    now,
    limit: 3,
  });
}

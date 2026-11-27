import { intentTopics } from "@/lib/workspace-intent";

/**
 * Silent prioritisation. Nothing new is shown — the issues a user is most
 * likely to care about simply move to the top, based on severity, open state,
 * and topics from questions they actually asked.
 */

type IssueLike = {
  title: string;
  summary?: string | null;
  evidence?: string | null;
  likelyFiles?: string[] | null;
  state?: string | null;
  severity?: string | null;
};

export function issuePriority<T extends IssueLike>(issue: T, topics: string[]) {
  const text = [issue.title, issue.summary, issue.evidence, ...(issue.likelyFiles ?? [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const matches = topics.filter((topic) => text.includes(topic)).length;
  const severity =
    /critical|error|blocker/i.test(issue.severity ?? "")
      ? 4
      : /warning|high|medium/i.test(issue.severity ?? "")
        ? 2
        : 0;
  const open = issue.state && !/closed|merged|done|resolved/i.test(issue.state) ? 2 : 0;
  return severity + open + Math.min(6, matches * 3);
}

export function rankIssues<T extends IssueLike>(
  issues: T[],
  questions: { question: string }[],
): T[] {
  const topics = intentTopics(questions);
  return [...issues].sort((a, b) => issuePriority(b, topics) - issuePriority(a, topics));
}

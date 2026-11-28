/**
 * Intent engine. It infers what a person is likely trying to understand from
 * three things they already generated: their role, the questions they asked
 * before, and the signals arriving now. No question is required.
 *
 * Every item it promotes is backed by a real signal. It never claims an
 * intention the user did not express or invent an outcome.
 */

export type BriefSignal = {
  id: string;
  source: string;
  severity: string;
  title: string;
  summary: string;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  occurred_at: string;
  kind?: string | undefined;
};

export type BriefQuestion = { question: string; created_at: string };

export type BriefItem = {
  id: string;
  title: string;
  detail: string;
  why: string;
  source: string;
  repository: string | null;
  path: string | null;
  severity: string;
  at: string;
  score: number;
};

export type IntentBrief = {
  role: string;
  perspective: string;
  focus: string;
  topics: string[];
  questionsRead: number;
  signalsRead: number;
  items: BriefItem[];
  generatedAt: string;
};

function terms(query: string) {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length > 3)
        .slice(0, 12),
    ),
  ];
}

/** Topics a user has actually asked about — the basis of silent prioritisation. */
export function intentTopics(questions: { question: string }[]) {
  return [...new Set(questions.slice(0, 20).flatMap((item) => terms(item.question)))].slice(0, 8);
}

const EXEC_LENSES = new Set(["ceo", "cto", "chief_engineer", "vp_engineering", "engineering_director"]);

function severityScore(severity: string) {
  if (severity === "critical") return 5;
  if (severity === "error") return 4;
  if (severity === "warning") return 2;
  return 1;
}

function sourceScore(source: string) {
  if (source === "deploy") return 3;
  if (source === "github") return 2;
  if (source === "jira") return 1;
  return 0;
}

function recencyScore(at: string, now: number) {
  const hours = (now - Date.parse(at)) / 3_600_000;
  if (!Number.isFinite(hours) || hours < 0) return 0;
  if (hours < 12) return 3;
  if (hours < 48) return 2;
  if (hours < 168) return 1;
  return 0;
}

/**
 * Rank live signals against the viewer's demonstrated intent.
 * Pure so it can be tested without a database or a provider.
 */
export function buildIntentBrief(args: {
  signals: BriefSignal[];
  questions: BriefQuestion[];
  role: string;
  perspectiveId: string;
  perspectiveName: string;
  perspectiveFocus: string;
  now?: number;
  limit?: number;
}): IntentBrief {
  const now = args.now ?? Date.now();
  const questions = args.questions.slice(0, 20);
  const topics = [...new Set(questions.flatMap((item) => terms(item.question)))].slice(0, 8);
  const exec = EXEC_LENSES.has(args.perspectiveId);

  const ranked = args.signals
    // Answers are memory, not new events — never feed them back as intent.
    .filter((signal) => signal.kind !== "answer")
    .map((signal) => {
      const text = `${signal.title} ${signal.summary} ${signal.actor ?? ""} ${signal.repository_full_name ?? ""} ${signal.path ?? ""}`.toLowerCase();
      const matched = topics.filter((topic) => text.includes(topic));
      const matchedQuestion = questions.find((item) =>
        terms(item.question).some((topic) => text.includes(topic)),
      );
      const score =
        severityScore(signal.severity) +
        sourceScore(signal.source) +
        recencyScore(signal.occurred_at, now) +
        Math.min(6, matched.length * 2) +
        (exec ? (signal.severity === "critical" || signal.source === "deploy" ? 2 : 0) : 0) +
        (signal.source === "github" ? 1 : 0);

      const why = matchedQuestion
        ? `Matches what you asked before: “${matchedQuestion.question.slice(0, 90)}”`
        : exec
          ? `${args.perspectiveName} lens · ${args.perspectiveFocus}`
          : `Recent ${signal.source} activity in your workspace.`;

      return {
        id: "",
        title: signal.title,
        detail: signal.summary,
        why,
        source: signal.source,
        repository: signal.repository_full_name,
        path: signal.path,
        severity: signal.severity,
        at: signal.occurred_at,
        score,
        matched: matched.length,
      };
    })
    .filter((item) => item.score >= 4)
    .sort((a, b) => b.score - a.score || Date.parse(b.at) - Date.parse(a.at))
    .slice(0, args.limit ?? 5);

  return {
    role: args.role,
    perspective: args.perspectiveName,
    focus: args.perspectiveFocus,
    topics,
    questionsRead: questions.length,
    signalsRead: args.signals.length,
    items: ranked.map((item, index) => ({
      id: `S${index + 1}`,
      title: item.title,
      detail: item.detail,
      why: item.why,
      source: item.source,
      repository: item.repository,
      path: item.path,
      severity: item.severity,
      at: item.at,
      score: item.score,
    })),
    generatedAt: new Date(now).toISOString(),
  };
}

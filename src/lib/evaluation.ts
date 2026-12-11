import {
  joinOutcomes,
  ledgerAccuracy,
  outcomeBreak,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";

/** Measures the EEV loop from events Napier already emits. No invented numbers. */

export type EvalEvent = {
  event: string;
  at: string;
  sessionId?: string | null;
  props: Record<string, unknown>;
};

export type EvaluationReport = {
  windowDays: number;
  events: number;
  changesReviewed: number;
  outcomes: number;
  resolved: number;
  accuracy: number | null;
  breaks: number;
  risksCaught: number;
  medianTimeToRiskMs: number | null;
  creditsSaved: number;
  runsMeasured: number;
  coverage: "measured" | "insufficient";
  score: number | null;
  /** The three operational numbers: consulted, guard accuracy, memory effect. */
  operations: OperationsNumbers;
};

/**
 * The three numbers that say whether Napier is actually operating inside the
 * team's workflow. Every one is measured from stored events. Where the data
 * cannot support a number, `coverage` says so and `value` stays null instead
 * of a friendly invention.
 */
export type OperationsNumbers = {
  /** Did a change consult Napier before it landed? Measured against real pushes. */
  consulted: {
    pushes: number;
    consulted: number;
    value: number | null;
    coverage: "measured" | "insufficient";
  };
  /** Was the guard right about what CI went on to say? */
  guard: {
    resolved: number;
    correct: number;
    value: number | null;
    coverage: "measured" | "insufficient";
  };
  /** Did a path with recorded memory break less often than one without? */
  memory: {
    withMemory: { resolved: number; breaks: number; breakRate: number | null };
    withoutMemory: { resolved: number; breaks: number; breakRate: number | null };
    value: number | null;
    coverage: "measured" | "insufficient";
  };
  /** How often the closed loop actually closed. */
  loop: {
    outcomes: number;
    retuned: number;
    inherited: number;
    lastOutcomeAt: string | null;
    lastRetunedAt: string | null;
    lastInheritedAt: string | null;
  };
};

function coverageFor(count: number, floor = 3): "measured" | "insufficient" {
  return count >= floor ? "measured" : "insufficient";
}

function percent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : null;
}

function outcomePaths(props: Record<string, unknown>): string[] {
  return Array.isArray(props["paths"]) ? (props["paths"] as unknown[]).filter(
    (item): item is string => typeof item === "string",
  ) : [];
}

function pathOf(props: Record<string, unknown>): string | null {
  return typeof props["path"] === "string" ? props["path"] : null;
}

function refOf(props: Record<string, unknown>): string | null {
  return typeof props["ref"] === "string" ? props["ref"] : null;
}

/** A pushed commit is the unit of real change: no Napier involvement required. */
function isPushOutcome(event: EvalEvent): boolean {
  const type = String(event.props["eventType"] ?? event.props["event"] ?? "");
  return event.event === "change_outcome" && type === "push";
}

/**
 * A review only counts for a push if it happened before the push and close
 * enough in time to plausibly be about the same change. A stale review on the
 * same file is not evidence of consultation, so it is not counted.
 */
const REVIEW_WINDOW_MS = 72 * 3_600_000;

function reviewedBefore(reviewAt: string, pushAt: string) {
  const delta = Date.parse(pushAt) - Date.parse(reviewAt);
  return delta >= 0 && delta <= REVIEW_WINDOW_MS;
}

function latestAt(events: EvalEvent[]): string | null {
  let latest: string | null = null;
  for (const item of events) {
    if (latest === null || Date.parse(item.at) > Date.parse(latest)) latest = item.at;
  }
  return latest;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function evaluateEvents(
  events: EvalEvent[],
  windowDays = 30,
  now = Date.now(),
  memoryPaths: ReadonlySet<string> = new Set<string>(),
): EvaluationReport {
  const cutoff = now - windowDays * 86_400_000;
  const inWindow = events.filter((item) => Date.parse(item.at) >= cutoff && Date.parse(item.at) <= now);

  const predictions = inWindow
    .filter((item) => item.event === "change_reviewed")
    .map((item) => ({ at: item.at, props: item.props as unknown as PredictionProps }));
  const outcomes = inWindow
    .filter((item) => item.event === "change_outcome")
    .map((item) => ({ at: item.at, props: item.props as unknown as OutcomeProps }));
  const joined = joinOutcomes(predictions, outcomes);
  const accuracy = ledgerAccuracy(joined);

  const risksCaught = inWindow.filter((item) => item.event === "risk_caught").length;
  const breaks = inWindow.filter((item) => {
    const props = item.props as Record<string, unknown>;
    return (
      item.event === "change_outcome" &&
      outcomeBreak({
        repository: typeof props["repository"] === "string" ? props["repository"] : "",
        severity: typeof props["severity"] === "string" ? props["severity"] : "",
        eventType: typeof props["eventType"] === "string" ? props["eventType"] : "",
        summary: typeof props["summary"] === "string" ? props["summary"] : "",
      }) === true
    );
  }).length;

  const bySession = new Map<string, EvalEvent[]>();
  for (const item of inWindow) {
    const session = item.sessionId ?? "anonymous";
    bySession.set(session, [...(bySession.get(session) ?? []), item]);
  }
  const times: number[] = [];
  for (const session of bySession.values()) {
    const start = session.find((item) => item.event === "before_change_opened" || item.event === "app_opened");
    if (!start) continue;
    const risk = session.find(
      (item) =>
        Date.parse(item.at) >= Date.parse(start.at) &&
        (item.event === "risk_caught" ||
          (item.event === "change_reviewed" &&
            ["risk", "breaking"].includes(String(item.props["verdict"])))),
    );
    if (risk) times.push(Date.parse(risk.at) - Date.parse(start.at));
  }

  let creditsSaved = 0;
  let runsMeasured = 0;
  for (const item of inWindow.filter((entry) => entry.event === "agent_run_started")) {
    const agents = number(item.props["agents"]);
    const mode = String(item.props["mode"] ?? "");
    if (agents > 1 && mode === "economy") {
      creditsSaved += agents - 1;
      runsMeasured += 1;
    }
  }

  const measured = inWindow.length > 0 && (accuracy.resolved > 0 || risksCaught > 0 || runsMeasured > 0);
  const timeScore = median(times) === null ? 0 : Math.max(0, 100 - Math.round((median(times)! / 60_000) * 10));
  const score = measured
    ? Math.min(
        100,
        Math.round(
          (accuracy.accuracy ?? 0) * 0.4 +
            Math.min(30, risksCaught * 3) +
            Math.min(20, timeScore * 0.2) +
            Math.min(10, runsMeasured * 2),
        ),
      )
    : null;

  // --- Number 1: of the changes that really landed, how many consulted Napier?
  // A review counts for a push when it covered the same commit sha, or the same
  // file(s) in that repository. Repositories with no webhook connected have no
  // pushes at all, so the number is reported as not measured rather than 0.
  const pushes = inWindow.filter(isPushOutcome);
  const consultedPushes = pushes.filter((push) => {
    const pushRef = refOf(push.props);
    const pushPaths = outcomePaths(push.props);
    const repository = String(push.props["repository"] ?? "");
    return predictions.some((prediction) => {
      const props = prediction.props as unknown as Record<string, unknown>;
      if (repository && String(props["repository"] ?? "") !== repository) return false;
      // Strongest: the same commit was reviewed before it was pushed.
      const reviewRef = refOf(props);
      if (pushRef && reviewRef && pushRef === reviewRef) return true;
      if (!pushPaths.length) return false;
      const reviewPaths = outcomePaths(props);
      const reviewPath = pathOf(props);
      const candidates = reviewPath ? [...reviewPaths, reviewPath] : reviewPaths;
      if (!candidates.some((path) => pushPaths.includes(path))) return false;
      return reviewedBefore(prediction.at, push.at);
    });
  });

  // --- Number 2: was the guard right about what CI went on to say?
  const guardResolved = accuracy.resolved;
  const guardCorrect = accuracy.correct;

  // --- Number 3: did paths with recorded memory break less often than those
  // without? Split only the resolved entries, and only on paths the memory
  // actually covers — an uncovered path is honest "unknown", not "no memory".
  const withMemory = { resolved: 0, breaks: 0 };
  const withoutMemory = { resolved: 0, breaks: 0 };
  for (const entry of joined) {
    if (outcomeBreak(entry.outcome) === null) continue;
    const path = entry.prediction.path;
    const hasMemory = Boolean(path && memoryPaths.has(path));
    const bucket = hasMemory ? withMemory : withoutMemory;
    bucket.resolved += 1;
    if (outcomeBreak(entry.outcome)) bucket.breaks += 1;
  }
  const memoryCovered = withMemory.resolved > 0 && withoutMemory.resolved > 0;
  const withMemoryRate = percent(withMemory.breaks, withMemory.resolved);
  const withoutMemoryRate = percent(withoutMemory.breaks, withoutMemory.resolved);
  const memoryValue =
    memoryCovered && withMemoryRate !== null && withoutMemoryRate !== null
      ? withoutMemoryRate - withMemoryRate
      : null;

  const loop = {
    outcomes: inWindow.filter((item) => item.event === "change_outcome").length,
    retuned: inWindow.filter((item) => item.event === "guard_retuned").length,
    inherited: inWindow.filter((item) => item.event === "lesson_inherited").length,
    lastOutcomeAt: latestAt(inWindow.filter((item) => item.event === "change_outcome")),
    lastRetunedAt: latestAt(inWindow.filter((item) => item.event === "guard_retuned")),
    lastInheritedAt: latestAt(inWindow.filter((item) => item.event === "lesson_inherited")),
  };

  return {
    windowDays,
    events: inWindow.length,
    changesReviewed: predictions.length,
    outcomes: outcomes.length,
    resolved: accuracy.resolved,
    accuracy: accuracy.accuracy,
    breaks,
    risksCaught,
    medianTimeToRiskMs: median(times),
    creditsSaved,
    runsMeasured,
    coverage: measured ? "measured" : "insufficient",
    score,
    operations: {
      consulted: {
        pushes: pushes.length,
        consulted: consultedPushes.length,
        value: percent(consultedPushes.length, pushes.length),
        coverage: pushes.length >= 3 ? "measured" : "insufficient",
      },
      guard: {
        resolved: guardResolved,
        correct: guardCorrect,
        value: guardResolved >= 3 ? accuracy.accuracy : null,
        coverage: coverageFor(guardResolved),
      },
      memory: {
        withMemory: {
          resolved: withMemory.resolved,
          breaks: withMemory.breaks,
          breakRate: percent(withMemory.breaks, withMemory.resolved),
        },
        withoutMemory: {
          resolved: withoutMemory.resolved,
          breaks: withoutMemory.breaks,
          breakRate: percent(withoutMemory.breaks, withoutMemory.resolved),
        },
        value: memoryValue,
        coverage: memoryCovered ? "measured" : "insufficient",
      },
      loop,
    },
  };
}

import {
  joinOutcomes,
  ledgerAccuracy,
  outcomeBreak,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";

/** Measures the EEV loop from events Nykst already emits. No invented numbers. */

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
};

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
  };
}

/** Pure matching and scoring for the consequence ledger. */

export type PredictionProps = {
  repository?: string | undefined;
  path?: string | undefined;
  /** Every file the change touched, when the recorder captured them all. */
  paths?: string[] | undefined;
  verdict?: string | undefined;
  score?: number | undefined;
  teamRepos?: number | undefined;
  reasons?: string[] | undefined;
  /** Stable artifact/draft/PR reference used to resolve the right outcome. */
  ref?: string | undefined;
  /** PR number when the prediction was made for a pull request. */
  prNumber?: number | undefined;
  /** Explicit predicted-break claim (PR gate shape); wins over verdict text. */
  predictedBreak?: boolean | undefined;
  /** Hash of the graph slice this verdict was computed against (newer rows). */
  graphSliceHash?: string | undefined;
  /** Base/head branch the change targets, when recorded. */
  branch?: string | undefined;
  /** Measured webhook-to-verdict latency (ms) when the review recorded it. */
  latencyMs?: number | undefined;
};

export type OutcomeProps = {
  repository?: string | undefined;
  eventType?: string | undefined;
  severity?: string | undefined;
  summary?: string | undefined;
  deliveryId?: string | undefined;
  ref?: string | undefined;
  /** PR the outcome belongs to, when the webhook payload named one. */
  prNumber?: number | undefined;
  /** Branch from the webhook payload, when present (newer rows). */
  branch?: string | undefined;
  /** Run duration from started/completed timestamps, when computable. */
  durationMs?: number | undefined;
  /** Bounded, secret-redacted check output excerpt, when present. */
  logExcerpt?: string | undefined;
  /** Files the outcome's event actually touched. Used for causal path matching. */
  paths?: string[] | undefined;
};

/** Repository slug comparison key — GitHub slugs are case-insensitive. */
export const repoKey = (value: string | undefined | null) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

/** Ref comparison key: trimmed + lowercased (SHAs are case-insensitive hex;
    draft/PR refs keep their exact form after lowercasing). */
export const refKey = (value: string | undefined | null) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

/**
 * Did this prediction claim the change would break something? Covers every
 * vocabulary ever recorded: MCP safe/risk/breaking, PR-gate clear/warn/block,
 * and the explicit predictedBreak flag the gate shape computes.
 */
export function predictedBreakOf(prediction: PredictionProps): boolean {
  if (typeof prediction.predictedBreak === "boolean") return prediction.predictedBreak;
  const verdict = String(prediction.verdict ?? "").toLowerCase();
  return verdict === "breaking" || verdict === "risk" || verdict === "warn" || verdict === "block";
}

/** How confidently an outcome was attributed to a prediction. */
export type Attribution = "exact" | "path" | "repository" | "none";

export type LedgerEntry = {
  at: string;
  prediction: PredictionProps;
  outcome: OutcomeProps | null;
  /** When the matched outcome happened (evidence drill-downs need it). */
  outcomeAt?: string | null;
  /** Ledger session ids, when callers captured them — artifact resolution keys. */
  predictionSessionId?: string | null;
  outcomeSessionId?: string | null;
  attribution: Attribution;
};

const BREAK_EVENTS = new Set(["deployment_status", "workflow_run", "issues"]);
const BREAK_SEVERITIES = new Set(["error", "critical"]);

/** Maps a gate verdict (clear/warn/block) onto the ledger prediction vocabulary. */
export function backfillVerdict(verdict: "clear" | "warn" | "block"): "safe" | "risk" | "breaking" {
  if (verdict === "block") return "breaking";
  if (verdict === "warn") return "risk";
  return "safe";
}

/**
 * What a merged PR's real CI said, from its check runs alone: any failed
 * run → it broke; at least one success and no failures → it held; no
 * completed runs → unknown (no outcome should be recorded).
 */
export function checkRunOutcome(
  runs: Array<{ status?: string | null; conclusion?: string | null }>,
): "break" | "clean" | null {
  let successes = 0;
  for (const run of runs) {
    if (run.status !== "completed") continue;
    if (run.conclusion === "failure") return "break";
    if (run.conclusion === "success" || run.conclusion === "neutral") successes += 1;
  }
  return successes > 0 ? "clean" : null;
}

/** Maps an observed GitHub signal to whether the change actually broke. */
export function outcomeBreak(outcome: OutcomeProps | null): boolean | null {
  if (!outcome) return null;
  if (!outcome.repository) return null;
  if (BREAK_SEVERITIES.has(String(outcome.severity))) return true;
  if (
    BREAK_EVENTS.has(String(outcome.eventType)) &&
    /fail|error|rollback|incident/i.test(outcome.summary ?? "")
  )
    return true;
  if (/success|passed|deployed/i.test(outcome.summary ?? "")) return false;
  return null;
}

/** True when the outcome's changed files overlap the reviewed path. */
export function outcomeTouchesPath(outcome: OutcomeProps | null, path?: string) {
  if (!outcome || !path || !outcome.paths?.length) return false;
  const target = path.replace(/^\/+/, "");
  return outcome.paths.some((file) => {
    const candidate = file.replace(/^\/+/, "");
    if (candidate === target) return true;
    // A change to a parent folder or an import target counts as touching it.
    return (
      target.startsWith(`${candidate.replace(/\/+$/, "")}/`) || candidate.startsWith(`${target}/`)
    );
  });
}

/**
 * Joins predictions to outcomes. Preference order:
 *  1. exact reference match (same draft/PR),
 *  2. causal path match (the outcome's changed files include the reviewed path),
 *  3. closest outcome in the same repository inside the time window.
 * Every entry records which rule matched, so the UI never overstates certainty.
 */
export function joinOutcomes(
  predictions: Array<{ at: string; props: PredictionProps; sessionId?: string | null }>,
  outcomes: Array<{ at: string; props: OutcomeProps; sessionId?: string | null }>,
  windowMs = 72 * 3_600_000,
): LedgerEntry[] {
  return predictions.map((prediction) => {
    const start = Date.parse(prediction.at);
    const candidates = outcomes.filter((outcome) => {
      const time = Date.parse(outcome.at) - start;
      if (time < 0 || time > windowMs) return false;
      if (repoKey(outcome.props.repository) !== repoKey(prediction.props.repository)) return false;
      // If the outcome names the files it touched and none of them is the
      // reviewed path, it is causally unrelated. Counting it would invent a
      // resolution, so it is excluded instead of matched by time.
      if (outcome.props.paths?.length && prediction.props.path)
        return outcomeTouchesPath(outcome.props, prediction.props.path);
      return true;
    });
    const sameRef = candidates.filter(
      (outcome) =>
        Boolean(prediction.props.ref) &&
        refKey(outcome.props.ref) === refKey(prediction.props.ref),
    );
    if (sameRef.length) {
      const match = sameRef.reduce<(typeof sameRef)[number] | undefined>(
        (best, outcome) => (!best || Date.parse(outcome.at) < Date.parse(best.at) ? outcome : best),
        undefined,
      );
      return {
        at: prediction.at,
        prediction: prediction.props,
        outcome: match?.props ?? null,
        outcomeAt: match?.at ?? null,
        predictionSessionId: prediction.sessionId ?? null,
        outcomeSessionId: match?.sessionId ?? null,
        attribution: "exact" as const,
      };
    }
    // Squash merges rewrite the head SHA, so the exact-ref tier misses them;
    // the PR number survives the squash and identifies the change just as
    // strongly. Same-repo + same-PR inside the window is an exact join.
    const samePr = candidates.filter(
      (outcome) =>
        typeof prediction.props.prNumber === "number" &&
        outcome.props.prNumber === prediction.props.prNumber,
    );
    if (samePr.length) {
      const match = samePr.reduce<(typeof samePr)[number] | undefined>(
        (best, outcome) => (!best || Date.parse(outcome.at) < Date.parse(best.at) ? outcome : best),
        undefined,
      );
      return {
        at: prediction.at,
        prediction: prediction.props,
        outcome: match?.props ?? null,
        outcomeAt: match?.at ?? null,
        predictionSessionId: prediction.sessionId ?? null,
        outcomeSessionId: match?.sessionId ?? null,
        attribution: "exact" as const,
      };
    }
    const samePath = candidates.filter(
      (outcome) =>
        outcome.props.paths?.length && outcomeTouchesPath(outcome.props, prediction.props.path),
    );
    if (samePath.length) {
      const match = samePath.reduce<(typeof samePath)[number] | undefined>(
        (best, outcome) => (!best || Date.parse(outcome.at) < Date.parse(best.at) ? outcome : best),
        undefined,
      );
      return {
        at: prediction.at,
        prediction: prediction.props,
        outcome: (match as ({ at: string; props: OutcomeProps } | null) | undefined)?.props ?? null,
        outcomeAt: match?.at ?? null,
        predictionSessionId: prediction.sessionId ?? null,
        outcomeSessionId: match?.sessionId ?? null,
        attribution: "path" as const,
      };
    }
    // Remaining candidates carry no file information, so the closest one in the
    // same repository is the best available match. This is recorded as a
    // weaker "repository" attribution.
    const match = candidates.reduce<(typeof candidates)[number] | undefined>(
      (best, outcome) =>
        !best || Math.abs(Date.parse(outcome.at) - start) < Math.abs(Date.parse(best.at) - start)
          ? outcome
          : best,
      undefined,
    );
    return {
      at: prediction.at,
      prediction: prediction.props,
      outcome: match?.props ?? null,
      outcomeAt: match?.at ?? null,
      predictionSessionId: prediction.sessionId ?? null,
      outcomeSessionId: match?.sessionId ?? null,
      attribution: match ? ("repository" as const) : ("none" as const),
    };
  });
}

/**
 * Accuracy over resolved entries. A prediction only counts as resolved when an
 * outcome was attributed to it — repository-level matching counts, unknown does not.
 */
export function ledgerAccuracy(entries: LedgerEntry[]) {
  const resolved = entries.filter((entry) => outcomeBreak(entry.outcome) !== null);
  let correct = 0;
  for (const entry of resolved) {
    if (predictedBreakOf(entry.prediction) === outcomeBreak(entry.outcome)) correct += 1;
  }
  const exact = resolved.filter((entry) => entry.attribution === "exact").length;
  const causal = resolved.filter((entry) => entry.attribution === "path").length;
  return {
    recorded: entries.length,
    resolved: resolved.length,
    correct,
    accuracy: resolved.length ? Math.round((correct / resolved.length) * 100) : null,
    breaks: resolved.filter((entry) => outcomeBreak(entry.outcome)).length,
    exact,
    causal,
  };
}

export type RepoLedgerRollup = {
  repository: string;
  predictions: number;
  outcomes: number;
  resolved: number;
  caught: number;
  breaks: number;
  unresolved: number;
  lastOutcomeAt: string | null;
  attribution: { exact: number; path: number; repository: number; none: number };
  joined: LedgerEntry[];
};

/**
 * Per-(tenant, repo) rollup: strict repository match (case-insensitive),
 * normalized join, unified predicted-break detection. Rows without a
 * repository are excluded — they cannot be attributed to any tenant's repo.
 * Zero cross-repo leakage by construction: filtering happens before join.
 */
export function repoLedgerRollup(
  predictions: Array<{ at: string; props: PredictionProps }>,
  outcomes: Array<{ at: string; props: OutcomeProps }>,
  repository: string,
  windowMs?: number,
): RepoLedgerRollup {
  const key = repoKey(repository);
  const repoPredictions = predictions.filter((p) => repoKey(p.props.repository) === key);
  const repoOutcomes = outcomes.filter((o) => repoKey(o.props.repository) === key);
  const joined = joinOutcomes(repoPredictions, repoOutcomes, windowMs);
  const resolvedEntries = joined.filter((entry) => outcomeBreak(entry.outcome) !== null);
  const attribution = { exact: 0, path: 0, repository: 0, none: 0 };
  for (const entry of resolvedEntries) attribution[entry.attribution] += 1;
  return {
    repository,
    predictions: repoPredictions.length,
    outcomes: repoOutcomes.length,
    resolved: resolvedEntries.length,
    caught: resolvedEntries.filter(
      (entry) => predictedBreakOf(entry.prediction) && outcomeBreak(entry.outcome) === true,
    ).length,
    breaks: resolvedEntries.filter((entry) => outcomeBreak(entry.outcome) === true).length,
    unresolved: joined.length - resolvedEntries.length,
    lastOutcomeAt:
      repoOutcomes.reduce((latest, o) => (o.at > latest ? o.at : latest), "") || null,
    attribution,
    joined,
  };
}

/**
 * Neural Consequence Layer — the pure reasoning core.
 *
 * A coding agent can tell you what code *is*. Napier remembers what happened
 * when someone changed it. This module turns real prediction/outcome pairs
 * into durable, confidence-scored lessons, then uses those lessons to adjust
 * the next guard decision. Nothing here invents events: every number comes
 * from an observed review and an observed outcome.
 */

import { outcomeBreak, type LedgerEntry } from "@/lib/consequence-ledger";
import { calibrate, wilsonInterval, type Calibration } from "@/lib/consequence-calibration";
import type { CalibratedArea } from "@/lib/calibrated-risk";

export type ConsequenceKind =
  "protected-path" | "blind-spot" | "over-guard" | "stable-path" | "unproven";

export type ConsequenceLesson = {
  /** Stable identity: repository + path + kind. Safe to upsert. */
  id: string;
  repository: string;
  path: string | null;
  kind: ConsequenceKind;
  title: string;
  lesson: string;
  /** 0..1. Wilson lower bound, recency-adjusted. Honest about small samples. */
  confidence: number;
  reviews: number;
  resolved: number;
  breaks: number;
  caught: number;
  misses: number;
  falseAlarms: number;
  /** Laplace-smoothed probability that a change here breaks something. */
  breakRate: number;
  breakRatePercent: number;
  /** Company-wide base rate for comparison. */
  baseRate: number;
  /** breakRate / baseRate. 1 means "no more dangerous than average". */
  lift: number;
  /** Multiplier applied to the next guard score. 1 means no change. */
  riskMultiplier: number;
  firstAt: string;
  lastAt: string;
  evidenceRefs: string[];
  /**
   * The gate's measured track record on this exact group of changes, with a
   * Wilson interval on the break rate. This is what turns the ledger from a
   * set of stories into a calibrated predictor.
   */
  calibration: Calibration;
};

type LessonInput = {
  repository: string;
  path: string | null;
  reviews: number;
  resolved: number;
  breaks: number;
  caught: number;
  misses: number;
  falseAlarms: number;
  baseRate: number;
  firstAt: string;
  lastAt: string;
  evidenceRefs: string[];
  /**
   * The gate's measured track record on this exact group of changes, with a
   * Wilson interval on the break rate. This is what turns the ledger from a
   * set of stories into a calibrated predictor.
   */
  calibration: Calibration;
};

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function round(value: number, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Lower bound of the Wilson interval: confidence that is punished by small samples. */
export function wilsonLower(successes: number, total: number, z = 1.96) {
  if (total <= 0) return 0;
  const p = successes / total;
  const z2 = z * z;
  const centre = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return clamp((centre - margin) / (1 + z2 / total), 0, 1);
}

function recencyFactor(lastAt: string, now = Date.now()) {
  const ageDays = Math.max(0, (now - Date.parse(lastAt)) / 86_400_000);
  return clamp(0.55 + 0.45 * Math.exp(-ageDays / 90), 0.55, 1);
}

function stableId(repository: string, path: string | null, kind: ConsequenceKind) {
  const safe = (value: string) => encodeURIComponent(value).replace(/%/g, "_");
  return `${safe(repository)}|${path ? safe(path) : "*"}|${kind}`;
}

/** Minimum resolved outcomes before a path earns a label (protected /
    blind-spot / stable / over-guard). Below this a lesson stays "unproven"
    and shows no label — small samples must not mislead. */
export const MIN_RESOLVED_FOR_LABEL = 3;

function classify(input: LessonInput, breakRate: number): ConsequenceKind {
  if (input.resolved < MIN_RESOLVED_FOR_LABEL) return "unproven";
  // A miss is worse than a false alarm: we shipped something that broke.
  if (input.misses > 0 && (input.misses >= input.caught || breakRate >= input.baseRate * 1.5))
    return "blind-spot";
  if (input.falseAlarms >= 2 && input.falseAlarms > input.misses) return "over-guard";
  if (breakRate >= 0.5) return "protected-path";
  if (input.breaks === 0) return "stable-path";
  return "unproven";
}

function wording(kind: ConsequenceKind, input: LessonInput, breakRatePercent: number) {
  const where = input.path ?? input.repository;
  switch (kind) {
    case "protected-path":
      return {
        title: "Treat this path as protected",
        lesson: `Changes to ${where} broke something in about ${breakRatePercent}% of reviewed changes. Napier caught ${input.caught} of them before they shipped. Verify and require review here.`,
      };
    case "blind-spot":
      return {
        title: "Our guard was too confident here",
        lesson: `${input.misses} change${input.misses === 1 ? "" : "s"} to ${where} broke something after Napier called them safe. Raise scrutiny on this path; the history disagrees with the current score.`,
      };
    case "over-guard":
      return {
        title: "Our guard cried wolf here",
        lesson: `Napier flagged ${input.falseAlarms} changes to ${where} as risky and none broke. Loosen the budget for this path so real risks stay visible.`,
      };
    case "stable-path":
      return {
        title: "This path has been stable",
        lesson: `${input.resolved} outcome${input.resolved === 1 ? "" : "s"} for ${where} and none broke. Keep routine changes here moving; spend review attention elsewhere.`,
      };
    default:
      return {
        title: "Not enough outcomes yet",
        lesson: input.reviews
          ? `${input.reviews} change${input.reviews === 1 ? "" : "s"} reviewed here, but fewer than ${MIN_RESOLVED_FOR_LABEL} outcomes have arrived. The guard stays neutral until CI or deploy confirms what happened.`
          : `No reviewed changes recorded for ${where} yet. The guard stays neutral until real outcomes arrive.`,
      };
  }
}

/** Absolute pressure from the raw break rate, independent of company baseline. */
function absolutePressure(kind: ConsequenceKind, breakRate: number) {
  if (kind === "stable-path") return breakRate <= 0.1 ? -0.15 : -0.05;
  if (breakRate >= 0.5) return 0.25;
  if (breakRate >= 0.35) return 0.12;
  return 0;
}

/** Builds one durable lesson from aggregated statistics. Shared by ledger and UI paths. */
export function lessonFromStats(input: LessonInput, now = Date.now()): ConsequenceLesson {
  const breakRate = (input.breaks + 1) / (input.resolved + 2);
  const breakRatePercent = Math.round(breakRate * 100);
  const baseRate = round(input.baseRate, 4);
  const lift = round(breakRate / Math.max(baseRate, 0.05), 2);
  const kind = classify(input, breakRate);
  const correct = input.caught + (input.resolved - input.breaks);
  const confidence =
    input.resolved < 1
      ? 0
      : round(
          wilsonLower(Math.max(0, correct), input.resolved) * recencyFactor(input.lastAt, now),
          3,
        );
  const riskMultiplier =
    kind === "unproven"
      ? 1
      : round(
          clamp(
            1 +
              (absolutePressure(kind, breakRate) +
                clamp((lift - 1) * 0.15, -0.2, 0.25) +
                (kind === "blind-spot" ? 0.15 : kind === "over-guard" ? -0.12 : 0)) *
                confidence,
            0.8,
            1.5,
          ),
          3,
        );
  const { title, lesson } = wording(kind, input, breakRatePercent);
  return {
    id: stableId(input.repository, input.path, kind),
    repository: input.repository,
    path: input.path,
    kind,
    title,
    lesson,
    confidence,
    reviews: input.reviews,
    resolved: input.resolved,
    breaks: input.breaks,
    caught: input.caught,
    misses: input.misses,
    falseAlarms: input.falseAlarms,
    breakRate: round(breakRate, 4),
    breakRatePercent,
    baseRate,
    lift,
    riskMultiplier,
    firstAt: input.firstAt,
    lastAt: input.lastAt,
    evidenceRefs: input.evidenceRefs.slice(0, 8),
    calibration: input.calibration,
  };
}

/** Company-wide break rate, Laplace-smoothed so a small company is not overconfident. */
export function companyBaseRate(entries: LedgerEntry[]) {
  const resolved = entries.filter((entry) => outcomeBreak(entry.outcome) !== null);
  const breaks = resolved.filter((entry) => outcomeBreak(entry.outcome) === true).length;
  return (breaks + 1) / (resolved.length + 2);
}

/** Turns the real consequence ledger into a graph of durable lessons. */
export function buildConsequenceLessons(
  entries: LedgerEntry[],
  now = Date.now(),
): ConsequenceLesson[] {
  const baseRate = companyBaseRate(entries);
  const groups = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    const repository = entry.prediction.repository ?? "unknown repository";
    // A multi-file change is evidence for every path it touched, not just
    // the first — grouping by the singular recorded path alone fragments
    // each PR's outcome onto one arbitrary file, leaving every group at a
    // single resolved outcome ("unproven") no matter how much history the
    // repository actually has.
    const paths =
      entry.prediction.paths?.length
        ? [...new Set(entry.prediction.paths)]
        : [entry.prediction.path ?? null];
    for (const path of paths) {
      const key = `${repository}|${path ?? "*"}`;
      const grouped =
        path === entry.prediction.path
          ? entry
          : { ...entry, prediction: { ...entry.prediction, path: path ?? undefined } };
      groups.set(key, [...(groups.get(key) ?? []), grouped]);
    }
  }

  const lessons = [...groups.entries()].map(([key, group]) => {
    const separator = key.indexOf("|");
    const repository = key.slice(0, separator);
    const pathValue = key.slice(separator + 1);
    const path = pathValue === "*" ? null : pathValue;
    // The gate's own track record on exactly this group of changes: verified
    // against the real outcomes, with an honest interval and a Brier score.
    const calibration = calibrate(group);
    const resolved = group.filter((entry) => outcomeBreak(entry.outcome) !== null);
    const breaks = resolved.filter((entry) => outcomeBreak(entry.outcome) === true);
    // "Did the guard flag this change?" — the gate's verdict vocabulary, with
    // the older safe/risk/breaking spellings still honoured.
    const risky = (entry: LedgerEntry) => {
      const verdict = entry.prediction.verdict;
      return verdict === "block" || verdict === "risk" || verdict === "breaking";
    };
    const refs = new Set<string>();
    for (const entry of group) {
      if (entry.prediction.ref) refs.add(entry.prediction.ref);
      if (entry.outcome?.deliveryId) refs.add(entry.outcome.deliveryId);
      if (entry.outcome?.ref) refs.add(entry.outcome.ref);
    }
    const times = group.map((entry) => entry.at).sort();
    return lessonFromStats(
      {
        repository,
        path,
        reviews: group.length,
        resolved: resolved.length,
        breaks: breaks.length,
        caught: breaks.filter(risky).length,
        misses: breaks.filter((entry) => !risky(entry)).length,
        falseAlarms: resolved.filter(
          (entry) => risky(entry) && outcomeBreak(entry.outcome) === false,
        ).length,
        baseRate,
        firstAt: times[0] ?? new Date(now).toISOString(),
        lastAt: times[times.length - 1] ?? new Date(now).toISOString(),
        evidenceRefs: [...refs],
        calibration,
      },
      now,
    );
  });

  return lessons.sort(
    (a, b) =>
      b.confidence - a.confidence || b.resolved - a.resolved || b.lastAt.localeCompare(a.lastAt),
  );
}

export type ConsequenceForecast = {
  matched: boolean;
  scope: "path" | "repository" | "prefix" | "none";
  lesson: ConsequenceLesson | null;
  breakProbability: number | null;
  riskMultiplier: number;
  confidence: number;
  headline: string;
  detail: string;
  basis: string;
  /**
   * The industry benchmark for this kind of change, when the company has no
   * history of its own. Only present when enough companies contributed that
   * no single one can be identified, and never used to override a company's
   * own lesson.
   */
  industry?: {
    headline: string;
    detail: string;
    breakRatePercent: number | null;
    catchRatePercent: number | null;
    samples: number;
    outcomes: number;
    companies: number;
  } | null;
};

function sameOrChildPath(lessonPath: string, target: string) {
  return target === lessonPath || target.startsWith(`${lessonPath.replace(/\/+$/, "")}/`);
}

/** Finds the most specific lesson for a proposed change. */
export function findLesson(
  lessons: ConsequenceLesson[],
  repository: string,
  path: string,
): { lesson: ConsequenceLesson; scope: ConsequenceForecast["scope"] } | null {
  const inRepo = lessons.filter((lesson) => lesson.repository === repository);
  const exact = inRepo.find((lesson) => lesson.path === path);
  if (exact) return { lesson: exact, scope: "path" };
  const prefixed = inRepo
    .filter((lesson) => lesson.path && sameOrChildPath(lesson.path, path))
    .sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))[0];
  if (prefixed) return { lesson: prefixed, scope: "prefix" };
  const repoLesson = inRepo.find((lesson) => !lesson.path);
  if (repoLesson) return { lesson: repoLesson, scope: "repository" };
  return null;
}

/** What history says about this change, in plain language an agent can quote. */
export function forecastConsequence(
  lessons: ConsequenceLesson[],
  repository: string,
  path: string,
): ConsequenceForecast {
  const match = findLesson(lessons, repository, path);
  if (!match)
    return {
      matched: false,
      scope: "none",
      lesson: null,
      breakProbability: null,
      riskMultiplier: 1,
      confidence: 0,
      headline: "No consequence history for this path yet",
      detail: "Napier will start neutral and learn from the first real outcome.",
      basis: "No reviewed changes matched this repository and path.",
    };
  const { lesson, scope } = match;
  if (lesson.kind === "unproven" || lesson.resolved < 1)
    return {
      matched: true,
      scope,
      lesson,
      breakProbability: null,
      riskMultiplier: 1,
      confidence: lesson.confidence,
      headline: lesson.title,
      detail: lesson.lesson,
      basis: `${lesson.reviews} review(s) · ${lesson.resolved} resolved outcome(s) · confidence ${Math.round(lesson.confidence * 100)}%`,
    };
  const noun = lesson.breaks === 1 ? "change" : "changes";
  return {
    matched: true,
    scope,
    lesson,
    breakProbability: lesson.breakRatePercent / 100,
    riskMultiplier: lesson.riskMultiplier,
    confidence: lesson.confidence,
    headline: `${lesson.breaks} of ${lesson.resolved} ${noun} here broke something`,
    detail:
      `${lesson.lesson} ${lesson.lift >= 1.5 ? `Break rate is ${lesson.lift}× the company baseline.` : ""}`.trim(),
    basis: `${scope === "repository" ? "Repository-wide" : scope === "prefix" ? "Nearest path" : "This path"}: ${lesson.reviews} review(s) · ${lesson.resolved} resolved · confidence ${Math.round(lesson.confidence * 100)}%`,
  };
}

/** Applies learned consequence to a guard score. Never claims CI ran. */
export function retuneScore(score: number, forecast: ConsequenceForecast) {
  return clamp(Math.round(score * forecast.riskMultiplier), 0, 100);
}

/** Lightweight client-side forecast from data the graph already has. */
export function forecastFromArea(
  area: CalibratedArea,
  baseRate = 0.25,
  now = Date.now(),
): ConsequenceForecast {
  const caught = area.breaks > 0 ? Math.min(area.breaks, area.correct) : 0;
  const misses = Math.max(0, area.breaks - caught);
  const falseAlarms = Math.max(0, area.reviews - area.resolved - area.correct + area.breaks);
  const lesson = lessonFromStats(
    {
      repository: area.repository,
      path: area.path,
      reviews: area.reviews,
      resolved: area.resolved,
      breaks: area.breaks,
      caught,
      misses,
      falseAlarms,
      baseRate,
      firstAt: area.lastAt,
      lastAt: area.lastAt,
      evidenceRefs: [],
      // A CalibratedArea carries aggregates, not the individual verdicts
      // `calibrate()` reads, so the accuracy and Brier fields cannot be derived
      // from it. They stay null instead of being computed from the totals they
      // are meant to measure.
      calibration: {
        resolved: area.resolved,
        breaks: area.breaks,
        accuracy: null,
        precision: caught + falseAlarms > 0 ? caught / (caught + falseAlarms) : null,
        recall: area.breaks > 0 ? caught / area.breaks : null,
        brier: null,
        gateRightPercent:
          area.breaks + falseAlarms > 0 ? (caught / (area.breaks + falseAlarms)) * 100 : null,
        misses,
        falseAlarms,
        breakRate: area.resolved > 0 ? wilsonInterval(area.breaks, area.resolved) : null,
        attribution: { exact: 0, causal: 0, repository: 0 },
      },
    },
    now,
  );
  return forecastConsequence([lesson], area.repository, area.path ?? "");
}

/** Lessons persisted before calibration existed carry no calibration block. */
function emptyCalibration(): Calibration {
  return {
    resolved: 0,
    breaks: 0,
    accuracy: null,
    precision: null,
    recall: null,
    brier: null,
    gateRightPercent: null,
    misses: 0,
    falseAlarms: 0,
    breakRate: null,
    attribution: { exact: 0, causal: 0, repository: 0 },
  };
}

export function consequenceSummary(lessons: ConsequenceLesson[]) {
  const usable = lessons.filter((lesson) => lesson.kind !== "unproven");
  const calibrationOf = (lesson: ConsequenceLesson) => lesson.calibration ?? emptyCalibration();
  // The company-level calibration: every resolved observation, weighted once
  // per lesson it belongs to, is the honest denominator.
  const resolvedTotal = lessons.reduce((sum, lesson) => sum + calibrationOf(lesson).resolved, 0);
  const correct = lessons.reduce((sum, lesson) => {
    const calibration = calibrationOf(lesson);
    if (calibration.accuracy === null || !calibration.resolved) return sum;
    return sum + Math.round(calibration.accuracy * calibration.resolved);
  }, 0);
  const flaggedTotal = lessons.reduce((sum, lesson) => {
    const calibration = calibrationOf(lesson);
    if (!calibration.resolved || calibration.gateRightPercent === null) return sum;
    const flagged =
      calibration.falseAlarms + Math.round((calibration.recall ?? 0) * calibration.breaks);
    return sum + flagged;
  }, 0);
  const flaggedCorrect = lessons.reduce((sum, lesson) => {
    const calibration = calibrationOf(lesson);
    if (!calibration.resolved || calibration.gateRightPercent === null) return sum;
    return sum + Math.round((calibration.recall ?? 0) * calibration.breaks);
  }, 0);
  return {
    lessons: lessons.length,
    learned: usable.length,
    protectedPaths: lessons.filter((lesson) => lesson.kind === "protected-path").length,
    blindSpots: lessons.filter((lesson) => lesson.kind === "blind-spot").length,
    overGuards: lessons.filter((lesson) => lesson.kind === "over-guard").length,
    stablePaths: lessons.filter((lesson) => lesson.kind === "stable-path").length,
    averageConfidence: usable.length
      ? round(usable.reduce((sum, lesson) => sum + lesson.confidence, 0) / usable.length, 2)
      : 0,
    reviewsExplained: lessons.reduce((sum, lesson) => sum + lesson.reviews, 0),
    outcomesExplained: lessons.reduce((sum, lesson) => sum + lesson.resolved, 0),
    /** the gate's measurable track record across the whole company */
    calibration: {
      resolved: resolvedTotal,
      accuracy: resolvedTotal ? correct / resolvedTotal : null,
      gateRightPercent: flaggedTotal ? Math.round((flaggedCorrect / flaggedTotal) * 100) : null,
      flagged: flaggedTotal,
    },
  };
}

// ---------------------------------------------------------------------------
// Scalable lesson paging: at thousands of lessons the tab must never load
// (or render) the whole memory. These pure helpers define the filter/sort/
// slice semantics shared by the SQL path and the ledger-derivation fallback,
// so both answer identically.
// ---------------------------------------------------------------------------

export type LessonPageQuery = {
  /** Free-text search over repository, path, title, and lesson text. */
  q?: string | undefined;
  /** all | proven | watching | protected-path | blind-spot | over-guard | stable-path | unproven */
  kind?: string | undefined;
  limit: number;
  offset: number;
};

export function lessonMatchesKind(lesson: ConsequenceLesson, kind?: string): boolean {
  if (!kind || kind === "all") return true;
  if (kind === "proven") return lesson.kind !== "unproven";
  if (kind === "watching") return lesson.kind === "unproven";
  return lesson.kind === kind;
}

export function filterLessons(
  lessons: ConsequenceLesson[],
  query: { q?: string | undefined; kind?: string | undefined },
): ConsequenceLesson[] {
  const needle = query.q?.trim().toLowerCase() ?? "";
  return lessons.filter(
    (lesson) =>
      lessonMatchesKind(lesson, query.kind) &&
      (!needle ||
        lesson.repository.toLowerCase().includes(needle) ||
        (lesson.path ?? "").toLowerCase().includes(needle) ||
        lesson.title.toLowerCase().includes(needle) ||
        lesson.lesson.toLowerCase().includes(needle)),
  );
}

/** Proven-first (resolved desc), then most recent — the SQL path's order. */
export function pageLessons(
  lessons: ConsequenceLesson[],
  query: LessonPageQuery,
): { page: ConsequenceLesson[]; total: number; hasMore: boolean } {
  const filtered = filterLessons(lessons, query);
  const sorted = [...filtered].sort(
    (a, b) => b.resolved - a.resolved || (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0),
  );
  const offset = Math.max(0, Math.floor(query.offset) || 0);
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit) || 25));
  return {
    page: sorted.slice(offset, offset + limit),
    total: sorted.length,
    hasMore: offset + limit < sorted.length,
  };
}

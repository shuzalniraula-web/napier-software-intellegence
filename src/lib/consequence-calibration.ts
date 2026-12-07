/**
 * Calibration: the gate stops being a verdict machine and becomes a measured
 * predictor.
 *
 * Every prediction the gate makes carries a stated confidence. Every real
 * outcome verifies it. From those pairs this module computes the three numbers
 * that make the ledger defensible:
 *
 *   1. a break rate with an honest interval — "31% ± 3%" (Wilson), so a small
 *      sample never reads like a fact;
 *   2. the gate's own accuracy — of the changes it flagged, how many really
 *      broke, and of the ones it cleared, how many really didn't;
 *   3. a Brier score — how well the stated confidence matches reality, the
 *      standard measure of whether a predictor knows what it doesn't know.
 *
 * Pure functions over the ledger. No network, no clock, no side effects.
 */

import { outcomeBreak, type LedgerEntry } from "@/lib/consequence-ledger";

/** What the gate says about a change, in the shape calibration needs. */
export type PredictionShape = {
  /** block | warn | clear */
  verdict: string;
  /** does the gate claim this change will break something? */
  predictedBreak: boolean;
  /** the gate's stated confidence, 0..1 */
  confidence: number;
  blastLevel: string;
  breaks: number;
  certain: number;
  evidenced: number;
  possible: number;
  typed: number;
};

/**
 * The stated confidence of a verdict. It is a property of the evidence, not a
 * mood: a certain dependency break is near-certain, a module-level shadow is
 * a coin-flip, and an untouched surface is a small but non-zero chance.
 */
export function shapeFromVerdict(input: {
  verdict: string;
  blastLevel?: string;
  breaks?: number;
  certain?: number;
  evidenced?: number;
  possible?: number;
  typed?: number;
}): PredictionShape {
  const certain = input.certain ?? 0;
  const evidenced = input.evidenced ?? 0;
  const possible = input.possible ?? 0;
  const typed = input.typed ?? 0;
  const breaks = input.breaks ?? certain + evidenced + possible + typed;
  let confidence: number;
  if (certain > 0) confidence = 0.9;
  else if (evidenced > 0) confidence = 0.75;
  else if (input.verdict === "block") confidence = 0.7; // a block claims breakage; the tier counts may be absent
  else if (possible > 0) confidence = 0.5;
  else if (typed > 0) confidence = 0.35;
  else if (input.verdict === "warn") confidence = 0.4;
  else confidence = 0.1;
  return {
    verdict: input.verdict,
    predictedBreak: input.verdict === "block" || certain > 0 || evidenced > 0,
    confidence,
    blastLevel: input.blastLevel ?? "Low",
    breaks,
    certain,
    evidenced,
    possible,
    typed,
  };
}

/** Confidence recovered from a stored prediction that predates the shape. */
export function shapeFromPrediction(props: Record<string, unknown>): PredictionShape {
  const verdict = String(props["verdict"] ?? "clear");
  const shape = shapeFromVerdict({
    verdict,
    blastLevel: String(props["blastLevel"] ?? "Low"),
    breaks: Number(props["breaks"] ?? 0),
  });
  if (typeof props["confidence"] !== "number") return shape;
  return {
    ...shape,
    confidence: Number(props["confidence"]),
    predictedBreak: Boolean(props["predictedBreak"] ?? shape.predictedBreak),
  };
}

/** The Wilson score interval: honest about small samples, unlike proportion ± σ. */
export function wilsonInterval(successes: number, total: number, z = 1.96) {
  if (!total) return { low: 0, high: 1, center: 0 };
  const center = successes / total;
  const denominator = 1 + (z * z) / total;
  const adjustment = z * Math.sqrt((center * (1 - center) + (z * z) / (4 * total)) / total);
  const low = Math.max(0, (center + (z * z) / (2 * total) - adjustment) / denominator);
  const high = Math.min(1, (center + (z * z) / (2 * total) + adjustment) / denominator);
  return { low, high, center };
}

export type Calibration = {
  /** observations whose real outcome is known */
  resolved: number;
  breaks: number;
  /** correct predictions over resolved observations */
  accuracy: number | null;
  /** of the flagged changes, how many really broke */
  precision: number | null;
  /** of the changes that really broke, how many were flagged */
  recall: number | null;
  /** mean (stated confidence − outcome)² — lower is a better-calibrated gate */
  brier: number | null;
  /** flagged changes that broke, as a percentage */
  gateRightPercent: number | null;
  /** broke but the gate said clear — the expensive kind of wrong */
  misses: number;
  /** flagged but nothing broke — the noisy kind of wrong */
  falseAlarms: number;
  /** break rate with its Wilson interval */
  breakRate: { low: number; high: number; center: number } | null;
  /** how the outcome was verified, for the evidence line */
  attribution: { exact: number; causal: number; repository: number };
};

/**
 * Verifies every prediction against its real outcome. Only entries with a
 * known outcome count; an unknown outcome is an open question, never a
 * correctly-answered one.
 */
export function calibrate(entries: LedgerEntry[]): Calibration {
  let resolved = 0;
  let breaks = 0;
  let correct = 0;
  let flagged = 0;
  let flaggedCorrect = 0;
  let misses = 0;
  let falseAlarms = 0;
  let brierSum = 0;
  const attribution = { exact: 0, causal: 0, repository: 0 };
  for (const entry of entries) {
    if (entry.attribution === "exact") attribution.exact += 1;
    else if (entry.attribution === "path") attribution.causal += 1;
    else if (entry.attribution === "repository") attribution.repository += 1;
    const actual = outcomeBreak(entry.outcome);
    if (actual === null) continue; // unresolved: the ledger owes an answer
    resolved += 1;
    if (actual) breaks += 1;
    const shape = shapeFromPrediction(entry.prediction as unknown as Record<string, unknown>);
    if (shape.predictedBreak) {
      flagged += 1;
      if (actual) flaggedCorrect += 1;
      else falseAlarms += 1;
    } else if (actual) misses += 1;
    if (shape.predictedBreak === actual) correct += 1;
    brierSum += (shape.confidence - (actual ? 1 : 0)) ** 2;
  }
  return {
    resolved,
    breaks,
    accuracy: resolved ? correct / resolved : null,
    precision: flagged ? flaggedCorrect / flagged : null,
    recall: breaks ? flaggedCorrect / breaks : null,
    brier: resolved ? brierSum / resolved : null,
    gateRightPercent: flagged ? Math.round((flaggedCorrect / flagged) * 100) : null,
    misses,
    falseAlarms,
    breakRate: breaks || resolved ? wilsonInterval(breaks, resolved) : null,
    attribution,
  };
}

/** The sentence a person reads. Never overstates a thin sample. */
export function calibrationSentence(calibration: Calibration) {
  if (!calibration.resolved)
    return "No change has a verified outcome yet. The gate's accuracy becomes measurable after the first real CI result.";
  const parts: string[] = [];
  if (calibration.breakRate) {
    const percent = Math.round(calibration.breakRate.center * 100);
    const spread = Math.round((calibration.breakRate.high - calibration.breakRate.low) * 50);
    parts.push(`changes here break ${percent}% of the time (±${spread} points, n=${calibration.resolved} verified outcomes)`);
  }
  if (calibration.gateRightPercent !== null)
    parts.push(
      `the gate flagged ${calibration.precision ?? 0} change(s) and was right ${calibration.gateRightPercent}% of the time`,
    );
  if (calibration.accuracy !== null)
    parts.push(`overall accuracy ${Math.round(calibration.accuracy * 100)}%`);
  if (calibration.brier !== null)
    parts.push(`confidence score ${(1 - calibration.brier).toFixed(2)}`);
  return parts.join(" · ");
}

/** The company-level line for the report: the same numbers, one sentence. */
export function companyCalibrationSentence(calibration: Calibration) {
  if (!calibration.resolved)
    return "The first verified CI outcome turns the gate from a rule into a measured predictor.";
  const accuracy = calibration.accuracy === null ? "—" : `${Math.round(calibration.accuracy * 100)}%`;
  const brier = calibration.brier === null ? "—" : (1 - calibration.brier).toFixed(2);
  const rate = calibration.breakRate
    ? `${Math.round(calibration.breakRate.center * 100)}% ±${Math.round((calibration.breakRate.high - calibration.breakRate.low) * 50)}`
    : "—";
  return `Across ${calibration.resolved} verified outcomes: our guard verdict was right ${accuracy} of the time, changes broke ${rate}, and the gate's confidence scored ${brier} (1.00 is perfect). ${calibration.misses} missed, ${calibration.falseAlarms} false alarm(s).`;
}
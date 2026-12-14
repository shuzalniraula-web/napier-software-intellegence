/**
 * Plain-words explanation of a consequence lesson.
 *
 * Every sentence is built only from the lesson's measured numbers —
 * reviews, resolved outcomes, breaks, catches, misses, false alarms.
 * No causal story is invented beyond what those counts actually say.
 */

import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type LessonExplanation = {
  /** What happened, in one or two plain sentences. */
  what: string;
  /** How it was handled, from the same measured counts. */
  handled: string;
};

export function explainLesson(lesson: ConsequenceLesson): LessonExplanation {
  const where = lesson.path ?? lesson.repository;
  const brokeText = `${lesson.breaks} of ${lesson.resolved} checked changes broke (${lesson.breakRatePercent}%)`;

  switch (lesson.kind) {
    case "protected-path":
      return {
        what: `Changes to ${where} broke things often: ${brokeText}. This path is treated as protected — slow down here.`,
        handled: `Napier caught ${lesson.caught} of these before they shipped. The ones it missed (${lesson.misses}) reached CI and broke there. From now on, changes here get stronger review.`,
      };
    case "blind-spot":
      return {
        what: `Napier said “safe” and it still broke: ${lesson.misses} missed break${lesson.misses === 1 ? "" : "s"} on ${where}. Overall ${brokeText}.`,
        handled: `The guard has raised its scrutiny on this path because history disagrees with the old score. ${lesson.caught} break${lesson.caught === 1 ? " was" : "s were"} caught in time; ${lesson.misses} were not.`,
      };
    case "over-guard":
      return {
        what: `Napier flagged changes to ${where} as risky ${lesson.falseAlarms} times — and nothing broke. The guard was crying wolf here.`,
        handled: `The budget for this path is loosened, so real risks stay visible instead of being buried in false alarms. ${lesson.resolved} outcomes checked, ${lesson.breaks} broke.`,
      };
    case "stable-path":
      return {
        what: `Changes to ${where} have been stable: ${lesson.resolved} checked, none broke.`,
        handled: `Nothing special is needed — keep routine changes moving here and spend review attention on riskier paths.`,
      };
    default:
      return {
        what: `Not enough evidence yet on ${where}: ${lesson.reviews} change${lesson.reviews === 1 ? "" : "s"} reviewed, ${lesson.resolved} outcome${lesson.resolved === 1 ? "" : "s"} checked so far.`,
        handled: `The guard stays neutral here until CI or deploy confirms what actually happened. No lesson is claimed before outcomes arrive.`,
      };
  }
}

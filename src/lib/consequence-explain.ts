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

// ---------------------------------------------------------------------------
// Display text for list rows and panels.
//
// Stored lessons sometimes carry a structured JSON payload in the `lesson`
// field (self-healing fixes: pattern name, file, before/after code). That
// payload must NEVER be rendered verbatim — it reads as noise and overwhelms
// the page. lessonDisplay turns it into one plain sentence for lists, and
// keeps the before/after code as quiet evidence for the detail view.
// ---------------------------------------------------------------------------

export type LessonFixEvidence = {
  patternName: string;
  filePath: string;
  before: string;
  after: string;
};

export type LessonDisplay = {
  /** One plain sentence. Never raw JSON, never braces-and-keys. */
  summary: string;
  /** True when no outcome has been checked yet — nothing is claimed. */
  unproven: boolean;
  /** The prepared fix, when the stored lesson carries one. */
  fix?: LessonFixEvidence;
};

function parseSelfHealFix(raw: string): LessonFixEvidence | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const root = parsed as Record<string, unknown>;
  const nested = root["nykSelfHealFix"] ?? root["selfHealFix"];
  const fix = (nested && typeof nested === "object" ? nested : root) as Record<string, unknown>;
  const field = (key: string) => String(fix[key] ?? "").trim();
  const evidence: LessonFixEvidence = {
    patternName: field("patternName"),
    filePath: field("filePath"),
    before: field("originalCode"),
    after: field("fixedCode"),
  };
  if (!evidence.patternName && !evidence.filePath && !evidence.before && !evidence.after)
    return null;
  return evidence;
}

export function lessonDisplay(lesson: ConsequenceLesson): LessonDisplay {
  const unproven = lesson.resolved === 0;
  const fix = parseSelfHealFix(lesson.lesson) ?? undefined;
  if (fix) {
    const where = fix.filePath || lesson.path || lesson.repository;
    const what = fix.patternName ? `“${fix.patternName}”` : "A fixable pattern";
    return {
      unproven,
      fix,
      summary: unproven
        ? `${what} noticed in ${where}. A fix is prepared — no outcomes checked for it yet.`
        : `${what} in ${where}. A fix is prepared for this pattern.`,
    };
  }
  const raw = lesson.lesson.trim();
  if (!raw || raw.startsWith("{")) {
    // A structured payload we don't recognise (or a malformed one): say so
    // in plain words instead of dumping keys and braces at the reader.
    const where = lesson.path ?? lesson.repository;
    return {
      unproven,
      summary: `A lesson was recorded for ${where}. Open it to see the measured history.`,
    };
  }
  if (unproven && /^no reviewed changes recorded/i.test(raw)) {
    // The stored texts repeat this verbatim for every unwatched path; one
    // calm sentence is all a reader needs here.
    return {
      unproven,
      summary: "Napier is still watching this path — no reviewed changes recorded yet.",
    };
  }
  return { unproven, summary: raw.replace(/\s+/g, " ") };
}

/**
 * Direct GitHub code link for a repo path — the "go to that exact place"
 * action from a lesson. Segments are encoded individually; HEAD follows
 * the default branch so the link never rots on renames of branches.
 */
export function githubCodeUrl(repository: string, path: string | null | undefined): string | null {
  if (!path) return null;
  // Trim and reject whitespace-only paths
  const trimmed = path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").trim();
  if (!trimmed) return null;
  return `https://github.com/${repository}/blob/HEAD/${trimmed.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Link for an evidence ref when it identifies one: a commit sha or a PR
 * number («#123», «pr:123», bare «123»). Anything else renders as plain
 * text — refs are evidence labels, not guesses.
 */
export function evidenceRefUrl(repository: string, ref: string): string | null {
  const t = ref.trim();
  if (/^[0-9a-f]{7,40}$/i.test(t)) return `https://github.com/${repository}/commit/${t}`;
  const match = t.match(/#(\d+)$/) ?? t.match(/^(?:pr|pull)[:#]?(\d+)$/i);
  if (match) return `https://github.com/${repository}/pull/${match[1]}`;
  if (/^\d+$/.test(t)) return `https://github.com/${repository}/pull/${t}`;
  return null;
}

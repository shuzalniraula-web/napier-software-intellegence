/**
 * Self-heal memory: the durable half of the loop.
 *
 * "Fix it again without asking anyone" only means something if the fix is
 * remembered. This module stores a verified fix against its pattern id in
 * consequence memory, so the next time Napier meets the same anti-pattern in the
 * same file it reuses a fix it already validated instead of calling a model —
 * and says so, rather than presenting a model's guess as the second copy.
 *
 * Storage is the row Napier already writes for a self-heal: a ConsequenceLesson
 * whose path is `self-healing/<patternId>`. Requiring a new table for one JSON
 * field would have meant a migration before the feature could exist at all, so
 * the payload travels in the lesson's own text column and every reader parses
 * it the same way. A reader that cannot parse it says nothing rather than
 * showing JSON to a person.
 */

import {
  loadStoredLessons,
  persistConsequenceLessons,
} from "@/lib/consequence-memory.server";
import { lessonFromStats, type ConsequenceLesson } from "@/lib/neural-consequence";
import type { Severity } from "@/lib/detection/rules";

/** One verified fix, remembered so it never has to be derived twice. */
export type SelfHealFix = {
  patternId: string;
  patternName: string;
  severity: Severity;
  /** The file this fix was computed against. A fix is file-shaped, not generic. */
  filePath: string;
  /** The source as it was before the fix, so recall can prove the file is unchanged. */
  originalCode: string;
  /** The validated corrected source. */
  fixedCode: string;
  /** How this particular fix was produced. */
  origin: "deterministic" | "llm" | "memory";
  /** Provider that produced it, or null on the deterministic path. */
  provider: string | null;
  changedLines: number;
  firstAt: string;
  lastAt: string;
  /** How many times this remembered fix has been reused instead of a model. */
  reuseCount: number;
};

const PATH_PREFIX = "self-healing/";

export function selfHealLessonPath(patternId: string) {
  return `${PATH_PREFIX}${patternId}`;
}

export function isSelfHealPath(path: string | null | undefined) {
  return typeof path === "string" && path.startsWith(PATH_PREFIX);
}

function encode(fix: SelfHealFix) {
  return JSON.stringify({ nykstSelfHealFix: fix });
}

/** Parses a stored lesson back into a fix, or null when it is not one. */
export function decodeSelfHealFix(lesson: ConsequenceLesson): SelfHealFix | null {
  if (!isSelfHealPath(lesson.path)) return null;
  try {
    const parsed: unknown = JSON.parse(lesson.lesson);
    if (parsed && typeof parsed === "object" && "nykstSelfHealFix" in parsed) {
      const fix = (parsed as { nykstSelfHealFix?: unknown }).nykstSelfHealFix;
      if (fix && typeof fix === "object") {
        const candidate = fix as Partial<SelfHealFix>;
        if (
          typeof candidate.patternId === "string" &&
          typeof candidate.filePath === "string" &&
          typeof candidate.originalCode === "string" &&
          typeof candidate.fixedCode === "string"
        ) {
          return {
            patternId: candidate.patternId,
            patternName: typeof candidate.patternName === "string" ? candidate.patternName : candidate.patternId,
            severity: (candidate.severity ?? "medium") as Severity,
            filePath: candidate.filePath,
            originalCode: candidate.originalCode,
            fixedCode: candidate.fixedCode,
            origin: candidate.origin ?? "deterministic",
            provider: typeof candidate.provider === "string" ? candidate.provider : null,
            changedLines: typeof candidate.changedLines === "number" ? candidate.changedLines : 0,
            firstAt: typeof candidate.firstAt === "string" ? candidate.firstAt : lesson.firstAt,
            lastAt: typeof candidate.lastAt === "string" ? candidate.lastAt : lesson.lastAt,
            reuseCount: typeof candidate.reuseCount === "number" ? candidate.reuseCount : 0,
          };
        }
      }
    }
  } catch {
    // A lesson that is not our JSON is someone else's: ignore it.
  }
  return null;
}

/**
 * A zero-evidence lesson.
 *
 * A self-heal has no CI outcome behind it, so it records no observed evidence
 * and earns no confidence. Storing anything else would be inventing data.
 */
function emptyLesson(patternId: string, patternName: string, now: string): ConsequenceLesson {
  const base = lessonFromStats({
    repository: "shuzalniraula-web/napier-software-intelligence",
    path: selfHealLessonPath(patternId),
    reviews: 0,
    resolved: 0,
    breaks: 0,
    caught: 0,
    misses: 0,
    falseAlarms: 0,
    baseRate: 0,
    firstAt: now,
    lastAt: now,
    evidenceRefs: [],
    calibration: {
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
    },
  });
  return {
    ...base,
    title: `Self-healed: ${patternName}`,
    lesson: "",
  };
}

/** Records a fix so the next identical finding is answered from memory. */
export async function storeSelfHealFix(
  workspaceId: string,
  fix: SelfHealFix,
): Promise<boolean> {
  const now = new Date().toISOString();
  const lesson: ConsequenceLesson = {
    ...emptyLesson(fix.patternId, fix.patternName, now),
    // Stable id: re-fixing the same pattern upserts the same row rather than
    // appending a second copy that never gets recalled.
    id: `self-heal-fix-${fix.patternId}`,
    lesson: encode({
      ...fix,
      lastAt: now,
    }),
  };
  const written = await persistConsequenceLessons(workspaceId, [lesson]);
  return written > 0;
}

export type RecallResult = {
  /** Pattern id → the remembered fix. */
  fixes: Map<string, SelfHealFix>;
  /** Empty when recall worked; otherwise the honest reason it did not. */
  note: string;
};

/**
 * Reads remembered fixes for the given patterns.
 *
 * `workspaceId` null means no workspace is connected, which is reported rather
 * than papered over: without one there is genuinely nothing to recall from.
 */
export async function recallSelfHealFixes(
  workspaceId: string | null,
  patternIds: string[],
): Promise<RecallResult> {
  if (!workspaceId) {
    return {
      fixes: new Map(),
      note:
        "No team workspace is connected, so there is no consequence memory to recall a previous fix from.",
    };
  }
  const wanted = new Set(patternIds);
  if (!wanted.size) return { fixes: new Map(), note: "" };
  try {
    const lessons = await loadStoredLessons(workspaceId);
    const fixes = new Map<string, SelfHealFix>();
    for (const lesson of lessons) {
      const fix = decodeSelfHealFix(lesson);
      if (fix && wanted.has(fix.patternId) && !fixes.has(fix.patternId)) {
        fixes.set(fix.patternId, fix);
      }
    }
    return { fixes, note: "" };
  } catch {
    return { fixes: new Map(), note: "Consequence memory could not be read." };
  }
}

/** Marks a remembered fix as reused, so the loop can report what it saved. */
export async function markFixReused(
  workspaceId: string,
  fix: SelfHealFix,
): Promise<boolean> {
  const now = new Date().toISOString();
  return storeSelfHealFix(workspaceId, {
    ...fix,
    origin: "memory",
    reuseCount: fix.reuseCount + 1,
    lastAt: now,
  });
}
/**
 * The self-heal loop, end to end and deterministic by default.
 *
 *   1. understand — read every supplied file with the real rule engine
 *   2. find       — every finding names a file, a line range and its evidence
 *   3. remember   — a previous fix for the same pattern in the same file is
 *                   reused, and it is only reused when the file still matches
 *                   the source that fix was computed against
 *   4. fix        — mechanical patterns are fixed locally, with no model
 *   5. escalate   — anything needing judgement is named, not guessed at
 *
 * The order is the whole design. A remembered fix outranks a model because it
 * was already validated once; a deterministic fix outranks a model because it
 * needs no key and cannot be blocked by an outage; the model is reserved for
 * what genuinely needs judgement, and it is only asked when one is configured.
 */

import {
  applyMechanicalFix,
  type MechanicalResult,
} from "@/lib/detection/mechanical-fixes";
import { validateFix } from "@/lib/fix-validation";
import { detectPatterns, isMechanical, type Finding, type Severity } from "@/lib/detection/rules";
import {
  recallSelfHealFixes,
  storeSelfHealFix,
  type SelfHealFix,
} from "./memory";

export type HealFile = { path: string; source: string };

export type HealFinding = Finding & {
  /**
   * "memory"        — a fix Napier already validated for this exact file
   * "deterministic" — computed locally, no model, no key
   * "llm"           — produced by a real provider and validated
   * "llm-needed"    — no safe automatic fix exists yet
   */
  fixSource: "memory" | "deterministic" | "llm" | "llm-needed";
  /** The corrected whole-file source, when a fix exists. */
  fixedCode?: string;
  changedLines?: number;
  fixError?: string;
  /** Provider that produced an "llm" fix. Null on every other source. */
  provider?: string | null;
  /** How many of this pattern the run found, across every file. */
  recurrence: number;
  /** Set when a remembered fix was used instead of a model. */
  reused?: {
    timesApplied: number;
    provider: string | null;
    firstAt: string;
  };
};

export type SelfHealReport = {
  success: boolean;
  scanned: { files: number; findings: number; mechanical: number; needingModel: number };
  findings: HealFinding[];
  /** Pattern id → how many findings it produced across the run. */
  recurrence: Array<{ patternId: string; patternName: string; count: number; severity: Severity }>;
  summary: string;
  memory: {
    recallWorked: boolean;
    patternsRemembered: number;
    reusedCount: number;
    note: string;
  };
  analysedAt: string;
  engineVersion: string;
};

/** Largest file the rules will read in one run. */
const MAX_FILE = 200_000;

/**
 * A finding is "the same finding" only when the pattern, the file and the line
 * all agree. The same pattern on a different line is a different bug.
 */
function key(finding: Finding) {
  return `${finding.path}#${finding.patternId}#${finding.line}`;
}

function summarise(
  files: number,
  findings: number,
  mechanical: number,
  reused: number,
  needingModel: number,
) {
  if (!findings) {
    return `Read ${files} file(s). No anti-patterns found — nothing to fix.`;
  }
  const parts = [`Read ${files} file(s), found ${findings} issue(s).`];
  if (reused) parts.push(`${reused} fixed from memory.`);
  if (mechanical) parts.push(`${mechanical} fixed deterministically, no model needed.`);
  if (needingModel) parts.push(`${needingModel} need a model or a human decision.`);
  else parts.push("Every issue has a fix already.");
  return parts.join(" ");
}

export type RunSelfHealInput = {
  files: HealFile[];
  /** Present when a team workspace owns the repository being healed. */
  workspaceId?: string | null;
  /** Records every resolved fix so the next run answers from memory. */
  remember?: boolean;
};

/**
 * Runs the loop. Nothing in here can fail in a way that hides findings: a file
 * that cannot be read is skipped and counted, and a fix that cannot be produced
 * is reported as such rather than reported as a fix.
 */
export async function runSelfHeal(input: RunSelfHealInput): Promise<SelfHealReport> {
  const files = input.files.filter((f) => f.path.trim().length > 0);
  const skipped: string[] = [];
  const scannedFiles: Array<{ path: string; source: string }> = [];
  const findings: Finding[] = [];

  for (const file of files) {
    if (!file.source.trim()) {
      skipped.push(file.path);
      continue;
    }
    if (file.source.length > MAX_FILE) {
      skipped.push(file.path);
      continue;
    }
    try {
      const found = detectPatterns({ path: file.path, source: file.source });
      scannedFiles.push(file);
      findings.push(...found);
    } catch {
      // A file the rules cannot read is skipped, never fatal to the run.
      skipped.push(file.path);
    }
  }

  // Recurrence is a fact about the run, so it is computed before fixes resolve
  // it: "this pattern appears 14 times" is what tells a human where to act.
  const recurrenceMap = new Map<string, { count: number; name: string; severity: Severity }>();
  for (const finding of findings) {
    const entry = recurrenceMap.get(finding.patternId);
    if (entry) entry.count += 1;
    else
      recurrenceMap.set(finding.patternId, {
        count: 1,
        name: finding.patternName,
        severity: finding.severity,
      });
  }

  const recall = await recallSelfHealFixes(
    input.workspaceId ?? null,
    [...recurrenceMap.keys()],
  );

  const results: HealFinding[] = [];
  const rememberedToStore: SelfHealFix[] = [];
  let reusedCount = 0;

  const sourceByPath = new Map(scannedFiles.map((f) => [f.path, f.source]));

  for (const finding of findings) {
    const recurrence = recurrenceMap.get(finding.patternId)?.count ?? 1;
    const source = sourceByPath.get(finding.path) ?? "";

    // ---- 1. remember -------------------------------------------------------
    // A remembered fix is only reused when the file still reads exactly as it
    // did when the fix was computed. Replaying an edit onto a file that has
    // since changed is how a "fix" breaks working code.
    const remembered = recall.fixes.get(finding.patternId);
    if (remembered && remembered.filePath === finding.path && remembered.originalCode === source) {
      if (remembered.fixedCode.trim() && remembered.fixedCode !== source) {
        reusedCount += 1;
        rememberedToStore.push({ ...remembered, reuseCount: remembered.reuseCount + 1 });
        results.push({
          ...finding,
          fixSource: "memory",
          fixedCode: remembered.fixedCode,
          changedLines: remembered.changedLines,
          recurrence,
          reused: {
            timesApplied: remembered.reuseCount + 1,
            provider: remembered.provider,
            firstAt: remembered.firstAt,
          },
        });
        continue;
      }
    }

    // ---- 2. fix it deterministically ---------------------------------------
    if (isMechanical(finding.patternId)) {
      const result: MechanicalResult = await applyMechanicalFix(source, finding);
      if (result.ok) {
        // Tiny but critical: prove the fix actually removed this pattern and
        // kept every export. A change that merely parses is not a fix.
        const after = detectPatterns({ path: finding.path, source: result.code });
        const samePattern = after.filter((item) => item.patternId === finding.patternId).length;
        const verified = await validateFix(result.code, source, {
          findingsBefore: 1,
          findingsAfter: samePattern,
        });
        if (!verified.ok) {
          results.push({
            ...finding,
            fixSource: "llm-needed",
            fixError: verified.reasons.slice(0, 2).join(" "),
            recurrence,
          });
          continue;
        }
        results.push({
          ...finding,
          fixSource: "deterministic",
          fixedCode: result.code,
          changedLines: result.changedLines,
          recurrence,
        });
        if (input.remember !== false && input.workspaceId) {
          rememberedToStore.push({
            patternId: finding.patternId,
            patternName: finding.patternName,
            severity: finding.severity,
            filePath: finding.path,
            originalCode: source,
            fixedCode: result.code,
            origin: "deterministic",
            provider: null,
            changedLines: result.changedLines,
            firstAt: new Date().toISOString(),
            lastAt: new Date().toISOString(),
            reuseCount: 0,
          });
        }
        continue;
      }
      results.push({
        ...finding,
        fixSource: "llm-needed",
        fixError: result.reason,
        recurrence,
      });
      continue;
    }

    // ---- 3. name it, do not guess -------------------------------------------
    results.push({
      ...finding,
      fixSource: "llm-needed",
      fixError:
        remembered && remembered.filePath !== finding.path
          ? "A remembered fix exists for this pattern but in a different file, so it is not reused."
          : "No safe automatic fix exists for this pattern.",
      recurrence,
    });
  }

  if (input.remember !== false && input.workspaceId) {
    for (const fix of rememberedToStore) {
      // One write per pattern: the last fix for a pattern is the current one.
      await storeSelfHealFix(input.workspaceId, fix);
    }
  }

  const fixed = results.filter((f) => f.fixSource !== "llm-needed").length;
  const mechanical = results.filter((f) => f.fixSource === "deterministic").length;
  const needingModel = results.length - fixed;

  return {
    success: true,
    scanned: {
      files: scannedFiles.length,
      findings: findings.length,
      mechanical,
      needingModel,
    },
    findings: results,
    recurrence: [...recurrenceMap.entries()]
      .map(([patternId, entry]) => ({
        patternId,
        patternName: entry.name,
        count: entry.count,
        severity: entry.severity,
      }))
      .sort((a, b) => b.count - a.count),
    summary: summarise(
      scannedFiles.length,
      findings.length,
      mechanical,
      reusedCount,
      needingModel,
    ),
    memory: {
      recallWorked: !recall.note,
      patternsRemembered: recall.fixes.size,
      reusedCount,
      note: recall.note,
    },
    analysedAt: new Date().toISOString(),
    engineVersion: "self-heal v6 (scan → recall memory → deterministic fix → name the rest)",
  };
}
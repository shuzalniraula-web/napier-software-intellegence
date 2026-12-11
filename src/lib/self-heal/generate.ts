/**
 * The model half of self-heal: ask for the minimal edit, then prove it is one.
 *
 * This is the only part of the loop that can be unavailable — it needs a
 * provider key. Everything else (scan, recall, deterministic fixes) works with
 * no key at all, which is why that is the default path and this is the fallback.
 *
 * Nothing the model says is trusted. The answer must be plain code, it must
 * parse as TypeScript, and it must differ from the original. Anything else comes
 * back as a failure with its reason, never as a stored "fix".
 */

import { fixDiff, validateFix } from "@/lib/fix-validation";
import type { StoredKey } from "@/lib/byok.server";
import type { Severity } from "@/lib/detection/rules";

const CODE_SYSTEM = [
  "You are Napier's self-healing system working on Napier's own TypeScript source.",
  "You return code, never prose.",
  "",
  "Rules:",
  "1. Make the MINIMAL edit that removes the named anti-pattern.",
  "2. Keep every existing signature, export, and behaviour that the pattern does not touch.",
  "3. Do not add dependencies, comments explaining the fix, or TODO markers.",
  "4. Do not re-format untouched lines.",
  "",
  "Reply with ONLY the corrected code. No markdown fences, no commentary, no explanation.",
].join("\n");

/**
 * Enough for a real source file, small enough that the request always reaches
 * the provider. When the file is longer, the head is sent and the caller is told
 * how much was covered so the fix is reviewed with that in mind.
 */
const MAX_CONTEXT_CHARS = 20_000;

/** Truncates to a line boundary, reporting what was kept. */
export function boundContext(source: string): { code: string; truncatedTo: string | null } {
  if (source.length <= MAX_CONTEXT_CHARS) return { code: source, truncatedTo: null };
  const lines = source.split("\n");
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > MAX_CONTEXT_CHARS) break;
    kept.push(line);
    size += line.length + 1;
  }
  return { code: kept.join("\n"), truncatedTo: `${kept.length} line(s)` };
}

export type GeneratedFix = {
  ok: boolean;
  fixedCode?: string;
  diff?: string;
  changedLines?: number;
  provider?: string | null;
  truncatedTo?: string | null;
  /** Why the generation did not produce a usable fix. */
  error?: string;
};

/**
 * Asks the resolved model for a fix and validates the answer.
 *
 * A provider failure and a rejected answer are different things: the first is
 * "we could not ask", the second is "we asked and the answer was not usable".
 * Both come back as ok:false, but only the second carries a validation reason,
 * and neither is ever stored.
 */
export async function generateModelFix(
  model: StoredKey,
  input: {
    patternId: string;
    patternName: string;
    severity: Severity;
    filePath?: string;
    codeContext: string;
  },
): Promise<GeneratedFix> {
  const { chatWithUserKey, AiKeyError } = await import("@/lib/byok.server");
  const bounded = boundContext(input.codeContext);

  const prompt = [
    `PATTERN: ${input.patternName} (${input.patternId}, severity: ${input.severity})`,
    input.filePath ? `FILE: ${input.filePath}` : "",
    "",
    "ORIGINAL SOURCE:",
    bounded.code,
    "",
    "Return the corrected source for this file. Code only.",
  ]
    .filter(Boolean)
    .join("\n");

  let candidate: string;
  try {
    candidate = await chatWithUserKey(model, CODE_SYSTEM, prompt);
  } catch (error) {
    if (error instanceof AiKeyError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "The model could not be reached. Please try again." };
  }

  const validated = await validateFix(candidate, bounded.code);
  if (!validated.ok) {
    return {
      ok: false,
      error: `The model returned something that is not a usable fix: ${validated.reasons.join("; ")}`,
    };
  }

  return {
    ok: true,
    fixedCode: validated.code,
    diff: fixDiff(bounded.code.trim(), validated.code),
    changedLines: validated.changedLines,
    provider: model.provider ?? null,
    ...(bounded.truncatedTo ? { truncatedTo: bounded.truncatedTo } : {}),
  };
}
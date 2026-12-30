/**
 * Deterministic fixes for the mechanical subset of findings.
 *
 * A mechanical fix is one where the correct edit is already known from the
 * pattern itself, so no model call and no judgement is involved. This module
 * produces those edits; `rules.ts` decides which findings are mechanical.
 *
 * A fix that cannot be produced deterministically returns null, and the caller
 * is expected to fall back to the model rather than guess.
 */

import { validateFix } from "@/lib/fix-validation";
import type { Finding } from "./rules";

/** Replaces the region `line..endLine` with `replacement`. */
function splice(source: string, line: number, endLine: number, replacement: string[]): string {
  const lines = source.split("\n");
  lines.splice(line - 1, endLine - line + 1, ...replacement);
  return lines.join("\n");
}

function indentOf(line: string) {
  return /^\s*/.exec(line)?.[0] ?? "";
}

/**
 * Exposed credential → an environment read.
 *
 * The literal is replaced with process.env.<NAME>; the actual value is never
 * written anywhere by Napier. A human still has to set that environment
 * variable, and the fix says so in the stored evidence.
 */
function fixExposedSecret(source: string, finding: Finding): string[] | null {
  const lines = source.split("\n");
  const original = lines[finding.line - 1];
  if (!original) return null;
  const variable = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(original)?.[1] ?? "";
  const named = /\b(api[_-]?key|secret|token|password|passwd|credential|private[_-]?key|access[_-]?key)\b\s*[:=]/i.exec(original)?.[1];
  const envName = (variable || named || "NAPIER_SECRET")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, "_")
    .replace(/^_|_$/g, "");
  return [
    original.replace(
      /(["'`])([^"'`]{12,})\1/g,
      `process.env.${envName} ?? ""`,
    ),
  ];
}

/** `catch (e) {}` → logs the error and rethrows nothing it cannot handle. */
function fixEmptyCatch(source: string, finding: Finding): string[] {
  const lines = source.split("\n");
  const open = lines[finding.line - 1] ?? "";
  const close = lines[finding.endLine - 1] ?? "";
  // Preserve the author's indentation and the catch parameter name.
  const indent = indentOf(open);
  const param = /catch\s*\(\s*(\w+)/.exec(open)?.[1] ?? "error";
  const oneLiner = /\{\s*\}/.test(open.trim());
  if (oneLiner) {
    return [
      `${open.slice(0, open.lastIndexOf("{") + 1)}`,
      `${indent}  console.error(${param});`,
      `${indent}}`,
    ];
  }
  const inner = indentOf(lines[finding.line] ?? `${indent}  `) || `${indent}  `;
  return [
    ...lines.slice(finding.line - 1, finding.line),
    `${inner}console.error(${param});`,
    ...lines.slice(finding.line, finding.endLine),
  ];
}

/** Removes the whole import statement of an unused import. */
function fixUnusedImport(source: string, finding: Finding): string[] | null {
  const lines = source.split("\n");
  const statement = lines[finding.line - 1];
  if (statement === undefined) return null;
  // Keep the import when it binds more than the one unused name.
  if (/\{/.test(statement) && /,\s*\w/.test(statement)) return null;
  return [];
}

/**
 * Wraps an unguarded `fetch` in a try/catch that logs the failure.
 * The call itself is untouched: only its surrounding structure changes.
 */
function fixUnguardedFetch(source: string, finding: Finding): string[] | null {
  const lines = source.split("\n");
  const call = lines[finding.line - 1];
  if (call === undefined) return null;
  const indent = indentOf(call);
  const inner = `${indent}  `;
  // The statement may span lines; wrap whole statements from `line` to `endLine`.
  const end = finding.endLine;
  const before = lines.slice(finding.line - 1, end);
  return [
    `${indent}try {`,
    ...before.map((l) => `${inner}${l}`),
    `${indent}} catch (error) {`,
    `${inner}  console.error(error);`,
    `${inner}  throw error;`,
    `${indent}}`,
  ];
}

const FIXERS: Record<string, (source: string, finding: Finding) => string[] | null> = {
  "exposed-secret": fixExposedSecret,
  "empty-catch": fixEmptyCatch,
  "unused-import": fixUnusedImport,
  "unguarded-fetch": fixUnguardedFetch,
};

export type MechanicalResult =
  | { ok: true; code: string; changedLines: number }
  | { ok: false; reason: string };

/**
 * Produces the deterministic fix for a mechanical finding, or explains why not.
 *
 * The result is validated exactly like a model answer: it must parse and it
 * must differ from the original. A deterministic fix that fails validation is
 * reported as a failure rather than stored.
 */
export async function applyMechanicalFix(source: string, finding: Finding): Promise<MechanicalResult> {
  const fixer = FIXERS[finding.patternId];
  if (!fixer)
    return { ok: false, reason: `No deterministic fix is defined for ${finding.patternId}.` };

  let replacement: string[] | null;
  try {
    replacement = fixer(source, finding);
  } catch (error) {
    return {
      ok: false,
      reason: `The deterministic fix failed: ${error instanceof Error ? error.message : "unknown error"}`,
    };
  }
  if (!replacement)
    return { ok: false, reason: `${finding.patternName} has no safe mechanical fix for this site.` };

  const candidate =
    finding.patternId === "unused-import"
      ? splice(source, finding.line, finding.line, replacement)
      : splice(source, finding.line, finding.endLine, replacement);

  const validation = await validateFix(candidate, source);
  if (!validation.ok)
    return {
      ok: false,
      reason: `The deterministic fix was rejected before it could be stored: ${validation.reasons.join("; ")}`,
    };
  return { ok: true, code: validation.code, changedLines: validation.changedLines };
}

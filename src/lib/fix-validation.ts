/**
 * Fix validation: what makes a generated fix acceptable.
 *
 * A language model will cheerfully return prose, a partial snippet, a fenced
 * code block, or the original file unchanged. Any of those would be stored as a
 * "fix" and the loop would congratulate itself for a change that does nothing.
 *
 * This module decides, deterministically and before anything is persisted,
 * whether a candidate is real code, whether it parses, and whether it actually
 * differs from the original. It runs on the edge: the TypeScript compiler is
 * already in the worker bundle, so there is nothing extra to ship.
 */

import type TS from "typescript";
import { loadParser, loadedTsModule } from "@/lib/analysis/parse";

/** Names a file exports, in source order, from real syntax — not a regex guess. */
function exportedNames(source: string, tsModule: typeof TS): string[] {
  const file = tsModule.createSourceFile(
    "exports.tsx",
    source,
    tsModule.ScriptTarget.Latest,
    true,
    tsModule.ScriptKind.TSX,
  );
  const names: string[] = [];
  for (const statement of file.statements) {
    const exported = tsModule.canHaveModifiers(statement)
      ? (tsModule.getModifiers(statement) ?? []).some(
          (modifier) => modifier.kind === tsModule.SyntaxKind.ExportKeyword,
        )
      : false;
    if (!exported) continue;
    if (tsModule.isFunctionDeclaration(statement) && statement.name) {
      names.push(statement.name.text);
    } else if (tsModule.isClassDeclaration(statement) && statement.name) {
      names.push(statement.name.text);
    } else if (tsModule.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (tsModule.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    }
  }
  return names.sort();
}

export type FixValidation = {
  /** True only when the candidate is code, parses, and differs from the original. */
  ok: boolean;
  /** Fences and surrounding prose removed, ready to store. */
  code: string;
  reasons: string[];
  /** Diagnostic text from the parser, truncated. Empty when it parsed clean. */
  parseError: string | null;
  changedLines: number;
};

/** Strips ``` fences and any leading prose the model wrapped the code in. */
export function stripCodeFences(raw: string): string {
  let text = raw.trim();
  // Drop an opening fence with an optional language hint.
  text = text.replace(/^```[a-zA-Z0-9+#-]*\s*\n?/, "");
  // Drop a trailing fence.
  text = text.replace(/\n?```\s*$/, "");
  return text.trim();
}

/**
 * The compiler is loaded through the shared loader in `analysis/parse.ts`.
 *
 * Importing "typescript" here instead produces a different object on the edge:
 * its methods exist, so `createSourceFile` appears to work, but the module's
 * internals are undefined and the first real call fails with
 * "Cannot read properties of undefined (reading 'parseSourceFile')". The
 * instance `loadParser()` builds is the one the rest of the product already
 * uses successfully, so it is the only one worth calling.
 */
async function ts(): Promise<typeof TS | null> {
  await loadParser();
  return loadedTsModule();
}

/**
 * Counts the lines inside the changed region.
 *
 * A positional comparison reports every line after an insertion as different, so
 * adding one line to a 400-line file reports 400 changed lines. Bracket the diff
 * with the shared prefix and suffix and count only what is between them.
 */
function changedLineCount(before: string, after: string): number {
  const left = before.split("\n").map((line) => line.trimEnd());
  const right = after.split("\n").map((line) => line.trimEnd());
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
  let endLeft = left.length - 1;
  let endRight = right.length - 1;
  while (endLeft >= start && endRight >= start && left[endLeft] === right[endRight]) {
    endLeft -= 1;
    endRight -= 1;
  }
  return Math.max(0, endLeft - start + 1) + Math.max(0, endRight - start + 1);
}

/**
 * Validates a candidate fix against the original source.
 *
 * A candidate is accepted only when all three hold:
 *   1. it is non-empty code with no leftover fence markers,
 *   2. it parses as TypeScript with no syntax errors,
 *   3. it differs from the original by at least one line.
 *
 * Failing any of them returns ok:false with the reason, so the caller can say
 * exactly why a fix was rejected instead of storing something useless.
 *
 * A parse failure that cannot be loaded (the compiler itself failing to load)
 * is reported as a validation failure with the reason, never as a pass: an
 * unchecked fix must not be stored as a checked one.
 */
export async function validateFix(
  candidate: string,
  original: string,
  options: { findingsBefore?: number; findingsAfter?: number } = {},
): Promise<FixValidation> {
  const reasons: string[] = [];
  const code = stripCodeFences(candidate);

  if (!code) {
    return {
      ok: false,
      code: "",
      reasons: ["The fix is empty."],
      parseError: null,
      changedLines: 0,
    };
  }
  if (/```/.test(code))
    reasons.push("The fix still contains markdown fences, so it is not plain code.");

  if (!code.includes("\n") && code.split(" ").length <= 3)
    reasons.push("The fix is too short to be a code change.");

  let parseError: string | null = null;
  let tsModule: typeof TS | null = null;
  try {
    tsModule = await ts();
    if (!tsModule) throw new Error("The TypeScript compiler could not be loaded.");
    const sourceFile = tsModule.createSourceFile(
      "fix-candidate.tsx",
      code,
      tsModule.ScriptTarget.Latest,
      true,
      tsModule.ScriptKind.TSX,
    );
    // parseDiagnostics is the internal list the syntactic parser fills in; the
    // public getPreEmitDiagnostics needs a program and therefore a compiler host.
    const diagnostics = (
      sourceFile as unknown as { parseDiagnostics: TS.Diagnostic[] }
    ).parseDiagnostics;
    if (diagnostics?.length) {
      parseError = tsModule
        .flattenDiagnosticMessageText(diagnostics[0]!.messageText, " ")
        .slice(0, 300);
      reasons.push(`The fix does not parse as TypeScript: ${parseError}`);
    }
  } catch (error) {
    // The parser could not be loaded, so the syntax check never ran. A fix that
    // was never checked must not be presented as a verified one.
    parseError = `The TypeScript parser could not be loaded: ${error instanceof Error ? error.message : "unknown error"}`;
    reasons.push(parseError);
    const changedLines = changedLineCount(original.trim(), code.trim());
    return { ok: false, code, reasons, parseError, changedLines };
  }

  const trimmedOriginal = original.trim();
  const changedLines = changedLineCount(trimmedOriginal, code.trim());

  if (trimmedOriginal === code.trim())
    reasons.push("The fix is identical to the original, so it changes nothing.");

  // Exports must survive. Losing an export silently breaks every importer —
  // the exact failure Napier exists to prevent.
  if (!parseError && tsModule) {
    const before = exportedNames(trimmedOriginal, tsModule);
    const after = exportedNames(code, tsModule);
    const lost = before.filter((name) => !after.includes(name));
    if (lost.length)
      reasons.push(`The fix removes exported name(s) ${lost.join(", ")} — other files import them.`);
  }

  // The bug must actually be gone. A change that parses but leaves the finding
  // in place is not a fix, however different the file looks.
  if (
    options.findingsBefore !== undefined &&
    options.findingsAfter !== undefined &&
    options.findingsAfter >= options.findingsBefore
  )
    reasons.push(
      `The fix does not remove the problem: ${options.findingsBefore} finding(s) before, ${options.findingsAfter} after.`,
    );

  const ok =
    !parseError &&
    changedLines > 0 &&
    !/```/.test(code) &&
    code.length > 0 &&
    !reasons.some(
      (reason) =>
        reason.startsWith("The fix removes exported") ||
        reason.startsWith("The fix does not remove the problem"),
    );
  return { ok, code, reasons, parseError, changedLines };
}

/**
 * Builds a unified diff, capped so it stays readable.
 *
 * The change is bracketed by the lines the two versions share: everything up to
 * the first difference is context, everything from the last difference back is
 * context. Only the middle is emitted as removals and insertions.
 *
 * A greedy line matcher gets this wrong. It advanced the "before" pointer first,
 * so a closing brace that both sides share was printed as a removal and then
 * again as an insertion — the diff claimed a change that never happened.
 */
export function fixDiff(before: string, after: string, maxLines = 80): string {
  const left = before.split("\n");
  const right = after.split("\n");

  // Longest common prefix.
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start])
    start += 1;

  // Longest common suffix, never reaching back into the prefix.
  let endLeft = left.length - 1;
  let endRight = right.length - 1;
  while (endLeft >= start && endRight >= start && left[endLeft] === right[endRight]) {
    endLeft -= 1;
    endRight -= 1;
  }

  const removed = left.slice(start, endLeft + 1);
  const added = right.slice(start, endRight + 1);
  const out: string[] = [
    "--- a/file",
    "+++ b/file",
    `@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@`,
  ];
  for (const line of removed) out.push(`- ${line}`);
  for (const line of added) out.push(`+ ${line}`);
  if (removed.length + added.length > maxLines)
    out.push(`… ${removed.length + added.length} changed lines, showing the first ${maxLines}`);
  return out.slice(0, maxLines + 3).join("\n");
}
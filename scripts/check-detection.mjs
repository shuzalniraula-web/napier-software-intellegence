/** Verifies detection finds real bugs and mechanical fixes actually fix them. */
const BAD = [
  "import { helper } from '@/lib/helper';",
  "import { unused } from '@/lib/unused';",
  "",
  "export async function load(url: string) {",
  "  const response = await fetch(url);",
  "  const config = response.config as any;",
  "  return helper(config);",
  "}",
  "",
  "export function risky() {",
  "  try {",
  "    return doThing();",
  "  } catch (e) {}",
  "}",
  "",
  "export function quiet() {",
  "  try {",
  "    return doThing();",
  "  } catch (e) {",
  "    swallowed = true;",
  "  }",
  "  return null;",
  "}",
].join("\n");

const GOOD = [
  "import { helper } from '@/lib/helper';",
  "",
  "export async function load(url: string) {",
  "  try {",
  "    const response = await fetch(url);",
  "    return helper(response);",
  "  } catch (error) {",
  "    console.error(error);",
  "    throw error;",
  "  }",
  "}",
].join("\n");

const { detectPatterns, isMechanical } = await import("../src/lib/detection/rules.ts");
const { applyMechanicalFix } = await import("../src/lib/detection/mechanical-fixes.ts");

console.log("=== DETECTION ON DELIBERATELY BAD CODE ===");
const findings = detectPatterns({ path: "src/sample.ts", source: BAD });
let failed = 0;
for (const f of findings) {
  console.log(
    `  ${f.severity.padEnd(8)} ${f.patternId.padEnd(16)} line ${String(f.line).padEnd(4)} mechanical=${String(f.mechanical).padEnd(5)} ${f.evidence.slice(0, 60)}`,
  );
}
const expected = ["empty-catch", "silent-catch", "unguarded-fetch", "any-cast", "unused-import"];
for (const id of expected) if (!findings.some((f) => f.patternId === id)) { console.log(`  MISSING: ${id}`); failed += 1; }
const falsePositives = findings.filter((f) => !expected.includes(f.patternId));
if (falsePositives.length) { console.log(`  UNEXPECTED: ${falsePositives.map((f) => f.patternId).join(", ")}`); failed += 1; }

console.log("\n=== DETECTION ON CLEAN CODE (must be quiet) ===");
const clean = detectPatterns({ path: "src/clean.ts", source: GOOD });
console.log("  findings:", clean.length, clean.length === 0 ? "(correct)" : `WRONG: ${clean.map((f) => f.patternId).join(", ")}`);
if (clean.length) failed += 1;

console.log("\n=== MECHANICAL FIXES ===");
const fixed = await applyMechanicalFix(BAD, findings.find((f) => f.patternId === "empty-catch"));
console.log("  empty-catch ->", fixed.ok ? `FIXED (${fixed.changedLines} line(s) changed)` : `NOT FIXED: ${fixed.reason}`);
if (fixed.ok) {
  const catchLines = fixed.code.split("\n").filter((l) => /catch \(e\)/.test(l));
  console.log("     catch lines now:", JSON.stringify(catchLines));
  if (!/console\.error\(e\)/.test(fixed.code)) { console.log("     WRONG: no console.error"); failed += 1; }
  if (/catch \(e\) \{\s*\}/.test(fixed.code)) { console.log("     WRONG: catch still empty"); failed += 1; }
  // A 3-line insert must not report a whole-file diff.
  if (fixed.changedLines > 6) { console.log(`     WRONG: ${fixed.changedLines} lines changed for a 3-line fix`); failed += 1; }
  console.log(`     changedLines: ${fixed.changedLines} (expect ~3-5)`);
}
const fetchFix = await applyMechanicalFix(BAD, findings.find((f) => f.patternId === "unguarded-fetch"));
console.log("  unguarded-fetch ->", fetchFix.ok ? `FIXED (${fetchFix.changedLines} lines)` : `NOT FIXED: ${fetchFix.reason}`);
if (fetchFix.ok && !/try \{/.test(fetchFix.code)) { console.log("     WRONG: no try added"); failed += 1; }
const unusedFix = await applyMechanicalFix(BAD, findings.find((f) => f.patternId === "unused-import"));
console.log("  unused-import ->", unusedFix.ok ? `FIXED (${unusedFix.changedLines} lines)` : `NOT FIXED: ${unusedFix.reason}`);
if (unusedFix.ok && /unused/.test(unusedFix.code)) { console.log("     WRONG: unused still present"); failed += 1; }

console.log("=== SUMMARY ===");
console.log(failed === 0 ? "ALL DETECTION AND FIX CASES PASS" : `${failed} CASE(S) FAILED`);
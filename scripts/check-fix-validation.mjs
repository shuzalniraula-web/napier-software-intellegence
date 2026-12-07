/** Proves the fix validator rejects what it must and accepts real code. */
import { validateFix, fixDiff, stripCodeFences } from "../src/lib/fix-validation.ts";

const original = [
  "export async function load(url: string) {",
  "  try {",
  "    return await fetch(url);",
  "  } catch (e) {}",
  "}",
].join("\n");

const good = [
  "export async function load(url: string) {",
  "  try {",
  "    return await fetch(url);",
  "  } catch (e) {",
  "    console.error(e);",
  "  }",
  "}",
].join("\n");

const fenced = "```typescript\n" + good + "\n```";
const prose =
  "Here is the fixed code you asked for. I have made the minimal change and preserved every signature.";
const broken = "export async function load(url: string) {\n  try {";
const unchanged = original;

const cases = [
  ["real fix", good],
  ["fenced", fenced],
  ["prose", prose],
  ["syntax error", broken],
  ["unchanged", unchanged],
];

let failures = 0;
for (const [name, candidate] of cases) {
  const r = await validateFix(candidate, original);
  const expectedOk = name === "real fix" || name === "fenced";
  const pass = r.ok === expectedOk;
  if (!pass) failures += 1;
  console.log(
    (pass ? "PASS  " : "FAIL  ") +
      name.padEnd(13) +
      " ok=" + String(r.ok).padEnd(5) +
      " changed=" + String(r.changedLines).padEnd(3) +
      " " + (r.parseError ?? r.reasons[0] ?? "clean parse").slice(0, 64),
  );
}

console.log("\nstripCodeFences removes both markers:", stripCodeFences(fenced) === good ? "yes" : "NO");
// A shared trailing brace must not be reported as a change. It was, until the
// greedy matcher was replaced with a common prefix/suffix bracket.
const expectedDiff = [
  "--- a/file",
  "+++ b/file",
  "@@ -4,1 +4,3 @@",
  "-   } catch (e) {}",
  "+   } catch (e) {",
  "+     console.error(e);",
  "+   }",
].join("\n");
const actualDiff = fixDiff(original.trim(), good.trim());
console.log("fixDiff exact match:", actualDiff === expectedDiff ? "yes" : "NO");
if (actualDiff !== expectedDiff) console.log(actualDiff);
console.log(failures === 0 ? "\nALL VALIDATOR CASES PASS" : `\n${failures} CASE(S) WRONG`);
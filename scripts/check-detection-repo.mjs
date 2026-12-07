/** Scans the whole repository: are the rules trustworthy, or just noisy? */
import { readdirSync, lstatSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { detectPatterns } from "../src/lib/detection/rules.ts";

const root = "src";
const paths = [];
const walk = (dir) => {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules") continue;
    const full = join(dir, e);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    // POSIX: the engine and these rules share path helpers.
    const p = relative(root, full).split("\\").join("/");
    if (st.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(p)) paths.push({ path: p, full });
  }
};
walk(root);

const all = [];
for (const file of paths) {
  const source = readFileSync(file.full, "utf8");
  all.push(...detectPatterns({ path: file.path, source }));
}

const byPattern = {};
for (const f of all) byPattern[f.patternId] = (byPattern[f.patternId] ?? 0) + 1;
const byFile = {};
for (const f of all) byFile[f.path] = (byFile[f.path] ?? 0) + 1;

console.log(`scanned ${paths.length} TypeScript files`);
console.log("findings:", all.length);
console.log("\nby pattern:");
Object.entries(byPattern).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${k.padEnd(16)} ${v}`));
console.log("\nnoisiest files (top 8):");
Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k, v]) => console.log(`  ${v.toString().padStart(4)}  ${k}`));
console.log("\nsample high-severity findings:");
all.filter((f) => f.severity === "high" || f.severity === "critical").slice(0, 6).forEach((f) =>
  console.log(`  ${f.patternId.padEnd(16)} ${f.path}:${f.line}  ${f.evidence.slice(0, 60)}`),
);
const noiseRate = (all.length / paths.length).toFixed(2);
console.log(`\nfindings per file: ${noiseRate}`);
console.log(noiseRate > 2 ? "NOISY — too many findings to review" : all.length < 5 ? "SUSPICIOUSLY QUIET" : "REASONABLE — reviewable volume");
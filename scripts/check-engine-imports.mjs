/** Correct probe: reads the fields that actually exist. */
import { readdirSync, lstatSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  analyzeRepository,
  MAX_SOURCE_BYTES,
  wantsContent,
} from "../src/lib/analysis/engine.server.ts";
import { isSourcePath } from "../src/lib/analysis/resolve.ts";
import { loadParser } from "../src/lib/analysis/parse.ts";

await loadParser(); // sets module state; returns void by design
console.log("parser state set: ok\n");

const root = process.argv[2] ?? "src/lib";
const paths = [];
const contents = new Map();
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    if (entry === ".git" || entry === "node_modules" || entry === ".output") continue;
    const full = join(dir, entry);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) walk(full);
    else {
      // POSIX paths only: the engine's dirname() uses lastIndexOf("/"), and Windows
      // backslashes silently break every relative import.
      const path = relative(root, full).split("\\").join("/");
      paths.push(path);
      if (wantsContent(path, stat.size)) contents.set(path, readFileSync(full, "utf8"));
    }
  }
};
walk(root);

const a = await analyzeRepository({ ref: "local", paths, contents, skipped: 0 });

console.log(`ROOT: ${root}  |  files analyzed: ${a.files.length}`);
console.log("stats:", JSON.stringify(a.stats));
console.log("symbolRelations (the dependency edges):", a.symbolRelations?.length ?? 0);
console.log("cycles:", a.cycles?.length ?? 0);
console.log("dataFlows:", a.dataFlows?.length ?? 0);
console.log("services:", a.services?.length ?? 0);
console.log("limitations:");
(a.limitations ?? []).forEach((l) => console.log("   -", l));

console.log("\n--- IMPORTS ON ONE REAL FILE ---");
const sample = a.files.find((f) => /blast-radius\.ts$/.test(f.path)) ?? a.files[0];
console.log("file:", sample.path);
console.log("total imports parsed:", sample.imports?.length ?? 0);
(sample.imports ?? []).slice(0, 12).forEach((i) =>
  console.log(`   kind=${String(i.kind).padEnd(10)} resolved=${String(i.resolved ?? i.target ?? "-").padEnd(40)} raw=${i.raw ?? i.specifier ?? i.module ?? JSON.stringify(i).slice(0, 60)}`),
);
console.log("unresolved on this file:", (sample.unresolved ?? []).length);

const kinds = {};
for (const f of a.files)
  for (const i of f.imports ?? []) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1;
console.log("\nIMPORT KIND TOTALS ACROSS ALL FILES:", JSON.stringify(kinds));

const resolved = a.files.filter((f) => (f.imports ?? []).some((i) => i.kind === "internal"));
console.log("files with >=1 internal import:", resolved.length, "of", a.files.length);
if (resolved[0])
  console.log("example:", resolved[0].path, "->", JSON.stringify((resolved[0].imports ?? []).filter((i) => i.kind === "internal").slice(0, 3)));
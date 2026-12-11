/**
 * Nykst engine benchmark — Rust vs TypeScript on this repository.
 *
 * Both harnesses use identical import-extraction regexes, identical path
 * resolution, identical deduplication and identical blast-radius thresholds.
 * Only the implementation language and runtime differ. Results are compared
 * for exact parity; BENCHMARK.md is generated from the measured output.
 *
 * Run: npm run benchmark:engines
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUST_BIN_CANDIDATES = [
  join(ROOT, "rust-engine", "target", "release", "bench"),
  join(ROOT, "rust-engine", "target", "release", "bench.exe"),
];
const RUST_BIN = RUST_BIN_CANDIDATES.find((p) => existsSync(p)) ?? RUST_BIN_CANDIDATES[0];

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  "coverage",
  "vendor",
  ".output",
  ".vinxi",
  ".tanstack",
]);
const EXTENSIONS = new Set(["ts", "tsx", "js", "jsx"]);
const TARGETS = [
  "src/lib/blast-radius.ts",
  "src/lib/rust-engine.ts",
  "src/lib/graph-data.ts",
  "src/lib/mcp.server.ts",
];

// ── TypeScript harness ───────────────────────────────────────────────────────

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
      continue;
    }
    if (EXTENSIONS.has(entry.name.split(".").pop() ?? "")) {
      out.push(full.slice(ROOT.length + 1).replace(/\\/g, "/"));
    }
  }
  return out;
}

// Mirrors graph::parse_ts_import / parse_py_import / parse_go_import /
// parse_rs_import, including the one-edge-per-line priority order.
function parseImports(content, from) {
  const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const resolveSpecifier = (spec) => {
    if (spec.startsWith("/")) return spec;
    if (spec.startsWith(".")) return dir ? `${dir}/${spec}` : spec;
    return spec;
  };

  const lines = content.split(/\r?\n/);
  const edges = [];
  for (const raw of lines) {
    const line = raw.trim();
    let spec = null;

    let m = /import\s+(?:[\w*,\s{}]+\s+from\s+)["']([^"']+)["']/.exec(line);
    if (m) spec = m[1];
    if (!spec) {
      m = /require\(\s*["']([^"']+)["']\s*\)/.exec(line);
      if (m) spec = m[1];
    }
    if (!spec) {
      m = /^\s*import\s+([\w.]+)/.exec(line);
      if (m) spec = m[1];
    }
    if (!spec) {
      m = /^\s*from\s+([\w.]+)\s+import/.exec(line);
      if (m) spec = m[1];
    }
    if (!spec) {
      m = /["']([^"']+)["']/.exec(line);
      if (m && (m[1].includes(".") || m[1].startsWith("/"))) spec = m[1];
    }
    if (!spec) {
      m = /^\s*use\s+([\w:]+)/.exec(line);
      if (m) spec = m[1];
    }
    if (spec) edges.push(resolveSpecifier(spec));
  }
  return edges;
}

function normalize(input) {
  const parts = [];
  for (const part of input.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function canonicalize(from, spec, files) {
  let base;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) {
    const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
    base = normalize(`${dir}/${spec}`);
  } else if (spec.startsWith("/")) base = normalize(spec.replace(/^\/+/, ""));
  else if (spec.includes("/") || spec.includes("@")) base = normalize(spec);
  else return null;

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
  ];
  return candidates.find((c) => files.has(c)) ?? null;
}

function levelOf(n) {
  if (n === 0) return "low";
  if (n <= 3) return "moderate";
  if (n <= 10) return "high";
  return "critical";
}

function runTypeScript() {
  const parseStart = performance.now();
  const paths = walk(ROOT);
  const files = new Set(paths);
  const adjacency = new Map();
  let edges = 0;

  for (const from of [...paths].sort()) {
    const content = readFileSync(join(ROOT, from), "utf8");
    const targets = new Set();
    for (const spec of parseImports(content, from)) {
      const target = canonicalize(from, spec, files);
      if (target) targets.add(target);
    }
    if (targets.size) adjacency.set(from, targets);
    edges += targets.size;
  }
  const parseMs = performance.now() - parseStart;

  const incoming = new Map();
  for (const [from, targets] of adjacency) {
    for (const to of targets) {
      if (!incoming.has(to)) incoming.set(to, new Set());
      incoming.get(to).add(from);
    }
  }

  const blastStart = performance.now();
  const results = TARGETS.map((target) => {
    if (!files.has(target)) throw new Error(`benchmark target missing: ${target}`);
    const direct = [...(incoming.get(target) ?? [])].sort();
    const directSet = new Set(direct);
    const visited = new Set();
    const stack = [target];
    const all = [];
    while (stack.length) {
      const current = stack.pop();
      for (const source of incoming.get(current) ?? []) {
        if (!visited.has(source)) {
          visited.add(source);
          all.push(source);
          stack.push(source);
        }
      }
    }
    const transitive = all.filter((p) => !directSet.has(p)).sort();
    return {
      target,
      direct,
      transitive,
      level: levelOf(transitive.length),
      runtime_dependents: direct.length + transitive.length,
    };
  });
  const blastMs = performance.now() - blastStart;

  return {
    engine: "typescript",
    files_scanned: files.size,
    edges,
    parse_ms: parseMs,
    blast_ms: blastMs,
    results,
  };
}

// ── Compare and publish ──────────────────────────────────────────────────────

if (!existsSync(RUST_BIN)) {
  console.error(`Rust benchmark binary missing: ${RUST_BIN}`);
  console.error("Build it with: cd rust-engine && cargo build --release --bin bench");
  process.exit(1);
}

const rustRaw = execFileSync(RUST_BIN, [ROOT], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
});
const rust = JSON.parse(rustRaw);
const ts = runTypeScript();

const failures = [];
if (rust.files_scanned !== ts.files_scanned) {
  failures.push(`files_scanned: rust=${rust.files_scanned} ts=${ts.files_scanned}`);
}
if (rust.edges !== ts.edges) failures.push(`edges: rust=${rust.edges} ts=${ts.edges}`);

const byTarget = new Map(rust.results.map((r) => [r.target, r]));
for (const tsResult of ts.results) {
  const rustResult = byTarget.get(tsResult.target);
  if (!rustResult) {
    failures.push(`rust missing target ${tsResult.target}`);
    continue;
  }
  for (const field of ["direct", "transitive"]) {
    const a = JSON.stringify(rustResult[field]);
    const b = JSON.stringify(tsResult[field]);
    if (a !== b) {
      failures.push(
        `${tsResult.target} ${field} differs: rust=${rustResult[field].length} ts=${tsResult[field].length}`,
      );
    }
  }
  if (rustResult.level !== tsResult.level) {
    failures.push(`${tsResult.target} level: rust=${rustResult.level} ts=${tsResult.level}`);
  }
  if (rustResult.runtime_dependents !== tsResult.runtime_dependents) {
    failures.push(
      `${tsResult.target} runtime_dependents: rust=${rustResult.runtime_dependents} ts=${tsResult.runtime_dependents}`,
    );
  }
}

const parity = failures.length === 0 ? "PASS" : "FAIL";
const fmt = (n) => `${n.toFixed(3)} ms`;
const fmtPaths = (paths) => (paths.length ? `\`${paths.join("`, `")}\`` : "_(none)_");

console.log("Nykst engine benchmark — Rust vs TypeScript on this repository");
console.log("=".repeat(72));
console.log(
  `Files scanned: ${rust.files_scanned} (both)   Import edges: ${rust.edges} (both)`,
);
console.log(`Rust    parse ${fmt(rust.parse_ms)}  blast ${fmt(rust.blast_ms)}`);
console.log(`TS      parse ${fmt(ts.parse_ms)}  blast ${fmt(ts.blast_ms)}`);
console.log("=".repeat(72));
for (const t of ts.results) {
  const r = byTarget.get(t.target);
  console.log(
    `${t.target}: ${t.runtime_dependents} dependents (${r?.level ?? "?"}) — parity ${r && JSON.stringify(r.direct) === JSON.stringify(t.direct) && JSON.stringify(r.transitive) === JSON.stringify(t.transitive) ? "OK" : "MISMATCH"}`,
  );
}
console.log(`PARITY: ${parity}`);
if (failures.length) {
  for (const f of failures) console.error(`  - ${f}`);
}

// ── Publish BENCHMARK.md from measured values only ───────────────────────────

let nodeVersion = process.version;
let rustVersion = "unavailable";
let commit = "unavailable";
for (const rustc of [
  "rustc",
  join(homedir(), ".cargo", "bin", "rustc"),
  join(homedir(), ".cargo", "bin", "rustc.exe"),
]) {
  try {
    rustVersion = execFileSync(rustc, ["--version"], { encoding: "utf8" }).trim();
    break;
  } catch {
    /* try the next installation path */
  }
}
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
} catch {
  /* keep honest fallback label */
}

const rows = ts.results
  .map((t) => {
    const r = byTarget.get(t.target);
    return `| \`${t.target}\` | ${r?.runtime_dependents ?? "?"} | ${t.runtime_dependents} | ${r?.level ?? "?"} | ${t.level} | ${r?.direct.length ?? "?"} / ${r?.transitive.length ?? "?"} | ${t.direct.length} / ${t.transitive.length} |`;
  })
  .join("\n");

const details = ts.results
  .map((t) => {
    const r = byTarget.get(t.target);
    return `### \`${t.target}\`\n\n| Output | Rust engine | TypeScript engine |\n| --- | --- | --- |\n| Direct dependents | ${fmtPaths(r?.direct ?? [])} | ${fmtPaths(t.direct)} |\n| Transitive dependents | ${fmtPaths(r?.transitive ?? [])} | ${fmtPaths(t.transitive)} |\n| Blast level | \`${r?.level ?? "?"}\` | \`${t.level}\` |\n| Runtime dependents | ${r?.runtime_dependents ?? "?"} | ${t.runtime_dependents} |\n`;
  })
  .join("\n");

const report = `# Nykst engine benchmark: Rust vs TypeScript

Generated by \`npm run benchmark:engines\` on ${new Date().toISOString().slice(0, 10)} from commit \`${commit}\`.
This file is produced from measured output. Re-run the command to reproduce it.

## Environment

- Node: ${nodeVersion}
- Rust: ${rustVersion}
- Repository: this one (\`src/\`, \`tests/\`, \`scripts/\`), excluding vendored and build directories.

## Method

Both engines read the same files from disk and apply the same rules:

1. Import extraction: the Rust engine's \`graph::parse_imports\` regexes (TS \`import … from\`, \`require()\`, and one-edge-per-line priority) are reimplemented line-for-line in TypeScript.
2. Path resolution: \`./\` and \`../\` joined to the importer directory, \`@/\` mapped to \`src/\`, extension probing \`.ts/.tsx/.js/.jsx\` and \`/index.*\`.
3. Graph: one deduplicated edge per importing file and target.
4. Blast radius: direct incoming dependents plus transitive incoming dependents, with levels 0 → low, 1–3 → moderate, 4–10 → high, 11+ → critical.
5. Timing: wall-clock around the parse/graph phase and around the blast-radius phase, measured independently in each runtime.

This measures deterministic analysis throughput and output equality. It does **not** measure network I/O, model calls, UI rendering or database access.

## Corpus

Both engines scanned **${rust.files_scanned}** source files and built **${rust.edges}** resolved import edges.

| Phase | Rust | TypeScript |
| --- | --- | --- |
| Parse + graph | ${fmt(rust.parse_ms)} | ${fmt(ts.parse_ms)} |
| Blast radius (${TARGETS.length} targets) | ${fmt(rust.blast_ms)} | ${fmt(ts.blast_ms)} |

## Blast-radius outputs, side by side

| Changed file | Rust dependents | TS dependents | Rust level | TS level | Rust direct / transitive | TS direct / transitive |
| --- | ---: | ---: | --- | --- | --- | --- |
${rows}

## Full outputs

${details}

## Equality verdict

${parity === "PASS" ? "PASS — every target has byte-identical direct dependents, transitive dependents, level and dependent count in both engines." : `FAIL — ${failures.length} mismatch(es):\n${failures.map((f) => `- ${f}`).join("\n")}`}

## Interpreting this

The compiler-run Rust binary and the Node TypeScript harness both produce the same deterministic verdicts on the same repository; the table above is the evidence. The point of the Rust layer is not that a regex parser cannot be written in TypeScript — it can, and this benchmark proves it — but that the authoritative engine is compiled, measured, independently testable and callable from Go gRPC and WASM without an AI key.
`;

writeFileSync(join(ROOT, "BENCHMARK.md"), report, "utf8");

if (failures.length) process.exit(1);

/**
 * Tokenless deterministic structural gate for CI.
 *
 * Uses the compiled Rust engine's real guard verdict (blast_radius +
 * verdict_from_radius) on the changed TypeScript/JavaScript files. No MCP
 * token, no model, no network. The hosted gate with consequence memory remains
 * available through gate/nykst-gate.mjs when NYKST_TOKEN is configured.
 *
 * Run: node scripts/gate-offline.mjs
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = [
  join(ROOT, "rust-engine", "target", "release", "bench"),
  join(ROOT, "rust-engine", "target", "release", "bench.exe"),
].find((p) => existsSync(p));
const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function changedFiles() {
  const attempts = [
    ["diff", "--name-only"], // local uncommitted work
    ["diff", "--cached", "--name-only"], // staged work
    ["diff", "--name-only", "origin/main...HEAD"], // pull requests
    ["diff", "--name-only", "HEAD~1", "HEAD"], // pushes to main
  ];
  for (const args of attempts) {
    try {
      const out = git(args);
      const files = out
        .split("\n")
        .map((f) => f.trim())
        .filter(Boolean)
        .filter((f) => EXTENSIONS.some((e) => f.endsWith(e)))
        .filter((f) => !f.startsWith("public/vendor/") && f !== "src/routeTree.gen.ts")
        .slice(0, 25);
      if (files.length) return { files, base: args.slice(2).join(" ") };
    } catch {
      /* try the next ref pair */
    }
  }
  return { files: [], base: "no source diff found" };
}

if (!BIN) {
  console.error("Rust gate binary missing. Build: cd rust-engine && cargo build --release --bin bench");
  process.exit(2);
}

const { files, base } = changedFiles();
if (!files.length) {
  console.log(`nykst offline gate · CLEAR\n  no gated source files changed (${base})`);
  process.exit(0);
}

let blocked = 0;
const lines = [`nykst offline gate · ${files.length} file(s) checked against ${base}`];
for (const file of files) {
  try {
    const raw = execFileSync(BIN, ["--gate", file], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    const report = JSON.parse(raw);
    const flag = report.verdict === "block" ? "BLOCK" : report.verdict === "warn" ? "WARN " : "CLEAR";
    lines.push(
      `  ${flag}  ${file}  ${report.runtime_dependents} dependent(s), level ${report.level}`,
    );
    if (report.verdict === "block") {
      blocked += 1;
      lines.push(`         direct: ${report.direct.join(", ") || "(none)"}`);
      lines.push(`         transitive: ${report.transitive.join(", ") || "(none)"}`);
    }
  } catch (error) {
    lines.push(`  ERROR ${file}: ${error.message}`);
    blocked += 1;
  }
}

console.log(lines.join("\n"));
if (blocked) {
  console.error(`nykst offline gate blocked ${blocked} change(s). Fix importers or re-shape the edit.`);
  process.exit(1);
}

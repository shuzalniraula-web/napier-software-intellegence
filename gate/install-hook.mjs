#!/usr/bin/env node
/**
 * Installs the Nykst gate as a local pre-push hook, so a blocked change is
 * stopped on the developer's machine before it ever reaches the remote.
 *   node gate/install-hook.mjs            # install into .git/hooks/pre-push
 *   node gate/install-hook.mjs --remove   # remove it again
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const marker = "# nykst-gate-hook";
const repoRoot = resolve(process.cwd(), ".git");
const hooksDir = resolve(repoRoot, "hooks");
const hookPath = resolve(hooksDir, "pre-push");

if (!existsSync(repoRoot)) {
  console.error("Not a git repository (no .git directory).");
  process.exit(1);
}

const hookBlock = [
  "",
  `${marker}`,
  'echo "nykst gate · checking this push against Nykst…"',
  'node "$(git rev-parse --show-toplevel)/gate/nykst-gate.mjs" --base origin/HEAD || {',
  '  echo "nykst gate says BLOCK — push rejected. Fix the change or run with --json for the report."',
  "  exit 1",
  "}",
  "",
].join("\n");

if (process.argv.includes("--remove")) {
  if (existsSync(hookPath)) {
    const current = readFileSync(hookPath, "utf8");
    const cleaned = current
      .split("\n")
      .filter((line) => !line.includes(marker) && !line.includes("nykst-gate"))
      .join("\n");
    if (cleaned.trim()) writeFileSync(hookPath, cleaned);
    else rmSync(hookPath, { force: true });
  }
  console.log("Removed the Nykst pre-push hook.");
  process.exit(0);
}

mkdirSync(hooksDir, { recursive: true });
if (existsSync(hookPath)) {
  const current = readFileSync(hookPath, "utf8");
  if (current.includes(marker)) {
    console.log("The Nykst pre-push hook is already installed.");
    process.exit(0);
  }
  appendFileSync(hookPath, hookBlock);
} else {
  writeFileSync(hookPath, `#!/bin/sh${hookBlock}`, { mode: 0o755 });
}
console.log(
  [
    "Installed the Nykst pre-push hook.",
    "  Export NYKST_TOKEN (and NYKST_GITHUB_TOKEN for first-run mapping) before pushing.",
    "  Remove it with: node gate/install-hook.mjs --remove",
  ].join("\n"),
);
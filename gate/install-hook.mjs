#!/usr/bin/env node
/**
 * Installs the Napier gate as a local pre-push hook, so a blocked change is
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

const marker = "# napier-gate-hook";
const legacyMarker = "# nykst-gate-hook";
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
  'echo "napier gate · checking this push against Napier…"',
  'node "$(git rev-parse --show-toplevel)/gate/napier-gate.mjs" --base origin/HEAD || {',
  '  echo "napier gate says BLOCK — push rejected. Fix the change or run with --json for the report."',
  "  exit 1",
  "}",
  "",
].join("\n");

if (process.argv.includes("--remove")) {
  if (existsSync(hookPath)) {
    const current = readFileSync(hookPath, "utf8");
    if (current.includes(marker) || current.includes(legacyMarker)) {
      // Drop the whole gate block, not just lines spelling the marker: the
      // messages say "napier gate" with a space, so a marker-only filter once
      // left a stub behind that still exited 1 and blocked every push.
      const cleaned = current
        .split("\n")
        .filter(
          (line) =>
            !line.includes(marker) &&
            !line.includes(legacyMarker) &&
            !/nykst|napier gate/i.test(line) &&
            !line.includes("gate/nykst") &&
            !line.includes("gate/napier") &&
            !line.includes("exit 1") &&
            line.trim() !== "}",
        )
        .join("\n");
      const meaningful = cleaned
        .split("\n")
        .filter((line) => line.trim() && !line.startsWith("#!"));
      if (meaningful.length) writeFileSync(hookPath, cleaned);
      else rmSync(hookPath, { force: true });
    } else {
      rmSync(hookPath, { force: true });
    }
  }
  // Never claim removal: prove it.
  if (existsSync(hookPath)) {
    console.error("Could not remove the Napier pre-push hook. Delete it by hand:");
    console.error(`  ${hookPath}`);
    process.exit(1);
  }
  console.log("Removed the Napier pre-push hook.");
  process.exit(0);
}

mkdirSync(hooksDir, { recursive: true });
if (existsSync(hookPath)) {
  const current = readFileSync(hookPath, "utf8");
  if (current.includes(marker) || current.includes(legacyMarker)) {
    console.log("The Napier pre-push hook is already installed.");
    process.exit(0);
  }
  appendFileSync(hookPath, hookBlock);
} else {
  writeFileSync(hookPath, `#!/bin/sh${hookBlock}`, { mode: 0o755 });
}
console.log(
  [
    "Installed the Napier pre-push hook.",
    "  Export NAPIER_TOKEN (and NAPIER_GITHUB_TOKEN for first-run mapping) before pushing.",
    "  Remove it with: node gate/install-hook.mjs --remove",
  ].join("\n"),
);
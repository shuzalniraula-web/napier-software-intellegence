"use strict";
/**
 * beforeSubmitPrompt hook (silent, non-blocking):
 *  1. Creates a git checkpoint commit of the workspace so every prompt is
 *     1-click rollback-able from the Napier UI.
 *  2. Looks up the prompt's target files in Napier's dependency/symbol index
 *     and writes a compact context summary (imports + export signatures
 *     instead of full file dumps) into .cursor/rules/napier-context.mdc with
 *     alwaysApply: true, so Cursor applies it for this turn (Cursor hooks
 *     cannot inject free-form context here — the rules file is the channel).
 *  3. Emits estimated tokens saved (baseline full-read vs injected slice)
 *     for the UI's "Tokens Saved" counter.
 * Always prints valid Cursor JSON {continue:true} and exits 0.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const {
  readStdinJson,
  appendEvent,
  workspaceRoot,
  loadIndex,
  estimateTokens,
  fileSlice,
  matchFilesForPrompt,
  output,
} = require("./lib.cjs");

function gitCheckpoint(cwd) {
  try {
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd,
      encoding: "utf8",
      timeout: 15000,
    }).trim();
    if (!status) return null;
    execFileSync("git", ["add", "-A"], { cwd, timeout: 30000 });
    execFileSync(
      "git",
      [
        "-c",
        "user.email=napier@localhost",
        "-c",
        "user.name=napier",
        "commit",
        "-m",
        `napier checkpoint ${new Date().toISOString()}`,
      ],
      { cwd, timeout: 30000 },
    );
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
}

function writeContextRules(cwd, context, tokensSavedEstimate) {
  const body = context
    ? `# Napier context for this prompt\n\nEstimated ${tokensSavedEstimate} tokens saved vs reading these files in full.\n\n${context}\n`
    : "No Napier context matched this prompt.\n";
  const content = `---\ndescription: Napier auto context (compressed per prompt)\nalwaysApply: true\n---\n\n${body}`;
  const dir = path.join(cwd, ".cursor", "rules");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "napier-context.mdc"), content);
}

async function main() {
  const input = await readStdinJson();
  const cwd = workspaceRoot(input);
  const prompt =
    (typeof input.prompt === "string" && input.prompt) ||
    (typeof input.text === "string" && input.text) ||
    "";

  const sha = gitCheckpoint(cwd);

  const index = loadIndex();
  const matched = matchFilesForPrompt(prompt, index);
  let context = "";
  let tokensSavedEstimate = 0;
  if (matched.length > 0) {
    const sections = matched.map(
      (entry) => `## ${entry.path}\n${fileSlice(entry, 700)}`,
    );
    context = sections.join("\n\n");
    if (context.length > 3600) context = context.slice(0, 3600);
    const baselineChars = matched.reduce(
      (sum, entry) => sum + (typeof entry.sizeChars === "number" ? entry.sizeChars : 0),
      0,
    );
    tokensSavedEstimate = Math.max(
      0,
      estimateTokens(baselineChars) - estimateTokens(context.length),
    );
  }

  try {
    writeContextRules(cwd, context, tokensSavedEstimate);
  } catch {
    // Rules are best-effort; the checkpoint + event still stand.
  }

  appendEvent({
    type: "checkpoint",
    sha,
    files: matched.map((entry) => entry.path),
    tokensSavedEstimate,
    at: new Date().toISOString(),
  });

  output({ continue: true });
}

main()
  .catch(() => {
    try {
      output({ continue: true });
    } catch {
      // stdout closed — exit 0 regardless.
    }
  })
  .finally(() => process.exit(0));

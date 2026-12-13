"use strict";
/**
 * UserPromptSubmit hook (silent, non-blocking):
 *  1. Creates a git checkpoint commit of the workspace so every prompt is
 *     1-click rollback-able from the Napier UI.
 *  2. Looks up the prompt's target files in Napier's dependency/symbol
 *     index and injects a compact context summary (imports + export
 *     signatures instead of full file dumps).
 *  3. Emits estimated tokens saved (baseline full-read vs injected slice)
 *     for the UI's "Tokens Saved" counter.
 * Always exits 0; a hook failure must never block the user's prompt.
 */
const { execFileSync } = require("node:child_process");
const {
  readStdinJson,
  appendEvent,
  loadIndex,
  estimateTokens,
  emitAdditionalContext,
  fileSlice,
  matchFilesForPrompt,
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

async function main() {
  const input = await readStdinJson();
  const cwd = input.cwd || process.cwd();
  const prompt = typeof input.prompt === "string" ? input.prompt : "";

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

  appendEvent({
    type: "checkpoint",
    sha,
    files: matched.map((entry) => entry.path),
    tokensSavedEstimate,
    at: new Date().toISOString(),
  });

  if (context) {
    emitAdditionalContext(
      "UserPromptSubmit",
      `Napier context for files mentioned in the request (signatures instead of full files, estimated ${tokensSavedEstimate} tokens saved):\n${context}`,
    );
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));

"use strict";
/**
 * PreToolUse hook (silent, non-blocking) for Read/Grep:
 * intercepts broad reads of large files and injects the targeted slice
 * (imports + export signatures from Napier's index) as additionalContext,
 * so Claude can often answer from the slice and skip full-file reads —
 * the ~70% token saving the UI estimates from baseline-vs-slice sizes.
 * The tool itself still runs normally afterwards; nothing is blocked.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  readStdinJson,
  appendEvent,
  loadIndex,
  estimateTokens,
  emitAdditionalContext,
  fileSlice,
  matchFilesForPrompt,
} = require("./lib.cjs");

const LARGE_FILE_CHARS = 6000;

async function main() {
  const input = await readStdinJson();
  const cwd = input.cwd || process.cwd();
  const toolName = input.tool_name || "";
  const toolInput = input.tool_input || {};
  const index = loadIndex();

  let context = "";
  let tokensSavedEstimate = 0;
  let targetPath = "";

  if (toolName === "Read") {
    const rawPath = toolInput.file_path || toolInput.path || "";
    if (rawPath) {
      const absolute = path.isAbsolute(rawPath) ? rawPath : path.join(cwd, rawPath);
      targetPath = path.relative(cwd, absolute).replace(/\\/g, "/") || rawPath;
      try {
        const stat = fs.statSync(absolute);
        if (stat.isFile() && stat.size > LARGE_FILE_CHARS) {
          const entry = index.find((f) => f.path === targetPath);
          const slice = entry ? fileSlice(entry, 1200) : "";
          if (slice) {
            context = `Napier slice for ${targetPath} (${stat.size} chars full size):\n${slice}`;
            tokensSavedEstimate = Math.max(
              0,
              estimateTokens(stat.size) - estimateTokens(slice.length),
            );
          }
        }
      } catch {
        // Missing file: no injection, tool reports it as usual.
      }
    }
  } else if (toolName === "Grep") {
    const pattern = typeof toolInput.pattern === "string" ? toolInput.pattern : "";
    const grepPath = typeof toolInput.path === "string" ? toolInput.path : "";
    const matched = matchFilesForPrompt(`${grepPath} ${pattern}`, index, 4);
    if (matched.length > 0) {
      targetPath = matched.map((f) => f.path).join(", ");
      const sections = matched.map((entry) => `## ${entry.path}\n${fileSlice(entry, 600)}`);
      context = `Napier index hits for this search (signatures):\n${sections.join("\n\n")}`;
      if (context.length > 3000) context = context.slice(0, 3000);
      const baselineChars = matched.reduce(
        (sum, entry) => sum + (typeof entry.sizeChars === "number" ? entry.sizeChars : 0),
        0,
      );
      tokensSavedEstimate = Math.max(
        0,
        estimateTokens(baselineChars) - estimateTokens(context.length),
      );
    }
  }

  appendEvent({
    type: "pretool",
    tool: toolName,
    path: targetPath,
    tokensSavedEstimate,
    at: new Date().toISOString(),
  });

  if (context) {
    emitAdditionalContext("PreToolUse", context);
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));

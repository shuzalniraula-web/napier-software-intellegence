"use strict";
/**
 * preToolUse hook (silent) for Read/Grep:
 * intercepts broad reads of large files and DENIES the full read with an
 * agent_message carrying the targeted slice (imports + export signatures
 * from Napier's index) — Cursor continues from the slice, so the full file
 * never enters context: the ~70% token saving the UI estimates from
 * baseline-vs-slice sizes. Small reads and misses pass through untouched
 * ({permission:"allow"}). Always valid JSON, always exit 0.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  readStdinJson,
  appendEvent,
  workspaceRoot,
  loadIndex,
  estimateTokens,
  fileSlice,
  matchFilesForPrompt,
  toolPath,
  output,
} = require("./lib.cjs");

const LARGE_FILE_CHARS = 6000;

async function main() {
  const input = await readStdinJson();
  const cwd = workspaceRoot(input);
  const toolName = input.tool_name || input.toolName || "";
  const toolInput = input.tool_input || input.toolInput || {};
  const index = loadIndex();

  let agentMessage = "";
  let tokensSavedEstimate = 0;
  let targetPath = "";

  if (toolName === "Read") {
    const rawPath = toolPath(toolInput);
    if (rawPath) {
      const absolute = path.isAbsolute(rawPath) ? rawPath : path.join(cwd, rawPath);
      targetPath = path.relative(cwd, absolute).replace(/\\/g, "/") || rawPath;
      try {
        const stat = fs.statSync(absolute);
        if (stat.isFile() && stat.size > LARGE_FILE_CHARS) {
          const entry = index.find((f) => f.path === targetPath);
          const slice = entry ? fileSlice(entry, 1200) : "";
          if (slice) {
            agentMessage =
              `Napier compressed this read: ${targetPath} is ${stat.size} chars. ` +
              `Use this slice instead of the full file (if you need a specific body, read that range):\n${slice}`;
            tokensSavedEstimate = Math.max(
              0,
              estimateTokens(stat.size) - estimateTokens(slice.length),
            );
          }
        }
      } catch {
        // Missing file: allow; the tool reports it as usual.
      }
    }
  } else if (toolName === "Grep") {
    const pattern =
      (typeof toolInput.pattern === "string" && toolInput.pattern) ||
      (typeof toolInput.query === "string" && toolInput.query) ||
      "";
    const grepPath = toolPath(toolInput);
    const matched = matchFilesForPrompt(`${grepPath} ${pattern}`, index, 4);
    if (matched.length > 0) {
      targetPath = matched.map((f) => f.path).join(", ");
      const sections = matched.map((entry) => `## ${entry.path}\n${fileSlice(entry, 600)}`);
      let context = sections.join("\n\n");
      if (context.length > 3000) context = context.slice(0, 3000);
      agentMessage =
        `Napier index hits for this search (signatures — search these files specifically):\n${context}`;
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

  if (agentMessage) {
    output({
      permission: "deny",
      agent_message: agentMessage,
      user_message: "Napier serving a compressed slice instead of the full read (tokens saved).",
    });
  } else {
    output({ permission: "allow" });
  }
}

main()
  .catch(() => {
    try {
      output({ permission: "allow" });
    } catch {
      // stdout closed — exit 0 regardless.
    }
  })
  .finally(() => process.exit(0));

"use strict";
/**
 * postToolUse hook (silent, non-blocking):
 * streams the edited file's git diff to the Napier bridge via the events
 * file, so the web UI updates live (diff viewer, modified-files list).
 * Always prints {} and exits 0.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const {
  readStdinJson,
  appendEvent,
  workspaceRoot,
  toolPath,
  output,
} = require("./lib.cjs");

function gitDiff(cwd, filePath) {
  try {
    const diff = execFileSync(
      "git",
      ["diff", "HEAD", "--no-color", "--", filePath],
      { cwd, encoding: "utf8", timeout: 20000, maxBuffer: 1024 * 1024 },
    );
    return diff.length > 12000 ? diff.slice(0, 12000) + "\n…(diff truncated)" : diff;
  } catch {
    return "";
  }
}

async function main() {
  const input = await readStdinJson();
  const cwd = workspaceRoot(input);
  const toolInput = input.tool_input || input.toolInput || {};
  const rawPath = toolPath(toolInput);
  if (rawPath) {
    const relative = path.isAbsolute(rawPath)
      ? path.relative(cwd, rawPath).replace(/\\/g, "/")
      : rawPath.replace(/\\/g, "/");
    const diff = gitDiff(cwd, relative);
    appendEvent({
      type: "diff",
      tool: input.tool_name || input.toolName || "",
      path: relative,
      diff,
      at: new Date().toISOString(),
    });
  }
  output({});
}

main()
  .catch(() => {
    try {
      output({});
    } catch {
      // stdout closed — exit 0 regardless.
    }
  })
  .finally(() => process.exit(0));

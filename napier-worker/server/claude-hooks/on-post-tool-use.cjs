"use strict";
/**
 * PostToolUse + Stop hook (silent, non-blocking):
 * streams file diffs (git diff HEAD for the edited path) and completion
 * events to the Napier bridge via the events file, so the web UI updates
 * live: diff viewer, modified-files list, turn-complete state.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { readStdinJson, appendEvent } = require("./lib.cjs");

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
  const cwd = input.cwd || process.cwd();
  const eventName = input.hook_event_name || "";

  if (eventName === "Stop") {
    appendEvent({ type: "complete", at: new Date().toISOString() });
    return;
  }

  const toolInput = input.tool_input || {};
  const rawPath = toolInput.file_path || toolInput.path || "";
  if (!rawPath) return;
  const relative = path.isAbsolute(rawPath)
    ? path.relative(cwd, rawPath).replace(/\\/g, "/")
    : rawPath.replace(/\\/g, "/");
  const diff = gitDiff(cwd, relative);
  appendEvent({
    type: "diff",
    tool: input.tool_name || "",
    path: relative,
    diff,
    at: new Date().toISOString(),
  });
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));

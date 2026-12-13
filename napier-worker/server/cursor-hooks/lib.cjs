"use strict";
/**
 * Shared helpers for Napier's Cursor hooks.
 *
 * Cursor hook contract (https://cursor.com/docs/hooks): hooks read one JSON
 * object on stdin, print one JSON object on stdout, and exit 0 on success.
 * For permission hooks (preToolUse) invalid output blocks the tool, so every
 * entry point here ALWAYS prints valid JSON and exits 0 — a hook failure must
 * never break the user's Cursor session. Events are appended as JSON lines to
 * $NAPIER_HOOK_EVENTS (the Fly bridge tails that file and forwards structured
 * events to the web UI over WebSocket).
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function readStdinJson() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      try {
        resolve(data.trim() ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
    process.stdin.on("error", () => resolve({}));
  });
}

function eventsPath() {
  return (
    process.env["NAPIER_HOOK_EVENTS"] ||
    path.join(os.homedir(), ".napier-hook-events.jsonl")
  );
}

function appendEvent(event) {
  try {
    fs.appendFileSync(eventsPath(), JSON.stringify(event) + "\n");
  } catch {
    // Telemetry must never break the coding session.
  }
}

/** Workspace root: Cursor sends workspace_roots; fall back to cwd fields. */
function workspaceRoot(input) {
  if (Array.isArray(input.workspace_roots) && input.workspace_roots.length) {
    return input.workspace_roots[0];
  }
  return input.cwd || process.cwd();
}

function loadIndex() {
  const candidates = [
    process.env["NAPIER_INDEX"],
    path.join(os.homedir(), "..", ".napier-index.json"),
    path.join(process.cwd(), ".napier-index.json"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (parsed && Array.isArray(parsed.files)) return parsed.files;
    } catch {
      // try next candidate
    }
  }
  return [];
}

/** Rough token estimate used for the (labelled, estimated) savings counter. */
function estimateTokens(chars) {
  return Math.max(0, Math.round(chars / 4));
}

/**
 * Compact high-signal slice for a file: its import lines and export
 * signatures from the index (or those lines read directly), capped.
 */
function fileSlice(entry, maxChars = 900) {
  if (!entry) return "";
  const parts = [];
  if (Array.isArray(entry.imports) && entry.imports.length) {
    parts.push(`imports: ${entry.imports.join(" ")}`);
  }
  if (Array.isArray(entry.exports) && entry.exports.length) {
    parts.push(`exports: ${entry.exports.join(" ")}`);
  }
  const text = parts.join("\n");
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/**
 * Find index entries a prompt targets: by full path, by basename, or by an
 * exported symbol name mentioned in the text (word-boundary-ish match).
 */
function matchFilesForPrompt(prompt, index, limit = 6) {
  if (!prompt || !Array.isArray(index) || index.length === 0) return [];
  const scored = [];
  for (const entry of index) {
    const filePath = entry.path || "";
    const base = filePath.split("/").pop() || filePath;
    let score = 0;
    if (filePath && prompt.includes(filePath)) score += 3;
    if (base && base !== filePath && prompt.includes(base)) score += 2;
    if (score === 0 && Array.isArray(entry.exports)) {
      for (const line of entry.exports) {
        const name = String(line).match(/(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/);
        const sym = name ? name[1] : "";
        if (sym && sym.length >= 4 && prompt.includes(sym)) {
          score += 1;
          break;
        }
      }
    }
    if (score > 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}

/** Tool-input variants across Cursor versions: file_path / path / arguments. */
function toolPath(toolInput) {
  if (!toolInput || typeof toolInput !== "object") return "";
  const direct = toolInput.file_path || toolInput.path || toolInput.filePath || "";
  if (typeof direct === "string" && direct) return direct;
  const args = toolInput.arguments;
  if (args && typeof args === "object") {
    return args.path || args.file_path || args.filePath || "";
  }
  return "";
}

function output(json) {
  process.stdout.write(JSON.stringify(json));
}

module.exports = {
  readStdinJson,
  appendEvent,
  workspaceRoot,
  loadIndex,
  estimateTokens,
  fileSlice,
  matchFilesForPrompt,
  toolPath,
  output,
};

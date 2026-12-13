"use strict";
/**
 * stop hook (silent, non-blocking):
 * emits a turn-complete event so the web UI clears its working state.
 * Always prints {} and exits 0.
 */
const { readStdinJson, appendEvent, output } = require("./lib.cjs");

async function main() {
  await readStdinJson();
  appendEvent({ type: "complete", at: new Date().toISOString() });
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

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Encoding/typo regression guard: the deployed Worker domain must be spelled
 * correctly everywhere, and no double-encoded UTF-8 mojibake may ship.
 * (The live-health URL typo `intelegence` previously produced a stale 404
 * incident in the Organization status header.)
 */
const SCAN_DIRS = ["src", "supabase", "scripts"];
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".output", ".wrangler"]);
const MOJIBAKE = [/â€/, /Â·/, /â€™/, /ï»¿/];

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(ts|tsx|js|jsx|sql|json|toml|css|html|md)$/.test(entry)) yield full;
  }
}

describe("encoding guard (typo + mojibake)", () => {
  test("no 'intelegence' typo anywhere in source/config", () => {
    const hits: string[] = [];
    for (const dir of SCAN_DIRS) {
      for (const file of walk(dir)) {
        const text = readFileSync(file, "utf8");
        if (text.includes("intelegence")) hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });

  test("no mojibake sequences anywhere in source", () => {
    const hits: string[] = [];
    for (const dir of SCAN_DIRS) {
      for (const file of walk(dir)) {
        const text = readFileSync(file, "utf8");
        if (MOJIBAKE.some((re) => re.test(text))) hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });
});

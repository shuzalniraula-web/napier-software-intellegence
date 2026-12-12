import { describe, expect, test } from "bun:test";
import { safeTruncate, sanitizeUnicode } from "../src/lib/unicode";

describe("Unicode safety for Rust JSON", () => {
  test("safeTruncate never cuts a surrogate pair", () => {
    // 😀 is U+1F600 = 2 UTF-16 code units, 1 code point.
    const value = "a".repeat(239) + "😀" + "b";
    const sliced = safeTruncate(value, 240);
    expect(sliced).toBe("a".repeat(239) + "😀");
    expect(JSON.stringify(sliced)).not.toMatch(/\\ud83d(?!\\ude00)/);
    expect(() => JSON.parse(JSON.stringify(sliced))).not.toThrow();
  });

  test("lone surrogates are replaced so serde_json can parse", () => {
    const broken = "hello \ud83d world"; // unmatched high surrogate
    const clean = sanitizeUnicode(broken);
    expect(clean).not.toMatch(/[\uD800-\uDBFF]/);
    expect(clean).toContain("\uFFFD");
    expect(() => JSON.parse(JSON.stringify({ evidence: clean }))).not.toThrow();
  });

  test("naive slice reproduces the original bug (documented)", () => {
    const value = "a".repeat(239) + "😀";
    const broken = value.slice(0, 240); // cuts the pair — exactly the old bug
    expect(JSON.stringify(broken)).toContain("\\ud83d");
  });
});

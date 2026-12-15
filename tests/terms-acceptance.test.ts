import { describe, expect, test } from "bun:test";
import { ACCEPTANCE_SOURCES, isAcceptanceSource, TERMS_VERSION } from "../src/lib/terms-version";

describe("terms acceptance sources", () => {
  test("every connect surface is an accepted source", () => {
    for (const source of [
      "landing",
      "landing-return",
      "team",
      "team-return",
      "native-claude",
      "native-cursor",
    ] as const) {
      expect(isAcceptanceSource(source)).toBe(true);
      expect(ACCEPTANCE_SOURCES).toContain(source);
    }
  });

  test("unknown or non-string sources are rejected", () => {
    expect(isAcceptanceSource("evil")).toBe(false);
    expect(isAcceptanceSource("")).toBe(false);
    expect(isAcceptanceSource(undefined)).toBe(false);
    expect(isAcceptanceSource(42)).toBe(false);
    expect(isAcceptanceSource(null)).toBe(false);
  });

  test("version is a dated stamp that changes when terms change", () => {
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

import { describe, expect, test } from "bun:test";
import { computePartHealth, pathMatches, workspaceHealth } from "../src/lib/part-health";

const now = Date.parse("2026-11-28T12:00:00Z");
const signal = (overrides: Record<string, unknown> = {}) => ({
  path: "src/checkout/retry.ts",
  repository: "octo/shop",
  severity: "warning",
  occurred_at: "2026-11-28T11:00:00Z",
  source: "github",
  ...overrides,
});

describe("live part health", () => {
  test("path matching is folder-aware and normalized", () => {
    expect(pathMatches("src\\checkout\\retry.ts", "src/checkout")).toBe(true);
    expect(pathMatches("src/ads/banner.ts", "src/checkout")).toBe(false);
  });

  test("a part with no signals is healthy", () => {
    const [part] = computePartHealth([], ["src/checkout/retry.ts"], now);
    expect(part?.score).toBe(100);
    expect(part?.label).toBe("healthy");
  });

  test("recent critical signals dominate older warnings", () => {
    const [part] = computePartHealth(
      [
        signal({ severity: "warning", occurred_at: "2026-11-01T00:00:00Z" }),
        signal({ severity: "critical", occurred_at: "2026-11-28T11:30:00Z" }),
      ],
      ["src/checkout/retry.ts"],
      now,
    );
    expect(part?.critical).toBe(1);
    expect(part?.warnings).toBe(1);
    expect(part?.score).toBeLessThan(80);
    expect(part?.label).toBe("watch");
  });

  test("workspace health follows the weakest part", () => {
    const parts = computePartHealth(
      [signal({ severity: "error" })],
      ["src/checkout/retry.ts", "src/ads/banner.ts"],
      now,
    );
    expect(workspaceHealth(parts).score).toBe(85);
  });
});

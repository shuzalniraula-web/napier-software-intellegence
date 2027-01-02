import { describe, expect, test } from "bun:test";
import { normalizeLiveUrl } from "../src/lib/monitoring.server";

describe("normalizeLiveUrl canonical Worker host", () => {
  const CANONICAL = "napier-software-intelligence.shuzalniraula.workers.dev";

  test("stale near-miss hosts canonicalize to the real Worker host", () => {
    for (const host of [
      "nykts-software-intellegence.shuzalniraula.workers.dev",
      "napier-software-intellegence.shuzalniraula.workers.dev",
      "nykts-software-intelligence.shuzalniraula.workers.dev",
    ]) {
      const out = normalizeLiveUrl(`https://${host}/`);
      expect(out).not.toBeNull();
      expect(new URL(out!).hostname).toBe(CANONICAL);
    }
  });

  test("correct host and unrelated hosts pass through unchanged", () => {
    expect(new URL(normalizeLiveUrl(`https://${CANONICAL}/mcp`)!).hostname).toBe(CANONICAL);
    expect(new URL(normalizeLiveUrl("https://example.com/health")!).hostname).toBe("example.com");
  });

  test("loopback/private hosts are still rejected", () => {
    expect(normalizeLiveUrl("http://localhost:3000/")).toBeNull();
    expect(normalizeLiveUrl("https://127.0.0.1/")).toBeNull();
  });
});

import { describe, expect, test } from "bun:test";
import { mapConcurrent } from "../src/lib/map-concurrent";

describe("mapConcurrent", () => {
  test("preserves input order regardless of completion order", async () => {
    const delays = [30, 5, 20, 1, 10];
    const out = await mapConcurrent(delays, 5, async (ms, i) => {
      await new Promise((r) => setTimeout(r, ms));
      return i * 100;
    });
    expect(out).toEqual([0, 100, 200, 300, 400]);
  });

  test("never exceeds the concurrency limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapConcurrent([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 8));
      inFlight -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  test("empty input resolves empty; limit above length still works", async () => {
    expect(await mapConcurrent([], 3, async (n: number) => n)).toEqual([]);
    expect(await mapConcurrent([7], 10, async (n) => n + 1)).toEqual([8]);
  });

  test("a rejection propagates instead of being swallowed", async () => {
    await expect(
      mapConcurrent([1, 2, 3], 2, async (n) => {
        if (n === 2) throw new Error("boom");
        return n;
      }),
    ).rejects.toThrow("boom");
  });
});

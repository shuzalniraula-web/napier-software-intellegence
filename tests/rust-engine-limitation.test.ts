import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import {
  authoritativeImpactLevel,
  impactPathsWithRust,
  indexedImpactWithRust,
  resetRustEngineCache,
  rustEngineStatus,
  rustLevelFor,
  RustEngineUnavailableError,
} from "../src/lib/rust-engine";

/**
 * Contract: the authoritative Rust/WASM engine must never be substituted
 * silently. A fallback is allowed only when explicitly requested, and must
 * always be visible through `ok: false` + `limitations[]`.
 */
describe("Rust engine — no silent fallback", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetRustEngineCache();
    // Simulate the authoritative engine being unavailable.
    globalThis.fetch = (async () => new Response("not found", { status: 404 })) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetRustEngineCache();
  });

  test("engine status reports unavailable with a reason", async () => {
    const status = await rustEngineStatus();
    expect(status.available).toBe(false);
    expect(status.engine).toBe("typescript");
    expect(status.reason).toContain("404");
  });

  test("impactPathsWithRust reports engine, ok:false and a visible limitation", async () => {
    const result = await impactPathsWithRust(
      ["a.ts", "b.ts", "c.ts"],
      [{ from: "b.ts", to: "c.ts" }],
      ["c.ts"],
    );
    expect(result.engine).toBe("typescript");
    expect(result.ok).toBe(false);
    expect(result.limitations.length).toBe(1);
    expect(result.limitations[0]).toContain("unavailable");
    expect(result.limitations[0]).toContain("not authoritative");
    expect(Array.isArray(result.paths)).toBe(true);
  });

  test("indexedImpactWithRust reports the limitation instead of returning null alone", async () => {
    const result = await indexedImpactWithRust({ edges: [], roles: [], seeds: [] });
    expect(result.impacts).toBeNull();
    expect(result.engine).toBe("typescript");
    expect(result.ok).toBe(false);
    expect(result.limitations[0]).toContain("not authoritative");
  });

  test("requireRust throws loudly for impact paths", async () => {
    expect(
      impactPathsWithRust(["a.ts"], [], ["a.ts"], 3, true),
    ).rejects.toBeInstanceOf(RustEngineUnavailableError);
  });

  test("requireRust throws loudly for indexed impact", async () => {
    expect(
      indexedImpactWithRust({ edges: [], roles: [], seeds: [], requireRust: true }),
    ).rejects.toBeInstanceOf(RustEngineUnavailableError);
  });

  test("requireRust throws loudly for the level helper", async () => {
    expect(rustLevelFor(1, 0, 10, true)).rejects.toBeInstanceOf(RustEngineUnavailableError);
  });

  test("authoritativeImpactLevel withholds its verdict when Rust is unavailable", async () => {
    expect(
      authoritativeImpactLevel({
        edges: [],
        roles: [0],
        seeds: [0],
        totalFiles: 1,
      }),
    ).rejects.toBeInstanceOf(RustEngineUnavailableError);
  });

  test("authoritativeImpactLevel returns a Rust verdict when WASM answers", async () => {
    resetRustEngineCache();
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([0, 97, 115, 109]).buffer, { status: 200 })) as typeof fetch;
    const originalInstantiate = WebAssembly.instantiate;
    (WebAssembly as unknown as { instantiate: unknown }).instantiate = async () => ({
      instance: {
        exports: {
          memory: new WebAssembly.Memory({ initial: 1 }),
          impact_paths: () => 0,
          impact_indexed: () => 0,
          level_for: () => 2,
        },
      },
    });
    try {
      const result = await authoritativeImpactLevel({
        edges: [],
        roles: [1],
        seeds: [0],
        totalFiles: 10,
      });
      expect(result.level).toBe(2);
      expect(result.impacts).toEqual([]);
    } finally {
      (WebAssembly as unknown as { instantiate: unknown }).instantiate = originalInstantiate;
      resetRustEngineCache();
    }
  });
});

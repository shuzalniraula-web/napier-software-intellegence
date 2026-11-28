import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { levelFor } from "../src/lib/analysis/impact";
import { computePartHealth, type HealthSignal } from "../src/lib/part-health";

const bytes = readFileSync(resolve("public/engine.wasm"));
const module = new WebAssembly.Module(bytes);
const instance = new WebAssembly.Instance(module);
const exports = instance.exports as unknown as {
  memory: WebAssembly.Memory;
  engine_version: () => number;
  impact_paths: (
    edges: number, edgesCount: number, seeds: number, seedsCount: number,
    hops: number, out: number, outCap: number,
  ) => number;
  health_status: (score: number) => number;
  part_health_score: (penalties: number, times: number, len: number, nowMs: number) => number;
  level_for: (runtime: number, entrypoints: number, total: number) => number;
  impact_indexed: (
    edges: number, edgeCount: number, roles: number, roleCount: number,
    seeds: number, seedCount: number, maxDepth: number, out: number, outCap: number,
  ) => number;
};

function writeF64(values: Float64Array) {
  const pages = Math.max(1, Math.ceil(values.byteLength / 65_536));
  const offset = exports.memory.buffer.byteLength;
  exports.memory.grow(pages);
  new Float64Array(exports.memory.buffer, offset, values.length).set(values);
  return offset;
}

function write(values: Uint32Array) {
  const pages = Math.ceil(values.byteLength / 65_536);
  const offset = exports.memory.buffer.byteLength;
  exports.memory.grow(pages);
  new Uint32Array(exports.memory.buffer, offset, values.length).set(values);
  return offset;
}

describe("Rust WASM engine", () => {
  test("exports a stable version", () => {
    expect(exports.engine_version()).toBe(1);
  });

  test("traverses reverse dependents like the TypeScript engine", () => {
    const edgePtr = write(new Uint32Array([0, 1, 1, 2, 2, 3]));
    const seedPtr = write(new Uint32Array([2]));
    const outPtr = write(new Uint32Array(8));
    const count = exports.impact_paths(edgePtr, 3, seedPtr, 1, 3, outPtr, 8);
    expect(count).toBe(2);
    expect(Array.from(new Uint32Array(exports.memory.buffer, outPtr, count))).toEqual([1, 0]);
  });

  test("respects the hop limit and output cap", () => {
    const edgePtr = write(new Uint32Array([0, 1, 1, 2, 2, 3]));
    const seedPtr = write(new Uint32Array([3]));
    const outPtr = write(new Uint32Array(1));
    const count = exports.impact_paths(edgePtr, 3, seedPtr, 1, 3, outPtr, 1);
    expect(count).toBe(1);
  });

  test("health thresholds match the TypeScript engine", () => {
    expect(exports.health_status(80)).toBe(0);
    expect(exports.health_status(60)).toBe(1);
    expect(exports.health_status(59)).toBe(2);
  });

  test("live part score matches computePartHealth", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const old = "2026-11-01T00:00:00Z";
    const recent = "2026-11-28T11:00:00Z";
    const signals: HealthSignal[] = [
      { path: "src/checkout/retry.ts", repository: "o/r", severity: "warning", occurred_at: old, source: "github" },
      { path: "src/checkout/retry.ts", repository: "o/r", severity: "critical", occurred_at: recent, source: "github" },
    ];
    const expected = computePartHealth(signals, ["src/checkout/retry.ts"], now)[0]!.score;
    const penaltyPtr = writeF64(new Float64Array([6, 25]));
    const timePtr = writeF64(new Float64Array([Date.parse(old), Date.parse(recent)]));
    expect(exports.part_health_score(penaltyPtr, timePtr, 2, now)).toBe(expected);
  });

  test("impact level matches levelFor", () => {
    for (const [runtime, entrypoints, total] of [[50, 0, 1000], [15, 0, 1000], [4, 2, 1000], [1, 0, 1000]]) {
      expect(exports.level_for(runtime, entrypoints, total)).toBe(levelFor(runtime, entrypoints, total) === "Critical" ? 3 : levelFor(runtime, entrypoints, total) === "High" ? 2 : levelFor(runtime, entrypoints, total) === "Moderate" ? 1 : 0);
    }
  });

  test("indexed impact returns depth, via and typeOnly", () => {
    // edges: 0->1 (typeOnly), 1->2 (runtime), 2->3 (runtime); seed 3
    const edgePtr = write(new Uint32Array([0, 1, 1, 1, 1, 2, 2, 0, 2, 3, 3, 0]));
    const rolePtr = write(new Uint32Array([0, 1, 2, 3]));
    const seedPtr = write(new Uint32Array([3]));
    const outPtr = write(new Uint32Array(24));
    const count = exports.impact_indexed(edgePtr, 3, rolePtr, 4, seedPtr, 1, 12, outPtr, 24);
    expect(count).toBe(3);
    const data = Array.from(new Uint32Array(exports.memory.buffer, outPtr, count * 6));
    expect(data.slice(0, 6)).toEqual([2, 1, 3, 3, 0, 2]);
    expect(data.slice(6, 12)).toEqual([1, 2, 2, 2, 0, 1]);
    expect(data.slice(12, 18)).toEqual([0, 3, 1, 1, 1, 0]);
  });
});

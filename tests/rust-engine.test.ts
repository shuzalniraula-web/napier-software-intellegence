import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
};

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
});

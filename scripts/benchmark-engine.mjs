import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const bytes = readFileSync(resolve("public/engine.wasm"));
const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
const exports = instance.exports;
const NODES = 5_000;
const EDGES = 20_000;
const SEEDS = 100;
const ITERATIONS = 50;

let state = 42;
const random = () => {
  state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
  return state;
};

const edges = new Uint32Array(EDGES * 2);
for (let i = 0; i < EDGES; i += 1) {
  edges[i * 2] = random() % NODES;
  edges[i * 2 + 1] = random() % NODES;
}
const seeds = new Uint32Array(SEEDS);
for (let i = 0; i < SEEDS; i += 1) seeds[i] = random() % NODES;

function write(values) {
  const offset = exports.memory.buffer.byteLength;
  exports.memory.grow(Math.ceil(values.byteLength / 65_536));
  new Uint32Array(exports.memory.buffer, offset, values.length).set(values);
  return offset;
}

const edgePtr = write(edges);
const seedPtr = write(seeds);
const outPtr = write(new Uint32Array(NODES));

function typescriptImpact() {
  const reverse = new Map();
  for (let i = 0; i < EDGES; i += 1) {
    const from = edges[i * 2];
    const to = edges[i * 2 + 1];
    reverse.set(to, [...(reverse.get(to) ?? []), from]);
  }
  const seen = new Set(seeds);
  let frontier = [...seeds];
  const out = [];
  for (let hop = 0; hop < 3; hop += 1) {
    const next = [];
    for (const current of frontier)
      for (const dependent of reverse.get(current) ?? [])
        if (!seen.has(dependent)) {
          seen.add(dependent);
          out.push(dependent);
          next.push(dependent);
        }
    if (!next.length) break;
    frontier = next;
  }
  return out.length;
}

function time(label, fn) {
  const start = performance.now();
  let result = 0;
  for (let i = 0; i < ITERATIONS; i += 1) result = fn();
  const total = performance.now() - start;
  console.log(`${label}: ${(total / ITERATIONS).toFixed(2)} ms/run (${result} impacted)`);
  return total / ITERATIONS;
}

console.log(`Graph: ${NODES} nodes, ${EDGES} edges, ${SEEDS} seeds, ${ITERATIONS} runs`);
const rust = time("Rust/WASM", () =>
  exports.impact_paths(edgePtr, EDGES, seedPtr, SEEDS, 3, outPtr, NODES),
);
const ts = time("TypeScript", () => typescriptImpact());
console.log(`Speedup: ${(ts / rust).toFixed(1)}x`);

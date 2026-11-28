import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cosineSimilarity, embedText, EMBEDDING_DIMENSIONS } from "../src/lib/semantic-embedding";

const bytes = readFileSync(resolve("public/engine.wasm"));
const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
const exports = instance.exports as unknown as {
  memory: WebAssembly.Memory;
  embedding_dimensions: () => number;
  embed_text: (textPtr: number, textLen: number, outPtr: number, outCap: number) => number;
  cosine_similarity: (a: number, b: number, len: number) => number;
};

function encode(text: string) {
  const values = new TextEncoder().encode(text);
  const offset = exports.memory.buffer.byteLength;
  exports.memory.grow(1);
  new Uint8Array(exports.memory.buffer, offset, values.length).set(values);
  return offset;
}

function embed(text: string) {
  const textPtr = encode(text);
  const outPtr = exports.memory.buffer.byteLength;
  exports.memory.grow(1);
  const count = exports.embed_text(textPtr, new TextEncoder().encode(text).length, outPtr, EMBEDDING_DIMENSIONS);
  expect(count).toBe(EMBEDDING_DIMENSIONS);
  return Array.from(new Float64Array(exports.memory.buffer, outPtr, count));
}

describe("Rust semantic engine", () => {
  test("reports the same dimensions", () => {
    expect(exports.embedding_dimensions()).toBe(EMBEDDING_DIMENSIONS);
  });

  test("matches TypeScript embeddings exactly", () => {
    for (const text of [
      "Checkout retry payments",
      "bug failure error deploy",
      "decision adr owner architecture",
      "database schema migration",
    ]) {
      expect(embed(text)).toEqual(embedText(text));
    }
  });

  test("matches cosine similarity", () => {
    const a = embed("checkout payment retry");
    const b = embed("billing backoff charge");
    const aPtr = exports.memory.buffer.byteLength;
    exports.memory.grow(1);
    new Float64Array(exports.memory.buffer, aPtr, a.length).set(a);
    const bPtr = exports.memory.buffer.byteLength;
    exports.memory.grow(1);
    new Float64Array(exports.memory.buffer, bPtr, b.length).set(b);
    expect(exports.cosine_similarity(aPtr, bPtr, a.length)).toBeCloseTo(
      cosineSimilarity(a, b),
      6,
    );
  });
});

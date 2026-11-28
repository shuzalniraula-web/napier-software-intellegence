/**
 * Rust/WASM semantic embedding bridge. Falls back to the TypeScript engine
 * whenever the WASM module is missing or fails.
 */

import { embedText, EMBEDDING_DIMENSIONS } from "@/lib/semantic-embedding";

type Exports = {
  memory: WebAssembly.Memory;
  embedding_dimensions: () => number;
  embed_text: (textPtr: number, textLen: number, outPtr: number, outCap: number) => number;
  cosine_similarity: (a: number, b: number, len: number) => number;
};

let modulePromise: Promise<WebAssembly.Instance | null> | null = null;

async function instance(): Promise<WebAssembly.Instance | null> {
  if (!modulePromise) {
    modulePromise = (async () => {
      try {
        const bytes =
          typeof window === "undefined"
            ? await loadFromDisk()
            : await fetch("/engine.wasm")
                .then((response) => (response.ok ? response.arrayBuffer() : null))
                .catch(() => null);
        if (!bytes) return null;
        const result = await WebAssembly.instantiate(bytes);
        return result.instance;
      } catch {
        return null;
      }
    })();
  }
  return modulePromise;
}

async function loadFromDisk() {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  return readFileSync(resolve(process.cwd(), "public", "engine.wasm"));
}

function allocate(memory: WebAssembly.Memory, bytes: Uint8Array | Float64Array) {
  const pages = Math.max(1, Math.ceil(bytes.byteLength / 65_536));
  const offset = memory.buffer.byteLength;
  memory.grow(pages);
  if (bytes instanceof Uint8Array) new Uint8Array(memory.buffer, offset, bytes.length).set(bytes);
  else new Float64Array(memory.buffer, offset, bytes.length).set(bytes);
  return offset;
}

export async function embedWithRust(
  text: string,
): Promise<{ vector: number[]; engine: "rust" | "typescript" }> {
  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.embed_text || !exports.memory) return { vector: embedText(text), engine: "typescript" };
  try {
    const encoded = new TextEncoder().encode(text);
    const textPtr = allocate(exports.memory, encoded);
    const outPtr = allocate(exports.memory, new Float64Array(EMBEDDING_DIMENSIONS));
    const count = exports.embed_text(textPtr, encoded.length, outPtr, EMBEDDING_DIMENSIONS);
    if (count !== EMBEDDING_DIMENSIONS) return { vector: embedText(text), engine: "typescript" };
    return { vector: Array.from(new Float64Array(exports.memory.buffer, outPtr, count)), engine: "rust" };
  } catch {
    return { vector: embedText(text), engine: "typescript" };
  }
}

/**
 * Optional Rust/WASM compute core. The TypeScript implementation stays the
 * fallback, so a missing or failed WASM module can never break the product.
 */

type Exports = {
  memory: WebAssembly.Memory;
  engine_version: () => number;
  impact_paths: (
    edges: number,
    edgeCount: number,
    seeds: number,
    seedCount: number,
    hops: number,
    out: number,
    outCap: number,
  ) => number;
};

let modulePromise: Promise<WebAssembly.Instance | null> | null = null;

async function instance(): Promise<WebAssembly.Instance | null> {
  if (!modulePromise) {
    modulePromise = fetch("/engine.wasm")
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .then((buffer) => (buffer ? WebAssembly.instantiate(buffer) : null))
      .then((result) => result?.instance as WebAssembly.Instance | undefined ?? null)
      .catch(() => null);
  }
  return modulePromise;
}

/** Resolves paths to indices, writes arrays into WASM memory, returns pointers. */
function allocateU32(memory: WebAssembly.Memory, values: Uint32Array) {
  const bytes = values.byteLength;
  if (bytes === 0) return 0;
  const pages = Math.ceil(bytes / 65_536);
  const offset = memory.buffer.byteLength;
  memory.grow(pages);
  new Uint32Array(memory.buffer, offset, values.length).set(values);
  return offset;
}

function typescriptImpact(edges: Array<[number, number]>, seeds: number[], hops: number) {
  const reverse = new Map<number, number[]>();
  for (const [from, to] of edges) reverse.set(to, [...(reverse.get(to) ?? []), from]);
  const seen = new Set(seeds);
  let frontier = seeds;
  const out: number[] = [];
  for (let hop = 0; hop < hops; hop += 1) {
    const next: number[] = [];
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
  return out;
}

export async function impactPathsWithRust(
  paths: string[],
  edges: Array<{ from: string; to: string }>,
  seeds: string[],
  hops = 3,
): Promise<{ paths: string[]; engine: "rust" | "typescript" }> {
  const index = new Map(paths.map((path, i) => [path, i]));
  const encoded = edges
    .map((edge) => [index.get(edge.from), index.get(edge.to)] as const)
    .filter((pair): pair is [number, number] => pair[0] !== undefined && pair[1] !== undefined);
  const seedIndices = [...new Set(seeds.map((seed) => index.get(seed)).filter(
    (value): value is number => typeof value === "number",
  ))];

  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.memory || !exports.impact_paths) {
    return { paths: typescriptImpact(encoded, seedIndices, hops).map((i) => paths[i]!), engine: "typescript" };
  }

  try {
    const edgePtr = allocateU32(exports.memory, new Uint32Array(encoded.flat()));
    const seedPtr = allocateU32(exports.memory, new Uint32Array(seedIndices));
    const cap = Math.max(1, paths.length);
    const outPtr = allocateU32(exports.memory, new Uint32Array(cap));
    const count = exports.impact_paths(
      edgePtr,
      encoded.length,
      seedPtr,
      seedIndices.length,
      hops,
      outPtr,
      cap,
    );
    const found = Array.from(new Uint32Array(exports.memory.buffer, outPtr, count)).map(
      (i) => paths[i]!,
    );
    return { paths: found, engine: "rust" };
  } catch {
    return {
      paths: typescriptImpact(encoded, seedIndices, hops).map((i) => paths[i]!),
      engine: "typescript",
    };
  }
}

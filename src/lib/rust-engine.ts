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
  health_status: (score: number) => number;
  part_health_score: (
    penalties: number,
    times: number,
    len: number,
    nowMs: number,
  ) => number;
  level_for: (runtimeCount: number, entrypoints: number, totalFiles: number) => number;
  impact_indexed: (
    edges: number,
    edgeCount: number,
    roles: number,
    roleCount: number,
    seeds: number,
    seedCount: number,
    maxDepth: number,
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

function allocateF64(memory: WebAssembly.Memory, values: Float64Array) {
  const pages = Math.max(1, Math.ceil(values.byteLength / 65_536));
  const offset = memory.buffer.byteLength;
  memory.grow(pages);
  new Float64Array(memory.buffer, offset, values.length).set(values);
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

export type IndexedImpact = {
  pathIndex: number;
  depth: number;
  viaIndex: number;
  line: number;
  typeOnly: boolean;
  role: number;
};

export async function indexedImpactWithRust(args: {
  edges: Array<{ from: number; to: number; line: number; typeOnly: boolean }>;
  roles: number[];
  seeds: number[];
  maxDepth?: number;
}): Promise<IndexedImpact[] | null> {
  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.impact_indexed || !exports.memory) return null;
  try {
    const flat = new Uint32Array(args.edges.length * 4);
    args.edges.forEach((edge, index) => {
      flat[index * 4] = edge.from;
      flat[index * 4 + 1] = edge.to;
      flat[index * 4 + 2] = edge.line;
      flat[index * 4 + 3] = edge.typeOnly ? 1 : 0;
    });
    const edgePtr = allocateU32(exports.memory, flat);
    const rolePtr = allocateU32(exports.memory, new Uint32Array(args.roles));
    const seedPtr = allocateU32(exports.memory, new Uint32Array(args.seeds));
    const cap = Math.max(1, args.roles.length) * 6;
    const outPtr = allocateU32(exports.memory, new Uint32Array(cap));
    const count = exports.impact_indexed(
      edgePtr,
      args.edges.length,
      rolePtr,
      args.roles.length,
      seedPtr,
      args.seeds.length,
      args.maxDepth ?? 12,
      outPtr,
      cap,
    );
    const data = new Uint32Array(exports.memory.buffer, outPtr, count * 6);
    return Array.from({ length: count }, (_, index) => ({
      pathIndex: data[index * 6]!,
      depth: data[index * 6 + 1]!,
      viaIndex: data[index * 6 + 2]!,
      line: data[index * 6 + 3]!,
      typeOnly: data[index * 6 + 4] === 1,
      role: data[index * 6 + 5]!,
    }));
  } catch {
    return null;
  }
}

export async function rustHealthStatus(score: number) {
  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.health_status) return null;
  return exports.health_status(score);
}

export async function rustPartHealthScore(penalties: number[], times: number[], nowMs: number) {
  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.part_health_score || !exports.memory) return null;
  try {
    const penaltyPtr = allocateF64(exports.memory, new Float64Array(penalties));
    const timePtr = allocateF64(exports.memory, new Float64Array(times));
    return exports.part_health_score(penaltyPtr, timePtr, penalties.length, nowMs);
  } catch {
    return null;
  }
}

export async function rustLevelFor(runtimeCount: number, entrypoints: number, totalFiles: number) {
  const loaded = await instance();
  const exports = loaded?.exports as unknown as Exports | undefined;
  if (!exports?.level_for) return null;
  return exports.level_for(runtimeCount, entrypoints, totalFiles);
}

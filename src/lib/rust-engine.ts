/**
 * Rust/WASM compute core — authoritative by default.
 *
 * TypeScript is NEVER a silent substitution. When the authoritative engine is
 * unavailable, every result:
 *   - reports `engine: "typescript"`,
 *   - sets `ok: false`, and
 *   - carries an explicit `limitations[]` entry saying the answer came from a
 *     fallback and is not authoritative.
 *
 * Callers that must not answer without Rust (guards, verdicts) pass
 * `requireRust: true` and receive a thrown `RustEngineUnavailableError`.
 */

export type EngineKind = "rust" | "typescript";

export class RustEngineUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(
      `Rust/WASM engine unavailable (${reason}). Refusing to substitute TypeScript silently — pass requireRust: false only when a non-authoritative answer is acceptable.`,
    );
    this.name = "RustEngineUnavailableError";
    this.reason = reason;
  }
}

export type EngineResult = {
  engine: EngineKind;
  /** False when the authoritative engine was unavailable and a fallback answered. */
  ok: boolean;
  /** Visible, human-readable reasons why this result is not authoritative. */
  limitations: string[];
};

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

type EngineState =
  | { status: "ready"; instance: WebAssembly.Instance }
  | { status: "unavailable"; reason: string };

const REQUIRED_EXPORTS: Array<keyof Exports> = ["memory", "impact_paths", "impact_indexed"];

let modulePromise: Promise<EngineState> | null = null;

async function loadEngine(): Promise<EngineState> {
  if (!modulePromise) {
    modulePromise = (async () => {
      try {
        const response = await fetch("/engine.wasm");
        if (!response.ok)
          return {
            status: "unavailable",
            reason: `/engine.wasm returned HTTP ${response.status}`,
          };
        const buffer = await response.arrayBuffer();
        const result = await WebAssembly.instantiate(buffer);
        const exports = result.instance.exports as unknown as Partial<Exports>;
        const missing = REQUIRED_EXPORTS.filter((key) => !exports[key]);
        if (missing.length)
          return {
            status: "unavailable",
            reason: `/engine.wasm is missing required exports: ${missing.join(", ")}`,
          };
        return { status: "ready", instance: result.instance };
      } catch (error) {
        return {
          status: "unavailable",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    })();
  }
  return modulePromise;
}

/** Test-only: clears the cached engine state so a mocked fetch can be retried. */
export function resetRustEngineCache(): void {
  modulePromise = null;
}

/** Reports whether the authoritative Rust engine can answer. Never throws. */
export async function rustEngineStatus(): Promise<{
  available: boolean;
  engine: EngineKind;
  reason?: string;
}> {
  const state = await loadEngine();
  return state.status === "ready"
    ? { available: true, engine: "rust" }
    : { available: false, engine: "typescript", reason: state.reason };
}

function fallbackLimitation(reason: string): string {
  return `Rust/WASM engine unavailable (${reason}). Result computed with the TypeScript fallback — not authoritative.`;
}

function requireAuthoritative(state: EngineState): asserts state is { status: "ready"; instance: WebAssembly.Instance } {
  if (state.status !== "ready") throw new RustEngineUnavailableError(state.reason);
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
  requireRust = false,
): Promise<{ paths: string[] } & EngineResult> {
  const index = new Map(paths.map((path, i) => [path, i]));
  const encoded = edges
    .map((edge) => [index.get(edge.from), index.get(edge.to)] as const)
    .filter((pair): pair is [number, number] => pair[0] !== undefined && pair[1] !== undefined);
  const seedIndices = [
    ...new Set(
      seeds.map((seed) => index.get(seed)).filter(
        (value): value is number => typeof value === "number",
      ),
    ),
  ];

  const state = await loadEngine();
  if (state.status !== "ready") {
    if (requireRust) throw new RustEngineUnavailableError(state.reason);
    return {
      paths: typescriptImpact(encoded, seedIndices, hops).map((i) => paths[i]!),
      engine: "typescript",
      ok: false,
      limitations: [fallbackLimitation(state.reason)],
    };
  }

  const exports = state.instance.exports as unknown as Exports;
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
    return { paths: found, engine: "rust", ok: true, limitations: [] };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (requireRust) throw new RustEngineUnavailableError(reason);
    return {
      paths: typescriptImpact(encoded, seedIndices, hops).map((i) => paths[i]!),
      engine: "typescript",
      ok: false,
      limitations: [fallbackLimitation(reason)],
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
  requireRust?: boolean;
}): Promise<{ impacts: IndexedImpact[] | null } & EngineResult> {
  const state = await loadEngine();
  if (state.status !== "ready") {
    if (args.requireRust) throw new RustEngineUnavailableError(state.reason);
    return {
      impacts: null,
      engine: "typescript",
      ok: false,
      limitations: [fallbackLimitation(state.reason)],
    };
  }

  const exports = state.instance.exports as unknown as Exports;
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
    const impacts = Array.from({ length: count }, (_, index) => ({
      pathIndex: data[index * 6]!,
      depth: data[index * 6 + 1]!,
      viaIndex: data[index * 6 + 2]!,
      line: data[index * 6 + 3]!,
      typeOnly: data[index * 6 + 4] === 1,
      role: data[index * 6 + 5]!,
    }));
    return { impacts, engine: "rust", ok: true, limitations: [] };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (args.requireRust) throw new RustEngineUnavailableError(reason);
    return {
      impacts: null,
      engine: "typescript",
      ok: false,
      limitations: [fallbackLimitation(reason)],
    };
  }
}

export async function rustHealthStatus(score: number): Promise<number | null> {
  const state = await loadEngine();
  if (state.status !== "ready") return null;
  const exports = state.instance.exports as unknown as Exports;
  if (!exports.health_status) return null;
  return exports.health_status(score);
}

export async function rustPartHealthScore(
  penalties: number[],
  times: number[],
  nowMs: number,
): Promise<number | null> {
  const state = await loadEngine();
  if (state.status !== "ready") return null;
  const exports = state.instance.exports as unknown as Exports;
  if (!exports.part_health_score || !exports.memory) return null;
  try {
    const penaltyPtr = allocateF64(exports.memory, new Float64Array(penalties));
    const timePtr = allocateF64(exports.memory, new Float64Array(times));
    return exports.part_health_score(penaltyPtr, timePtr, penalties.length, nowMs);
  } catch {
    return null;
  }
}

export async function rustLevelFor(
  runtimeCount: number,
  entrypoints: number,
  totalFiles: number,
  requireRust = false,
): Promise<number | null> {
  const state = await loadEngine();
  if (state.status !== "ready") {
    if (requireRust) throw new RustEngineUnavailableError(state.reason);
    return null;
  }
  const exports = state.instance.exports as unknown as Exports;
  if (!exports.level_for) {
    const reason = "/engine.wasm is missing required export: level_for";
    if (requireRust) throw new RustEngineUnavailableError(reason);
    return null;
  }
  return exports.level_for(runtimeCount, entrypoints, totalFiles);
}

/**
 * Authoritative impact verdict. Unlike the exploratory helpers above, this
 * never falls back to TypeScript: if the Rust/WASM engine cannot answer, it
 * throws so guards withhold their verdict instead of guessing.
 */
export async function authoritativeImpactLevel(args: {
  edges: Array<{ from: number; to: number; line: number; typeOnly: boolean }>;
  roles: number[];
  seeds: number[];
  totalFiles: number;
  maxDepth?: number;
}): Promise<{ impacts: IndexedImpact[]; level: number }> {
  const indexed = await indexedImpactWithRust({ ...args, requireRust: true });
  if (!indexed.impacts) throw new RustEngineUnavailableError("indexed impact returned no result");
  const impacts = indexed.impacts;
  const runtime = impacts.filter((item) => !item.typeOnly && item.role !== 2).length;
  const entrypoints = [...new Set([...args.seeds, ...impacts.map((item) => item.pathIndex)])].filter(
    (index) => args.roles[index] === 1,
  ).length;
  const level = await rustLevelFor(runtime, entrypoints, args.totalFiles, true);
  if (level === null) throw new RustEngineUnavailableError("level_for returned no result");
  return { impacts, level };
}

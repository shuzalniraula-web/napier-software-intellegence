import type TS from "typescript";

/**
 * Type-checker-grade breakage.
 *
 * The symbol-level gate proves "this export is gone and that file imports it".
 * This module answers the harder question: *does everything that used to
 * compile still compile?* — and *what moved even when nothing errors?*
 *
 * It builds two virtual TypeScript programs over the same file set: one with
 * the changed files at their before contents, one with them at their after
 * contents, then diffs the semantic diagnostics and the exported types.
 * Anything that errors only in the after program is breakage this change
 * introduced; any export whose type moved is behaviour that changed silently.
 *
 * Every file exists only in memory — there is no repository on disk here.
 */

let api: typeof TS | null = null;

async function loadTypeScriptApi(): Promise<typeof TS> {
  if (api) return api;
  const scope = globalThis as { __filename?: string; __dirname?: string };
  scope.__filename ??= "/node_modules/typescript/lib/typescript.js";
  scope.__dirname ??= "/node_modules/typescript/lib";
  const mod = (await import("typescript")) as typeof TS & { default?: typeof TS };
  api = mod.default ?? mod;
  return api;
}

/* ------------------------------- lib loading ------------------------------ */

const LIB_BASE = "/vendor/typescript-lib";
let libCache: Map<string, string> | null = null;
let libLoading: Promise<Map<string, string>> | null = null;

/** Worker fetches need an absolute URL; the browser resolves its own origin. */
function libUrl(file: string) {
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  const base = origin ?? "https://nykst-software-intellegence.shuzalniraula.workers.dev";
  return new URL(`${LIB_BASE}/${file}`, base).toString();
}

/** Test seam: inject libs from disk instead of the network. */
export function setTypeLibs(map: Map<string, string>) {
  libCache = map;
}

/**
 * <reference lib="es2022" /> names lib.es2022.d.ts, which references the next
 * file down. Walking that chain fetches exactly the set the program needs
 * (~2MB) instead of the whole vendored directory (~3MB).
 */
async function fetchLibChain(start: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const queue = [start];
  while (queue.length) {
    const name = queue.shift()!;
    const file = `lib.${name}.d.ts`;
    if (map.has(file)) continue;
    const response = await fetch(libUrl(file)).catch(() => null);
    if (!response?.ok) continue;
    const text = await response.text();
    if (!text) continue;
    map.set(file, text);
    for (const match of text.matchAll(/<reference lib="([^"]+)"\s*\/>/g)) queue.push(match[1]);
  }
  return map;
}

async function loadLibs(): Promise<Map<string, string>> {
  if (libCache) return libCache;
  if (!libLoading) {
    libLoading = fetchLibChain("es2022.full").then((map) => {
      libCache = map;
      return map;
    });
  }
  return libLoading;
}

/* -------------------------------- programs -------------------------------- */

export interface TypeImpactFile {
  path: string;
  content: string;
}

export interface TypeImpactInput {
  /** the exact change, before and/or after */
  changes: Array<{ path: string; before?: string; after?: string }>;
  /** unchanged files that import the changed ones — the call sites to protect */
  contextFiles: TypeImpactFile[];
  /** parsed tsconfig options when the repository's own are available */
  compilerOptions?: Record<string, unknown>;
  /** stop after this many milliseconds and report honestly what was skipped */
  budgetMs?: number;
  /** returned verbatim so the caller can see what the check actually ran with */
  diagnostics?: Record<string, string>;
}

export interface TypeBreakage {
  path: string;
  line: number;
  code: number;
  message: string;
}

export interface TypeImpactReport {
  compared: { changes: number; contextFiles: number };
  /** call-site errors that only exist because of this change */
  introduced: TypeBreakage[];
  /** the changed file itself no longer compiles */
  changedFileErrors: TypeBreakage[];
  /** still compiles, but the exported type moved — silent behaviour risk */
  signatureChanges: Array<{ path: string; export: string; before: string; after: string | null }>;
  completed: boolean;
  limitations: string[];
  runWith: Record<string, string>;
}

const MAX_FILE_BYTES = 250_000;

function diagnosticKey(diagnostic: TS.Diagnostic, file: string) {
  const start = diagnostic.start ?? 0;
  return `${file}:${start}:${diagnostic.code}`;
}

function toBreakage(
  ts: typeof TS,
  diagnostic: TS.Diagnostic,
  fileName: string,
): TypeBreakage | null {
  if (!diagnostic.file || !diagnostic.start) return null;
  const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  return {
    path: fileName,
    line: line + 1,
    code: diagnostic.code,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " ").slice(0, 300),
  };
}

export function buildProgramForDebug(
  ts: typeof TS,
  files: Map<string, string>,
  libs: Map<string, string>,
  options: TS.CompilerOptions,
): TS.Program {
  const host = ts.createCompilerHost(options);
  host.writeFile = () => undefined;
  // Module resolution normalises candidates against getCurrentDirectory(), so
  // a virtual file must be found by its absolute form as well as its plain one.
  const currentDirectory = String(host.getCurrentDirectory?.() ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  const resolveVirtual = (fileName: string) => {
    const flat = fileName.replace(/\\/g, "/");
    const candidates = [flat, flat.replace(/^\/+/, "")];
    if (currentDirectory && flat.startsWith(`${currentDirectory}/`))
      candidates.push(flat.slice(currentDirectory.length + 1));
    for (const candidate of candidates) if (files.has(candidate)) return files.get(candidate);
    // The Worker's working directory is not the repository root, so an
    // absolute candidate may carry any prefix. Match by its repo-relative tail.
    for (const candidate of candidates)
      for (const root of ["/src/", "/tests/", "/public/", "/app/"]) {
        const at = candidate.lastIndexOf(root);
        if (at < 0) continue;
        const relative = candidate.slice(at + 1);
        if (files.has(relative)) return files.get(relative);
      }
    return undefined;
  };
  const libNameOf = (fileName: string) => fileName.replace(/^.*[\\/]/, "");
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const originalReadFile = host.readFile?.bind(host);
  const originalFileExists = host.fileExists?.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
    const virtual = resolveVirtual(fileName);
    if (virtual !== undefined)
      return ts.createSourceFile(fileName, virtual, languageVersion, true, scriptKindOf(ts, fileName));
    const lib = libs.get(libNameOf(fileName));
    if (lib !== undefined) return ts.createSourceFile(fileName, lib, languageVersion, true);
    return originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
  };
  host.readFile = (fileName) =>
    resolveVirtual(fileName) ?? originalReadFile?.(fileName) ?? undefined;
  host.fileExists = (fileName) =>
    resolveVirtual(fileName) !== undefined ||
    libs.has(libNameOf(fileName)) ||
    Boolean(originalFileExists?.(fileName));
  // The lib chain is part of the program: the default lib.d.ts is an ES5 subset,
  // which would report false errors for every modern language feature. lib.d.ts
  // itself is excluded because the chain already contains its declarations.
  const libRoots = [...libs.keys()].filter((name) => name !== "lib.d.ts");
  return ts.createProgram([...files.keys(), ...libRoots], options, host);
}

// TS.ScriptKind: Unknown=0, JS=1, JSX=2, TS=3, TSX=4 — read live from the
// compiler so a future enum change cannot silently mis-parse a file.
function scriptKindOf(ts: typeof TS, fileName: string) {
  const kind = (ts.ScriptKind ?? {}) as Record<string, number>;
  if (fileName.endsWith(".tsx")) return kind.TSX ?? 4;
  if (fileName.endsWith(".jsx")) return kind.JSX ?? 2;
  if (/\.[mc]?ts$/.test(fileName)) return kind.TS ?? 3;
  return kind.JS ?? 1;
}

/** Exported symbols of one file, found through the checker. */
function exportsOf(ts: typeof TS, checker: TS.TypeChecker, sourceFile: TS.SourceFile) {
  const symbol = checker.getSymbolAtLocation(sourceFile);
  if (!symbol) return [];
  return checker.getExportsOfModule(symbol).slice(0, 24);
}

export async function typeImpactOf(input: TypeImpactInput): Promise<TypeImpactReport> {
  const ts = await loadTypeScriptApi();
  const libs = await loadLibs();
  const budget = input.budgetMs ?? 9_000;
  const started = Date.now();
  const limitations: string[] = [];

  const options: TS.CompilerOptions = {
    target: 2022 as TS.ScriptTarget,
    module: 5 as TS.ModuleKind, // ES2020
    moduleResolution: 2 as TS.ModuleResolutionKind, // node
    jsx: 1 as TS.JsxEmit, // preserve
    strict: false,
    skipLibCheck: true,
    noEmit: true,
    allowJs: true,
    esModuleInterop: true,
    ...((input.compilerOptions ?? {}) as TS.CompilerOptions),
  };

  const changedPaths = input.changes.map((change) => change.path);
  const contextPaths = input.contextFiles.map((file) => file.path);

  // Program A: the change at its before contents. Program B: at its after.
  const baseFiles = new Map<string, string>();
  for (const change of input.changes) {
    if (change.before !== undefined) baseFiles.set(change.path, change.before.slice(0, MAX_FILE_BYTES));
  }
  const afterFiles = new Map<string, string>();
  for (const change of input.changes) {
    if (change.after !== undefined) afterFiles.set(change.path, change.after.slice(0, MAX_FILE_BYTES));
    else baseFiles.delete(change.path); // a deletion has no after file at all
  }
  for (const file of input.contextFiles) {
    const content = file.content.slice(0, MAX_FILE_BYTES);
    baseFiles.set(file.path, content);
    afterFiles.set(file.path, content);
  }
  if (!afterFiles.size)
    return {
      compared: { changes: changedPaths.length, contextFiles: contextPaths.length },
      introduced: [],
      changedFileErrors: [],
      signatureChanges: [],
      runWith: input.diagnostics ?? {},
      completed: true,
      limitations: ["No after contents were provided, so nothing could be compared."],
    };

  const beforeProgram = buildProgramForDebug(ts, baseFiles, libs, options);
  const beforeDiagnostics = beforeProgram.getSemanticDiagnostics();
  const baseline = new Map<string, TypeBreakage>();
  for (const diagnostic of beforeDiagnostics) {
    if (!diagnostic.file) continue;
    const path = diagnostic.file.fileName;
    const breakage = toBreakage(ts, diagnostic, path);
    if (breakage) baseline.set(diagnosticKey(diagnostic, path), breakage);
  }

  const afterProgram = buildProgramForDebug(ts, afterFiles, libs, options);
  const afterDiagnostics = afterProgram.getSemanticDiagnostics();
  const introduced: TypeBreakage[] = [];
  const changedFileErrors: TypeBreakage[] = [];
  const changedSet = new Set(changedPaths);
  for (const diagnostic of afterDiagnostics) {
    if (!diagnostic.file) continue;
    const path = diagnostic.file.fileName;
    const key = diagnosticKey(diagnostic, path);
    if (baseline.has(key)) continue; // it was already broken before the change
    const breakage = toBreakage(ts, diagnostic, path);
    if (!breakage) continue;
    if (changedSet.has(path)) changedFileErrors.push(breakage);
    else introduced.push(breakage);
    if (Date.now() - started > budget) {
      limitations.push(
        `The type check stopped after ${budget}ms — later files were not compared.`,
      );
      break;
    }
  }

  // Exported types that moved even when nothing errors: the silent behaviour.
  const signatureChanges: TypeImpactReport["signatureChanges"] = [];
  const beforeChecker = beforeProgram.getTypeChecker();
  const afterChecker = afterProgram.getTypeChecker();
  for (const change of input.changes) {
    if (change.before === undefined || change.after === undefined) continue;
    if (Date.now() - started > budget) {
      limitations.push(`Signature comparison stopped after ${budget}ms.`);
      break;
    }
    const beforeFile = beforeProgram.getSourceFile(change.path);
    const afterFile = afterProgram.getSourceFile(change.path);
    if (!beforeFile || !afterFile) continue;
    const beforeExports = exportsOf(ts, beforeChecker, beforeFile);
    const afterExports = new Map(exportsOf(ts, afterChecker, afterFile).map((s) => [s.name, s]));
    for (const symbol of beforeExports) {
      const beforeType = beforeChecker.typeToString(
        beforeChecker.getTypeOfSymbolAtLocation(symbol, beforeFile),
      );
      const afterSymbol = afterExports.get(symbol.name);
      const afterType = afterSymbol
        ? afterChecker.typeToString(
            afterChecker.getTypeOfSymbolAtLocation(afterSymbol, afterFile),
          )
        : null;
      if (afterType === beforeType) continue;
      signatureChanges.push({
        path: change.path,
        export: symbol.name,
        before: beforeType.slice(0, 160),
        after: afterType === null ? "(no longer exported)" : afterType.slice(0, 160),
      });
    }
  }

  limitations.push(
    "Diagnostics assume the repository's tsconfig when available, otherwise a permissive default; npm package types are unavailable, so errors inside dependencies are not assessed.",
  );
  if (introduced.some((item) => item.code === 2307))
    limitations.push(
      "Unresolved import errors can also come from missing package types, not only from this change.",
    );

  return {
    compared: { changes: changedPaths.length, contextFiles: contextPaths.length },
    introduced: introduced.slice(0, 30),
    changedFileErrors: changedFileErrors.slice(0, 20),
    signatureChanges: signatureChanges.slice(0, 20),
    completed: introduced.length < 30,
    runWith: {
      ...(input.diagnostics ?? {}),
      cwd: (() => {
        try {
          return process.cwd();
        } catch {
          return "(unavailable)";
        }
      })(),
    },
    limitations,
  };
}
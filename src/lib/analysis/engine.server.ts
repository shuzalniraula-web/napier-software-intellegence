import {
  catalogEntry,
  serviceForEnv,
  serviceForFile,
  serviceForHost,
  serviceForPackage,
} from "./catalog";
import { isJsTsPath, languageOfPath } from "./languages";
import { scanRelationships, type RelationshipScan, type RouteDef } from "./relationships";
import { loadParser, parseJsonc, parseSource, type ParsedSource } from "./parse";
import {
  dirname,
  ImportResolver,
  isSourcePath,
  joinPath,
  type AliasScope,
  type PackageManifest,
  type PolyglotRoots,
} from "./resolve";
import {
  ANALYSIS_VERSION,
  type AnalyzedFile,
  type DataFlowStep,
  type DataResource,
  type ExternalService,
  type FileRole,
  type RepoAnalysis,
  type ResourceUse,
  type SymbolRelation,
} from "./types";

export const MAX_SOURCE_BYTES = 400_000;

/** Which files the engine needs the contents of, besides the full path list. */
export function wantsContent(path: string, size: number) {
  if (size > MAX_SOURCE_BYTES) return false;
  if (isSourcePath(path)) return true;
  if (/(^|\/)package\.json$/.test(path) && !path.includes("node_modules/")) return true;
  if (/(^|\/)[jt]sconfig[^/]*\.json$/.test(path) && !path.includes("node_modules/")) return true;
  // Module manifests for the other ecosystems: their maps turn import paths
  // into files, so the resolver needs them.
  if (/(^|\/)(go\.mod|Cargo\.toml|composer\.json|pubspec\.yaml)$/.test(path)) return true;
  if (/(^|\/)migrations\/[^/]+\.sql$/.test(path)) return true;
  if (/(^|\/)schema\.prisma$/.test(path)) return true;
  return false;
}

function languageOf(path: string): AnalyzedFile["language"] {
  return languageOfPath(path);
}

/**
 * Java-family packages live under a source root. The layout varies (Maven,
 * Gradle, plain), so every directory that directly holds a .java file is a
 * candidate root, plus the standard guesses for files that do not exist yet.
 * Resolution is exact probing, so extra candidates cost a lookup, not accuracy.
 */
function javaSourceRoots(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const path of paths) if (path.endsWith(".java")) dirs.add(dirname(path));
  const roots = new Set<string>(["", "src/main/java", "src/test/java", "app/src/main/java", "src"]);
  for (const dir of dirs) roots.add(dir);
  return [...roots].sort((a, b) => b.length - a.length);
}

function roleOf(path: string, parsed: ParsedSource): FileRole {
  const name = path.split("/").pop() ?? path;
  if (/\.gen\.[jt]sx?$|(^|\/)generated\//.test(path)) return "generated";
  // TanStack/Remix flat routes such as routes/api.ai.test.ts are endpoints, not tests.
  if (/(^|\/)routes\/api\./.test(path)) return "api";
  if (
    /\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(name) ||
    /(^|\/)(__tests__|tests?|e2e|cypress|playwright|spec)\//.test(path) ||
    // The same job spelled by other ecosystems: Go's _test.go, Python's
    // test_*.py and *_test.py, JUnit's *Test.java, RSpec's *_spec.rb.
    /(_test|_spec)\.(go|py|rb|rs|hs|lua|cs)$/.test(name) ||
    /^test_.+\.py$/.test(name) ||
    /(Test|Tests|IT)\.(java|kt|cs|scala)$/.test(name)
  )
    return "test";
  if (/(^|\/)scripts?\//.test(path)) return "script";
  // Program entrypoints across ecosystems: these are where a service starts.
  if (
    /^((main|lib)\.go|(main|lib)\.rs|Program\.cs|Main\.(java|kt|scala)|(main|__main__)\.py|manage\.py|wsgi\.py|asgi\.py)$/.test(
      name,
    )
  )
    return "server";
  if (/^[^/]*\.config\.[cm]?[jt]s$|(^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(path)) return "config";
  if (
    /(^|\/)(pages\/api|app\/api)\/|(^|\/)routes\/api[./]|(^|\/)api\/|(^|\/)route\.[jt]s$/.test(path)
  )
    return "api";
  if (/(^|\/)(routes|pages)\/|(^|\/)app\/.*(page|layout)\.[jt]sx?$/.test(path)) return "route";
  if (/\.server\.[jt]sx?$|(^|\/)server\//.test(path)) return "server";
  if (/^use[A-Z]/.test(name) || /(^|\/)hooks\//.test(path)) return "hook";
  if (/(^|\/)types?\//.test(path) || /(^|\/)types\.[jt]s$/.test(path)) return "types";
  if (
    /\.[jt]sx$/.test(path) ||
    (/(^|\/)components?\//.test(path) && parsed.exports.some((e) => /^[A-Z]/.test(e)))
  )
    return "component";
  return "lib";
}

function aliasScopes(configs: Map<string, Record<string, unknown>>): AliasScope[] {
  const resolveExtends = (path: string, depth = 0): Record<string, unknown> => {
    const config = configs.get(path) ?? {};
    const extendsValue = config["extends"];
    const parents = (Array.isArray(extendsValue) ? extendsValue : [extendsValue]).filter(
      (value): value is string => typeof value === "string" && value.startsWith("."),
    );
    let compilerOptions: Record<string, unknown> = {};
    let baseDir = dirname(path);
    for (const parent of parents) {
      if (depth > 4) break;
      let parentPath = joinPath(dirname(path), parent);
      if (!parentPath.endsWith(".json")) parentPath += ".json";
      const inherited = resolveExtends(parentPath, depth + 1);
      compilerOptions = {
        ...compilerOptions,
        ...((inherited["compilerOptions"] as Record<string, unknown>) ?? {}),
      };
      if (inherited["__baseDir"] !== undefined) baseDir = String(inherited["__baseDir"]);
    }
    const own = (config["compilerOptions"] as Record<string, unknown>) ?? {};
    if (own["paths"] || own["baseUrl"]) baseDir = dirname(path);
    return { compilerOptions: { ...compilerOptions, ...own }, __baseDir: baseDir };
  };

  const byDir = new Map<string, AliasScope>();
  for (const path of configs.keys()) {
    const resolved = resolveExtends(path);
    const options = resolved["compilerOptions"] as Record<string, unknown>;
    const paths = options["paths"] as Record<string, unknown> | undefined;
    const configDir = String(resolved["__baseDir"] ?? dirname(path));
    const baseUrl =
      typeof options["baseUrl"] === "string" ? joinPath(configDir, options["baseUrl"]) : configDir;
    const dir = dirname(path);
    const scope = byDir.get(dir) ?? { dir, aliases: [] };
    for (const [pattern, targets] of Object.entries(paths ?? {})) {
      if (!Array.isArray(targets)) continue;
      scope.aliases.push({
        pattern,
        targets: targets
          .filter((t): t is string => typeof t === "string")
          .map((t) => joinPath(baseUrl, t)),
      });
    }
    if (typeof options["baseUrl"] === "string")
      scope.aliases.push({ pattern: "*", targets: [`${baseUrl}/*`] });
    byDir.set(dir, scope);
  }
  return [...byDir.values()].map((scope) => ({
    ...scope,
    // Exact and longer patterns first, the catch-all baseUrl mapping last.
    aliases: scope.aliases.sort((a, b) =>
      a.pattern === "*" ? 1 : b.pattern === "*" ? -1 : b.pattern.length - a.pattern.length,
    ),
  }));
}

function sqlResources(path: string, sql: string) {
  const found: { kind: "table" | "rpc"; name: string }[] = [];
  const clean = sql.replace(/--.*$/gm, "");
  for (const match of clean.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  ))
    found.push({ kind: "table", name: match[1]!.toLowerCase() });
  for (const match of clean.matchAll(
    /create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  ))
    found.push({ kind: "rpc", name: match[1]!.toLowerCase() });
  return found.map((item) => ({ ...item, path }));
}

/** Receivers that call `.from("x")` but are never a database client. */
const NON_DB_RECEIVER =
  /^(Array|Buffer|Uint8Array|Uint16Array|Uint32Array|Int8Array|Int16Array|Int32Array|Float32Array|Float64Array|Object|Set|Map|Promise|String|Readable|Observable|Blob|File|Response|Headers|Iterator|rxjs|z|Rx)$/;

export interface AnalyzeInput {
  ref: string;
  /** every file path in the repository tree */
  paths: string[];
  /** contents for files selected with wantsContent() */
  contents: Map<string, string>;
  skipped?: number;
}

export async function analyzeRepository(input: AnalyzeInput): Promise<RepoAnalysis> {
  await loadParser();
  return analyzeLoaded(input);
}

function analyzeLoaded({ ref, paths, contents, skipped = 0 }: AnalyzeInput): RepoAnalysis {
  const started = Date.now();
  const pathSet = new Set(paths);
  const limitations: string[] = [];

  const manifests: PackageManifest[] = [];
  const configs = new Map<string, Record<string, unknown>>();
  const sqlDefinitions: ReturnType<typeof sqlResources> = [];
  const prismaModels: { name: string; path: string }[] = [];
  // What each other ecosystem's manifest says about mapping module paths.
  const polyglot: PolyglotRoots = {
    goModules: [],
    psr4: [],
    dartPackage: null,
    rustRoots: [],
    javaRoots: javaSourceRoots(paths),
  };
  for (const [path, text] of contents) {
    if (/(^|\/)go\.mod$/.test(path)) {
      for (const match of text.matchAll(/^\s*module\s+(\S+)/gm))
        if (!polyglot.goModules.includes(match[1]!)) polyglot.goModules.push(match[1]!);
    } else if (/(^|\/)Cargo\.toml$/.test(path)) {
      const dir = dirname(path);
      if (!polyglot.rustRoots.includes(dir)) polyglot.rustRoots.push(dir);
    } else if (/(^|\/)composer\.json$/.test(path)) {
      try {
        const json = JSON.parse(text) as Record<string, unknown>;
        const autoload = json["autoload"];
        if (autoload && typeof autoload === "object")
          for (const section of ["psr-4", "psr-0"]) {
            const map = (autoload as Record<string, unknown>)[section];
            if (!map || typeof map !== "object") continue;
            for (const [prefix, value] of Object.entries(map as Record<string, unknown>)) {
              for (const dir of Array.isArray(value) ? value : [value]) {
                if (typeof dir !== "string") continue;
                polyglot.psr4.push({
                  prefix,
                  dir: joinPath(dirname(path), dir),
                });
              }
            }
          }
      } catch {
        limitations.push(`${path} is not valid JSON; its PSR-4 map was ignored.`);
      }
    } else if (/(^|\/)pubspec\.yaml$/.test(path) && !polyglot.dartPackage) {
      const name = /^\s*name:\s*['"]?([A-Za-z_][\w]*)['"]?/m.exec(text);
      if (name) polyglot.dartPackage = name[1]!;
    } else if (/(^|\/)package\.json$/.test(path)) {
      try {
        const json = JSON.parse(text) as Record<string, unknown>;
        manifests.push({
          dir: dirname(path),
          ...(typeof json["name"] === "string" ? { name: json["name"] } : {}),
          ...(typeof json["main"] === "string" ? { main: json["main"] } : {}),
          ...(typeof json["module"] === "string" ? { module: json["module"] } : {}),
          ...(typeof json["types"] === "string" ? { types: json["types"] } : {}),
          ...(typeof json["source"] === "string" ? { source: json["source"] } : {}),
          ...(json["exports"] !== undefined ? { exports: json["exports"] } : {}),
        });
      } catch {
        limitations.push(`${path} is not valid JSON and was ignored.`);
      }
    } else if (/[jt]sconfig[^/]*\.json$/.test(path)) {
      const config = parseJsonc(text);
      if (config) configs.set(path, config);
      else limitations.push(`${path} could not be parsed; its path aliases were ignored.`);
    } else if (path.endsWith(".sql")) {
      sqlDefinitions.push(...sqlResources(path, text));
    } else if (path.endsWith("schema.prisma")) {
      for (const match of text.matchAll(/^\s*model\s+(\w+)\s*\{/gm))
        prismaModels.push({ name: match[1]!, path });
    }
  }

  const resolver = new ImportResolver(pathSet, manifests, aliasScopes(configs), polyglot);
  const packageDirs = manifests.map((m) => m.dir).sort((a, b) => b.length - a.length);
  const packageDirOf = (path: string) =>
    packageDirs.find((dir) => dir === "" || path.startsWith(`${dir}/`)) ?? "";

  const sourcePaths = [...contents.keys()].filter(isSourcePath).sort();
  const parsed = new Map<string, ParsedSource>();
  for (const path of sourcePaths) {
    try {
      parsed.set(path, parseSource(path, contents.get(path)!));
    } catch (error) {
      limitations.push(
        `${path} could not be parsed (${error instanceof Error ? error.message : "unknown error"}).`,
      );
    }
  }

  const services = new Map<string, ExternalService>();
  const service = (id: string) => {
    let entry = services.get(id);
    if (!entry) {
      const catalog = catalogEntry(id)!;
      entry = {
        id,
        name: catalog.name,
        category: catalog.category,
        packages: [],
        envVars: [],
        files: [],
        evidence: [],
      };
      services.set(id, entry);
    }
    return entry;
  };
  const addEvidence = (id: string, path: string, reason: string, line?: number) => {
    const entry = service(id);
    if (!entry.files.includes(path)) entry.files.push(path);
    if (entry.evidence.length < 200)
      entry.evidence.push({ path, reason, ...(line ? { line } : {}) });
  };

  const files: AnalyzedFile[] = [];
  const envIndex = new Map<string, Set<string>>();
  const externalPackages = new Set<string>();
  let unresolved = 0;

  for (const path of sourcePaths) {
    const source = parsed.get(path);
    if (!source) continue;
    const fileServices = new Set<string>();
    const language = languageOf(path);
    const imports = source.imports.flatMap((raw) => {
      const resolved = isJsTsPath(path)
        ? resolver.resolve(path, raw.specifier)
        : resolver.resolvePolyglot(path, raw.specifier, language);
      if (resolved.kind === "unresolved") unresolved += 1;
      if (resolved.kind === "external" && resolved.target) {
        externalPackages.add(resolved.target);
        const id = serviceForPackage(resolved.target);
        if (id) {
          fileServices.add(id);
          const entry = service(id);
          if (!entry.packages.includes(resolved.target)) entry.packages.push(resolved.target);
          addEvidence(id, path, `imports "${raw.specifier}"`, raw.line);
        }
      }
      const base = {
        specifier: raw.specifier,
        line: raw.line,
        kind: resolved.kind,
        typeOnly: raw.typeOnly,
        dynamic: raw.dynamic,
        ...(raw.names.length ? { names: raw.names } : {}),
        ...(raw.namespace ? { namespace: true } : {}),
        ...(raw.defaultName ? { defaultImport: raw.defaultName } : {}),
      };
      // One import can serve several files: a Go package import or a Java
      // wildcard resolves to every source file in the target directory.
      const targets = resolved.targets?.length
        ? resolved.targets
        : resolved.target
          ? [resolved.target]
          : [];
      if (!targets.length) return [base];
      return targets.map((target) => ({ ...base, target }));
    });
    for (const url of source.urls) {
      const id = serviceForHost(url.host);
      if (!id) continue;
      fileServices.add(id);
      addEvidence(id, path, `calls https://${url.host}`, url.line);
    }
    const envVars = [...new Set(source.envVars.map((env) => env.name))];
    for (const env of source.envVars) {
      const names = envIndex.get(env.name) ?? new Set<string>();
      names.add(path);
      envIndex.set(env.name, names);
      const id = serviceForEnv(env.name);
      if (!id) continue;
      fileServices.add(id);
      const entry = service(id);
      if (!entry.envVars.includes(env.name)) entry.envVars.push(env.name);
      addEvidence(id, path, `reads ${env.name}`, env.line);
    }
    files.push({
      path,
      language,
      loc: source.loc,
      packageDir: packageDirOf(path),
      role: roleOf(path, source),
      imports,
      exports: source.exports.slice(0, 100),
      functions: [...new Set(source.functions)].slice(0, 100),
      classes: [...new Set(source.classes)].slice(0, 50),
      envVars,
      services: [...fileServices],
      resources: [],
      symbols: source.symbols.map((symbol) => ({
        ...symbol,
        id: `${path}#${symbol.name}`,
        calls: [...new Set(symbol.calls)],
      })),
    });
  }

  for (const path of paths) {
    const id = serviceForFile(path);
    if (id && !isSourcePath(path)) addEvidence(id, path, "configuration file present");
  }

  // Data resources: tables and functions defined in migrations, used through a client.
  const resources = new Map<string, DataResource>();
  const resource = (kind: DataResource["kind"], name: string, owner: string) => {
    const id = `${kind}:${name}`;
    let entry = resources.get(id);
    if (!entry) {
      entry = { id, kind, name, service: owner, definedIn: [], uses: [] };
      resources.set(id, entry);
    }
    return entry;
  };
  for (const definition of sqlDefinitions) {
    const entry = resource(
      definition.kind,
      definition.name,
      services.has("supabase") ? "supabase" : "postgres",
    );
    if (!entry.definedIn.includes(definition.path)) entry.definedIn.push(definition.path);
  }
  for (const model of prismaModels) {
    const entry = resource(
      "model",
      model.name.charAt(0).toLowerCase() + model.name.slice(1),
      "prisma",
    );
    if (!entry.definedIn.includes(model.path)) entry.definedIn.push(model.path);
  }
  const usesSupabase = services.has("supabase");
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const [path, source] of parsed) {
    const file = byPath.get(path);
    if (!file) continue;
    const uses: ResourceUse[] = [];
    for (const call of source.dataCalls) {
      if (call.method === "prisma") {
        uses.push({ id: resource("model", call.name, "prisma").id, line: call.line });
        continue;
      }
      // Any stack's ORM: SQLAlchemy, Django, GORM, JPA, Eloquent, EF, Ecto…
      // The receiver names the owning service, the name is the table/model.
      if (call.method === "table" || call.method === "model") {
        const owner = serviceForPackage(call.receiver) ?? call.receiver ?? "postgres";
        uses.push({
          id: resource(call.method, call.name.toLowerCase(), owner).id,
          line: call.line,
        });
        continue;
      }
      if (NON_DB_RECEIVER.test(call.receiver) || /^[A-Z]\w*$/.test(call.receiver)) continue;
      const looksLikeClient = /supabase|client|admin|\bdb\b|\bsb\b/i.test(call.receiver);
      const known = resources.has(
        `${call.method === "rpc" ? "rpc" : "table"}:${call.name.toLowerCase()}`,
      );
      if (!usesSupabase || (!looksLikeClient && !known)) continue;
      const kind = call.method === "rpc" ? "rpc" : call.method === "storage" ? "bucket" : "table";
      uses.push({
        id: resource(kind, kind === "bucket" ? call.name : call.name.toLowerCase(), "supabase").id,
        line: call.line,
      });
    }
    file.resources = uses;
    for (const use of uses) resources.get(use.id)!.uses.push({ path, line: use.line });
  }

  const symbolRelations: SymbolRelation[] = [];
  const symbolsByName = new Map<string, string[]>();
  for (const file of files)
    for (const symbol of file.symbols)
      symbolsByName.set(symbol.name, [...(symbolsByName.get(symbol.name) ?? []), symbol.id]);

  /**
   * "send" can be defined in a dozen files. A call only reaches symbols in
   * its own file or in files that file imports — picking the first name in the
   * repository produced beautifully confident edges to the wrong place.
   */
  const resolveCall = (fromPath: string, called: string): string | undefined => {
    const candidates = symbolsByName.get(called) ?? [];
    if (candidates.length <= 1) return candidates[0];
    // A definition in the calling file shadows any imported one.
    const own = candidates.find((id) => id.slice(0, id.indexOf("#")) === fromPath);
    if (own) return own;
    const imported = new Set(
      (byPath.get(fromPath)?.imports ?? [])
        .filter((ref) => ref.kind === "internal" && ref.target)
        .map((ref) => ref.target!),
    );
    const reachable = candidates.filter((id) => {
      const ownerPath = id.slice(0, id.indexOf("#"));
      return ownerPath === fromPath || imported.has(ownerPath);
    });
    return reachable[0];
  };

  for (const file of files)
    for (const symbol of file.symbols) {
      for (const called of symbol.calls) {
        const target = resolveCall(file.path, called);
        if (target) symbolRelations.push({ from: symbol.id, to: target, kind: "calls" });
      }
      if (symbol.kind === "method") {
        const owner = symbol.name.split(".")[0];
        const target = owner ? resolveCall(file.path, owner) : undefined;
        if (target) symbolRelations.push({ from: symbol.id, to: target, kind: "method-of" });
      }
    }

  // Type hierarchies: `class User(Base)`, `implements`, Rust traits, Go
  // embedding. Both ends resolve through the importing file's own graph.
  const relationshipScans = new Map<string, RelationshipScan>();
  for (const path of sourcePaths) {
    const text = contents.get(path);
    if (text) relationshipScans.set(path, scanRelationships(path, text, languageOf(path)));
  }
  // Persist the scan facts per file so cross-repository HTTP/topic matching
  // can run later from stored analyses alone (older snapshots lack them and
  // are treated as unknown, never guessed).
  for (const file of files) {
    const scan = relationshipScans.get(file.path);
    if (!scan) continue;
    if (scan.httpCalls.length) file.httpCalls = scan.httpCalls;
    if (scan.routes.length) file.routes = scan.routes;
    if (scan.queueUses.length) file.queueUses = scan.queueUses;
    if (scan.graphqlOperations.length) file.graphqlOperations = scan.graphqlOperations;
    if (scan.graphqlFields.length) file.graphqlFields = scan.graphqlFields;
  }
  for (const [path, scan] of relationshipScans)
    for (const ref of scan.hierarchy) {
      const from = resolveCall(path, ref.name);
      const to = resolveCall(path, ref.base);
      if (from && to) symbolRelations.push({ from, to, kind: ref.kind });
    }

  // Cross-language boundaries: a client call to /api/users and the route
  // serving it become one edge, even in different files and different stacks.
  const routesByKey = new Map<string, { path: string; route: RouteDef }[]>();
  for (const [path, scan] of relationshipScans)
    for (const route of scan.routes) {
      const key = `${route.method}:${route.path}`;
      routesByKey.set(key, [...(routesByKey.get(key) ?? []), { path, route }]);
    }
  for (const [path, scan] of relationshipScans) {
    const file = byPath.get(path);
    for (const call of scan.httpCalls) {
      const matches = routesByKey.get(`${call.method}:${call.path}`) ?? [];
      if (!matches.length) continue;
      const containing = file?.symbols
        .filter((symbol) => symbol.line <= call.line)
        .sort((a, b) => b.line - a.line)[0];
      const from = containing?.id ?? `${path}#module`;
      for (const { path: routePath, route } of matches) {
        const handler = route.handler ? resolveCall(routePath, route.handler) : undefined;
        const to = handler ?? `${routePath}#route:${route.method} ${route.path}`;
        symbolRelations.push({ from, to, kind: "http" });
      }
    }
  }
  // Cross-file fragment expansion: a root spread may reference a fragment
  // defined in another file of this repository (urql/Apollo style imports).
  // Root fields expand through the repo-wide fragment map; nested paths
  // through fragments stay unexpanded and are reported as a blind spot.
  const globalFragments = new Map<string, { fields: string[]; spreads: string[] }>();
  for (const scan of relationshipScans.values())
    for (const frag of scan.graphqlFragments ?? [])
      if (!globalFragments.has(frag.name))
        globalFragments.set(frag.name, { fields: frag.fields, spreads: frag.spreads });
  for (const scan of relationshipScans.values())
    for (const op of scan.graphqlOperations)
      if (op.spreads?.length) {
        const added: string[] = [];
        const seen = new Set<string>();
        const queue = [...op.spreads];
        while (queue.length) {
          const name = queue.shift()!;
          if (seen.has(name)) continue;
          seen.add(name);
          const frag = globalFragments.get(name);
          if (!frag) continue;
          for (const f of frag.fields)
            if (!op.fields.includes(f) && !added.includes(f)) added.push(f);
          queue.push(...frag.spreads);
        }
        if (added.length) op.fields = [...op.fields, ...added];
      }
  // GraphQL client->server edges within this repository: nested selection
  // paths walk this repo's schema (root type → field return types) onto the
  // exact Type.field definitions; root fields match operation+field. Either
  // way the edge lands on the resolver handler symbol when one is named.
  // Cross-repository matching runs later from the persisted per-file facts
  // in the dependency model, exactly like HTTP calls above.
  const graphqlFieldsByKey = new Map<string, Array<{ path: string; handler?: string }>>();
  const graphqlDefsByPath = new Map<string, Array<{ path: string; handler?: string }>>();
  const graphqlSchema = new Map<string, Map<string, string>>();
  const graphqlRoots = new Map<string, string>();
  for (const [path, scan] of relationshipScans)
    for (const def of scan.graphqlFields) {
      const at = { path, ...(def.handler ? { handler: def.handler } : {}) };
      if (def.operation) {
        const key = `${def.operation}:${def.field}`;
        const list = graphqlFieldsByKey.get(key) ?? [];
        list.push(at);
        graphqlFieldsByKey.set(key, list);
        if (!graphqlRoots.has(def.operation)) graphqlRoots.set(def.operation, def.typeName);
      }
      const pathKey = def.path ?? `${def.typeName}.${def.field}`;
      const byPathList = graphqlDefsByPath.get(pathKey) ?? [];
      byPathList.push(at);
      graphqlDefsByPath.set(pathKey, byPathList);
      if (def.returnType) {
        const typeFields = graphqlSchema.get(def.typeName) ?? new Map<string, string>();
        typeFields.set(def.field, def.returnType);
        graphqlSchema.set(def.typeName, typeFields);
      }
    }
  const emittedGraphQL = new Set<string>();
  const pushGraphQLEdge = (from: string, hit: { path: string; handler?: string }, label: string) => {
    const handler = hit.handler ? resolveCall(hit.path, hit.handler) : undefined;
    const to = handler ?? `${hit.path}#graphql:${label}`;
    const key = `${from}->${to}`;
    if (from === to || emittedGraphQL.has(key)) return;
    emittedGraphQL.add(key);
    symbolRelations.push({ from, to, kind: "graphql" });
  };
  for (const [path, scan] of relationshipScans) {
    const file = byPath.get(path);
    for (const op of scan.graphqlOperations) {
      const containing = file?.symbols
        .filter((symbol) => symbol.line <= op.line)
        .sort((a, b) => b.line - a.line)[0];
      const from = containing?.id ?? `${path}#module`;
      let nestedMatched = false;
      if (op.selections?.length) {
        const rootType = graphqlRoots.get(op.operation);
        if (rootType && graphqlSchema.size) {
          for (const selection of op.selections) {
            const segments = selection.split(".").filter(Boolean);
            let type = rootType;
            let ok = true;
            const trail: Array<{ hit: { path: string; handler?: string }; label: string }> = [];
            for (let s = 0; s < segments.length; s += 1) {
              const seg = segments[s]!;
              const typeFields = graphqlSchema.get(type);
              if (!typeFields?.has(seg)) {
                ok = false;
                break;
              }
              for (const hit of graphqlDefsByPath.get(`${type}.${seg}`) ?? [])
                trail.push({ hit, label: `${type}.${seg}` });
              type = typeFields.get(seg) ?? "";
              if (!type && s < segments.length - 1) {
                ok = false;
                break;
              }
            }
            if (ok) {
              nestedMatched = true;
              for (const t of trail) pushGraphQLEdge(from, t.hit, t.label);
            }
          }
        }
      }
      if (nestedMatched) continue;
      for (const fieldName of op.fields) {
        for (const hit of graphqlFieldsByKey.get(`${op.operation}:${fieldName}`) ?? [])
          pushGraphQLEdge(from, hit, `${op.operation}.${fieldName}`);
      }
    }
  }
  const dataFlows: DataFlowStep[] = [];
  for (const file of files)
    for (const use of file.resources) {
      const resourceName = use.id.split(":").slice(1).join(":");
      dataFlows.push({
        source: "request, input, or imported value",
        transform: file.symbols[0]?.name
          ? `${file.symbols[0].name} transforms or passes the value`
          : "file logic transforms or passes the value",
        destination: `${use.id} (${resourceName})`,
        path: file.path,
        line: use.line,
      });
    }

  // Cycles between runtime (non type-only) imports, via Tarjan's strongly connected components.
  const adjacency = new Map<string, string[]>();
  for (const file of files)
    adjacency.set(
      file.path,
      file.imports
        .filter((i) => i.kind === "internal" && !i.typeOnly && i.target)
        .map((i) => i.target!),
    );
  const cycles: string[][] = [];
  {
    let index = 0;
    const indices = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const strongConnect = (start: string) => {
      // Iterative Tarjan to stay safe on deep import chains.
      const work: { node: string; next: number }[] = [{ node: start, next: 0 }];
      indices.set(start, index);
      low.set(start, index);
      index += 1;
      stack.push(start);
      onStack.add(start);
      while (work.length) {
        const frame = work[work.length - 1]!;
        const neighbours = adjacency.get(frame.node) ?? [];
        if (frame.next < neighbours.length) {
          const next = neighbours[frame.next++]!;
          if (!adjacency.has(next)) continue;
          if (!indices.has(next)) {
            indices.set(next, index);
            low.set(next, index);
            index += 1;
            stack.push(next);
            onStack.add(next);
            work.push({ node: next, next: 0 });
          } else if (onStack.has(next)) {
            low.set(frame.node, Math.min(low.get(frame.node)!, indices.get(next)!));
          }
          continue;
        }
        work.pop();
        const parent = work[work.length - 1];
        if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
        if (low.get(frame.node) === indices.get(frame.node)) {
          const component: string[] = [];
          let member: string | undefined;
          do {
            member = stack.pop()!;
            onStack.delete(member);
            component.push(member);
          } while (member !== frame.node);
          if (component.length > 1) cycles.push(component.sort());
        }
      }
    };
    for (const path of adjacency.keys()) if (!indices.has(path)) strongConnect(path);
  }

  const internalEdges = files.reduce(
    (sum, file) => sum + file.imports.filter((i) => i.kind === "internal").length,
    0,
  );
  if (unresolved)
    limitations.push(
      `${unresolved} import(s) could not be resolved to a file or package; they are listed per file.`,
    );
  if (skipped)
    limitations.push(
      `${skipped} source file(s) were skipped because they exceed ${Math.round(MAX_SOURCE_BYTES / 1000)} KB.`,
    );
  const hasPolyglotSources = files.some((file) => !isJsTsPath(file.path));
  limitations.push(
    hasPolyglotSources
      ? "Imports outside JavaScript and TypeScript are read with language patterns, not full parsers: dynamic imports built from strings, generated code and framework conventions such as dependency injection may be missed."
      : "Imports built from runtime strings (e.g. import(variable)) and framework conventions such as file-based routing are not visible as edges.",
  );

  return {
    version: ANALYSIS_VERSION,
    generatedAt: new Date().toISOString(),
    method: hasPolyglotSources ? ("polyglot-patterns" as const) : ("typescript-ast" as const),
    ref,
    packages: resolver.workspacePackages,
    files,
    services: [...services.values()].sort((a, b) => b.files.length - a.files.length),
    resources: [...resources.values()].sort(
      (a, b) => b.uses.length - a.uses.length || a.name.localeCompare(b.name),
    ),
    envVars: [...envIndex.entries()]
      .map(([name, set]) => ({ name, files: [...set].sort() }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    cycles: cycles.sort((a, b) => b.length - a.length).slice(0, 25),
    stats: {
      treeFiles: paths.length,
      sourceFiles: paths.filter(isSourcePath).length,
      analyzedFiles: files.length,
      internalEdges,
      externalPackages: externalPackages.size,
      unresolvedImports: unresolved,
      skippedFiles: skipped,
      loc: files.reduce((sum, file) => sum + file.loc, 0),
      durationMs: Date.now() - started,
    },
    limitations,
    symbolRelations: symbolRelations.slice(0, 5000),
    dataFlows: dataFlows.slice(0, 2000),
  };
}

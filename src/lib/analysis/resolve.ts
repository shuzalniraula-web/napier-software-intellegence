import { ALL_SOURCE_EXTENSIONS, type LanguageId } from "./languages";
import type { ImportKind, WorkspacePackage } from "./types";

const NODE_BUILTINS = new Set([
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "fs/promises",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "stream/promises",
  "stream/web",
  "string_decoder",
  "timers",
  "timers/promises",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "util/types",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
]);

/** Every source extension, JS/TS first so path probing prefers them when a
 *  stem could match more than one language. */
const SOURCE_EXTENSIONS = ALL_SOURCE_EXTENSIONS;
const ASSET_PATTERN =
  /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|json|md|mdx|txt|html|wasm|glsl|vue|svelte|astro)(\?.*)?$/i;

/** Vendor and build output directories per ecosystem. */
const VENDOR_DIR =
  /(^|\/)(node_modules|dist|build|out|\.next|\.nuxt|\.output|\.vercel|\.turbo|coverage|vendor|target|venv|\.venv|__pycache__|Pods|\.dart_tool|\.gradle|bin|obj|\.git|\.cache)\//;

export interface PathAlias {
  /** tsconfig pattern such as "@/*" or "~lib" */
  pattern: string;
  /** repository-relative targets such as "src/*" */
  targets: string[];
}

export interface AliasScope {
  /** directory the aliases apply to ("" for repository root) */
  dir: string;
  aliases: PathAlias[];
}

export interface PackageManifest {
  dir: string;
  name?: string;
  main?: string;
  module?: string;
  types?: string;
  source?: string;
  exports?: unknown;
}

export interface ResolvedImport {
  kind: ImportKind;
  target?: string;
  /** One import can serve several files: a Go package import, a Java wildcard
   *  import, or a Python package resolve to every source file in a directory. */
  targets?: string[];
}

/** What each ecosystem's manifest tells us about mapping module paths. Read
 *  from the repository contents during analysis (engine.server.ts). */
export interface PolyglotRoots {
  /** module names declared in go.mod, e.g. "github.com/org/repo" */
  goModules: string[];
  /** composer.json PSR-4 prefixes (with backslashes) mapped to directories */
  psr4: { prefix: string; dir: string }[];
  /** pubspec.yaml name, so package: imports resolve into lib/ */
  dartPackage: string | null;
  /** directories that contain a Cargo.toml, for crate:: resolution */
  rustRoots: string[];
  /** source roots where Java-family packages live, e.g. "src/main/java" */
  javaRoots: string[];
}

export function dirname(path: string) {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

export function joinPath(...parts: string[]) {
  const out: string[] = [];
  for (const segment of parts.join("/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") out.pop();
    else out.push(segment);
  }
  return out.join("/");
}

export function packageNameOf(specifier: string) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

function isWithin(path: string, dir: string) {
  return dir === "" || path === dir || path.startsWith(`${dir}/`);
}

export class ImportResolver {
  private readonly packagesByName = new Map<string, PackageManifest>();
  private readonly scopes: AliasScope[];
  /** directory -> the source files directly inside it, for the languages
   *  whose resolution unit is a directory (Go, Java wildcards, Python packages). */
  private readonly filesByDir = new Map<string, string[]>();

  constructor(
    private readonly paths: Set<string>,
    manifests: PackageManifest[],
    scopes: AliasScope[],
    private readonly polyglot: PolyglotRoots = {
      goModules: [],
      psr4: [],
      dartPackage: null,
      rustRoots: [],
      javaRoots: [],
    },
  ) {
    for (const manifest of manifests)
      if (manifest.name) this.packagesByName.set(manifest.name, manifest);
    // Most specific directory first so nested packages override the root config.
    this.scopes = [...scopes].sort((a, b) => b.dir.length - a.dir.length);
    for (const path of paths) {
      const dir = dirname(path);
      const list = this.filesByDir.get(dir);
      if (list) list.push(path);
      else this.filesByDir.set(dir, [path]);
    }
  }

  /** Source files that live directly in a directory, tests last. */
  filesInDir(dir: string): string[] {
    const files = this.filesByDir.get(dir) ?? [];
    const isTest = (path: string) =>
      /(^|\/)([^/]*_test\.go|[^/]*Test\.(java|kt)|test_[^/]*\.py|[^/]*_test\.(py|rs)|[^/]*\.(spec|test)\.[cm]?[jt]sx?)$/.test(
        path,
      );
    return [...files.filter((path) => !isTest(path)), ...files.filter(isTest)];
  }

  get workspacePackages(): WorkspacePackage[] {
    return [...this.packagesByName.values()].map((manifest) => ({
      name: manifest.name!,
      dir: manifest.dir,
    }));
  }

  /** Resolves a path without extension to a concrete file, following TS/Node conventions. */
  private probe(base: string): string | null {
    if (this.paths.has(base) && !base.endsWith("/")) {
      if (SOURCE_EXTENSIONS.some((ext) => base.endsWith(ext)) || ASSET_PATTERN.test(base))
        return base;
    }
    // ESM-style "./x.js" that actually points at "./x.ts"
    const jsMatch = /\.(m|c)?jsx?$/.exec(base);
    if (jsMatch) {
      const stem = base.slice(0, -jsMatch[0].length);
      for (const ext of [".ts", ".tsx", ".mts", ".cts"])
        if (this.paths.has(stem + ext)) return stem + ext;
    }
    for (const ext of SOURCE_EXTENSIONS) if (this.paths.has(base + ext)) return base + ext;
    if (this.paths.has(`${base}.d.ts`)) return `${base}.d.ts`;
    for (const ext of SOURCE_EXTENSIONS)
      if (this.paths.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
    if (this.paths.has(`${base}/index.d.ts`)) return `${base}/index.d.ts`;
    return null;
  }

  private viaAliases(from: string, specifier: string): string | null {
    for (const scope of this.scopes) {
      if (!isWithin(from, scope.dir)) continue;
      for (const alias of scope.aliases) {
        const star = alias.pattern.indexOf("*");
        let rest: string | null = null;
        if (star === -1) {
          if (specifier === alias.pattern) rest = "";
        } else {
          const prefix = alias.pattern.slice(0, star);
          const suffix = alias.pattern.slice(star + 1);
          if (
            specifier.startsWith(prefix) &&
            specifier.endsWith(suffix) &&
            specifier.length >= prefix.length + suffix.length
          )
            rest = specifier.slice(prefix.length, specifier.length - suffix.length);
        }
        if (rest === null) continue;
        for (const target of alias.targets) {
          const hit = this.probe(joinPath(target.replace("*", rest)));
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  private viaWorkspace(specifier: string): string | null {
    const name = packageNameOf(specifier);
    const manifest = this.packagesByName.get(name);
    if (!manifest) return null;
    const subpath = specifier.slice(name.length).replace(/^\//, "");
    if (subpath) {
      return (
        this.probe(joinPath(manifest.dir, subpath)) ??
        this.probe(joinPath(manifest.dir, "src", subpath))
      );
    }
    const exportsField = manifest.exports;
    const exportTargets: string[] = [];
    const collect = (value: unknown) => {
      if (typeof value === "string") exportTargets.push(value);
      else if (value && typeof value === "object")
        for (const [key, nested] of Object.entries(value as Record<string, unknown>))
          if (key === "." || !key.startsWith(".")) collect(nested);
    };
    collect(exportsField);
    for (const candidate of [
      manifest.source,
      ...exportTargets,
      manifest.module,
      manifest.main,
      manifest.types,
      "src/index",
      "index",
    ]) {
      if (!candidate) continue;
      const hit = this.probe(joinPath(manifest.dir, candidate));
      if (hit) return hit;
    }
    return null;
  }

  resolve(from: string, specifier: string): ResolvedImport {
    const clean = specifier.split("?")[0] ?? specifier;
    if (clean.startsWith("node:") || NODE_BUILTINS.has(clean))
      return { kind: "builtin", target: clean.replace(/^node:/, "") };
    if (clean.startsWith(".") || clean.startsWith("/")) {
      const base = clean.startsWith("/") ? joinPath(clean) : joinPath(dirname(from), clean);
      const hit = this.probe(base);
      if (hit) return { kind: ASSET_PATTERN.test(hit) ? "asset" : "internal", target: hit };
      if (ASSET_PATTERN.test(clean)) return { kind: "asset", target: base };
      return { kind: "unresolved", target: base };
    }
    const aliased = this.viaAliases(from, clean);
    if (aliased)
      return { kind: ASSET_PATTERN.test(aliased) ? "asset" : "internal", target: aliased };
    const workspace = this.viaWorkspace(clean);
    if (workspace) return { kind: "internal", target: workspace };
    if (/^(@\/|~\/|#)/.test(clean)) return { kind: "unresolved" };
    if (/^(virtual:|\$|astro:|bun:)/.test(clean)) return { kind: "builtin", target: clean };
    return { kind: "external", target: packageNameOf(clean) };
  }

  /** Languages whose files are units of composition: a resolved reference is
   *  a dependency edge even when the file is stylesheet-shaped. */
  private static readonly COMPOSITION_LANGUAGES = new Set<LanguageId>([
    "css",
    "scss",
    "less",
    "html",
    "vue",
    "svelte",
  ]);

  private internal(target: string, language: LanguageId): ResolvedImport {
    const asset = !ImportResolver.COMPOSITION_LANGUAGES.has(language) && ASSET_PATTERN.test(target);
    return { kind: asset ? "asset" : "internal", target };
  }

  private probeModule(base: string, extensions: string[]): string | null {
    for (const extension of extensions) {
      if (this.paths.has(base + extension)) return base + extension;
      if (this.paths.has(`${base}/__init__${extension}`)) return `${base}/__init__${extension}`;
    }
    return null;
  }

  /**
   * Resolves an import written in any language other than JavaScript or
   * TypeScript. Each language's module arithmetic lives in one branch below;
   * everything filesystem-shaped goes through probe() and filesInDir().
   */
  resolvePolyglot(from: string, specifier: string, language: LanguageId): ResolvedImport {
    const clean = (specifier.split("?")[0] ?? specifier).trim();
    if (!clean) return { kind: "unresolved" };
    const fromDir = dirname(from);

    const relative = (base: string): ResolvedImport => {
      const hit = this.probe(base);
      if (hit) return this.internal(hit, language);
      return { kind: "unresolved", target: base };
    };

    switch (language) {
      case "python":
        return this.pythonResolve(from, clean);
      case "go":
        return this.goResolve(clean);
      case "rust":
        return this.rustResolve(from, clean);
      case "java":
      case "kotlin":
      case "scala":
        return this.jvmResolve(clean, language);
      case "c":
      case "cpp":
      case "objc":
        return this.cResolve(from, clean);
      case "csharp":
        return this.csharpResolve(clean);
      case "ruby":
        return clean.startsWith(".") || clean.startsWith("/")
          ? relative(clean.startsWith("/") ? joinPath(clean) : joinPath(fromDir, clean))
          : { kind: "external", target: clean };
      case "php":
        return this.phpResolve(from, clean, language);
      case "swift": {
        // A same-project module is a file (Module.swift) or a directory of
        // them; anything else is an SDK or third-party module.
        const direct = this.probe(joinPath(clean)) ?? this.probe(joinPath("Sources", clean));
        if (direct) return this.internal(direct, language);
        const dirFiles = this.filesInDir(clean);
        if (dirFiles.length) return { kind: "internal", target: dirFiles[0]!, targets: dirFiles };
        return { kind: "external", target: clean };
      }
      case "dart":
        return this.dartResolve(from, clean, language);
      case "elixir":
        return this.dotPathResolve(clean, [".ex", ".exs"], ["lib", ""]);
      case "haskell":
        return this.dotPathResolve(clean, [".hs", ".lhs"], ["", "src"]);
      case "lua":
        return this.luaResolve(from, clean, language);
      case "css":
      case "scss":
      case "less":
        return this.styleResolve(from, clean, language);
      case "solidity":
        return clean.startsWith(".") || clean.startsWith("/")
          ? relative(clean.startsWith("/") ? joinPath(clean) : joinPath(fromDir, clean))
          : { kind: "external", target: clean };
      default:
        break;
    }
    // Shell, R, SQL, HTML-family and anything the registry maps to "other":
    // a path-shaped specifier resolves, everything else is external.
    if (clean.startsWith(".") || clean.startsWith("/"))
      return relative(clean.startsWith("/") ? joinPath(clean) : joinPath(fromDir, clean));
    if (/\.[a-z0-9]+$/i.test(clean)) return relative(joinPath(fromDir, clean));
    return { kind: "external", target: clean };
  }

  /** Python: leading dots walk up packages, dotted names are module paths. */
  private pythonResolve(from: string, clean: string): ResolvedImport {
    const dotMatch = /^\.+/.exec(clean);
    if (dotMatch) {
      const level = dotMatch[0].length;
      let base = dirname(from);
      for (let up = 1; up < level; up += 1) base = dirname(base);
      const rest = clean.slice(level).replace(/\./g, "/");
      if (!rest) {
        const init = this.probeModule(base, [".py", ".pyi", ".pyx"]);
        return init ? { kind: "internal", target: init } : { kind: "unresolved", target: base };
      }
      const target = joinPath(base, rest);
      const hit = this.probeModule(target, [".py", ".pyi", ".pyx"]);
      return hit ? { kind: "internal", target: hit } : { kind: "unresolved", target };
    }
    const asPath = clean.replace(/\./g, "/");
    // Absolute imports resolve against the repository root, the common source
    // roots, and the importing file's own directory tree — flat layouts and
    // scripts run with their own directory on the path.
    const roots = ["", "src", "lib", dirname(from), dirname(dirname(from))];
    for (const root of roots) {
      const hit = this.probeModule(joinPath(root, asPath), [".py", ".pyi", ".pyx"]);
      if (hit) return { kind: "internal", target: hit };
    }
    return { kind: "external", target: clean.split(".")[0]! };
  }

  /** Go: an import path inside the module is a directory of files. */
  private goResolve(clean: string): ResolvedImport {
    for (const module of this.polyglot.goModules) {
      if (!clean.startsWith(`${module}/`)) continue;
      const dir = clean.slice(module.length + 1);
      const files = this.filesInDir(dir).filter((path) => path.endsWith(".go"));
      if (files.length) return { kind: "internal", target: files[0]!, targets: files };
      return { kind: "unresolved", target: dir };
    }
    return { kind: "external", target: clean };
  }

  /** Rust: mod declares a sibling file; crate/super/self walk the module tree. */
  private rustResolve(from: string, clean: string): ResolvedImport {
    const declared = /^mod:(.+)$/.exec(clean);
    if (declared) {
      // mod pool; in src/db.rs is src/db/pool.rs; mod db; in src/main.rs is
      // src/db.rs. The declaring module's own stem names its subdirectory.
      const fromDir = dirname(from);
      const stem = (from.split("/").pop() ?? "").replace(/\.rs$/, "");
      const candidates = [joinPath(fromDir, stem, declared[1]!), joinPath(fromDir, declared[1]!)];
      for (const candidate of candidates) {
        const hit = this.probeRustModule(candidate);
        if (hit) return { kind: "internal", target: hit };
      }
      return { kind: "unresolved", target: declared[1]! };
    }
    const segments = clean.split("::").filter(Boolean);
    if (segments.length < 2) return { kind: "external", target: clean };
    const head = segments[0];
    let base: string | null = null;
    if (head === "crate") {
      // crate::a::b resolves against each crate's src/, longest path first.
      const roots = [...this.polyglot.rustRoots.map((root) => joinPath(root, "src")), "src", ""];
      for (let take = segments.length; take >= 2; take -= 1) {
        const rest = segments.slice(1, take).join("/");
        for (const root of roots) {
          const hit = this.probeRustModule(joinPath(root, rest));
          if (hit) return { kind: "internal", target: hit };
        }
      }
      return { kind: "unresolved", target: clean };
    }
    if (head === "super" || head === "self") {
      base = dirname(from);
      if (head === "super") base = dirname(base);
      for (let take = segments.length; take >= 2; take -= 1) {
        const hit = this.probeRustModule(joinPath(base, segments.slice(1, take).join("/")));
        if (hit) return { kind: "internal", target: hit };
      }
      return { kind: "unresolved", target: clean };
    }
    // External crate names (serde, tokio) resolve to files only when a local
    // module of that name exists beside the importer.
    for (let take = segments.length; take >= 2; take -= 1) {
      const hit = this.probeRustModule(joinPath(dirname(from), segments.slice(0, take).join("/")));
      if (hit) return { kind: "internal", target: hit };
    }
    return { kind: "external", target: head! };
  }

  private probeRustModule(base: string): string | null {
    if (this.paths.has(`${base}.rs`)) return `${base}.rs`;
    if (this.paths.has(`${base}/mod.rs`)) return `${base}/mod.rs`;
    return null;
  }

  /** Java, Kotlin and Scala: a dotted path is a directory record. */
  private jvmResolve(clean: string, language: LanguageId): ResolvedImport {
    const wildcard = /\.\*$/.test(clean);
    const stripped = clean.replace(/\.\*$/, "").replace(/\s*\{[^}]*\}$/, "");
    const asPath = stripped.replace(/\./g, "/");
    const extension = language === "java" ? ".java" : language === "kotlin" ? ".kt" : ".scala";
    for (const root of ["", ...this.polyglot.javaRoots]) {
      if (wildcard) {
        const files = this.filesInDir(joinPath(root, asPath)).filter((path) =>
          language === "kotlin" ? /\.kts?$/.test(path) : path.endsWith(extension),
        );
        if (files.length) return { kind: "internal", target: files[0]!, targets: files };
        continue;
      }
      const hit = this.probe(joinPath(root, asPath));
      if (hit) return { kind: "internal", target: hit };
    }
    return { kind: "external", target: stripped.split(".")[0]! };
  }

  /** C, C++ and Objective-C: local includes are file-relative, then project
   *  include directories. Angle-bracket includes never reach here. */
  private cResolve(from: string, clean: string): ResolvedImport {
    if (clean.startsWith("<")) return { kind: "builtin", target: clean.replace(/[<>]/g, "") };
    const candidates = [
      joinPath(dirname(from), clean),
      joinPath(clean),
      joinPath("include", clean),
      joinPath("src", clean),
      joinPath("Sources", clean),
    ];
    for (const candidate of candidates) {
      const hit = this.probe(candidate);
      if (hit) return this.internal(hit, "c");
    }
    return { kind: "unresolved", target: clean };
  }

  /** PHP: composer PSR-4 prefixes map namespaces onto directories. */
  private phpResolve(from: string, clean: string, language: LanguageId): ResolvedImport {
    if (clean.startsWith(".") || clean.startsWith("/")) {
      const hit = this.probe(joinPath(dirname(from), clean));
      return hit ? this.internal(hit, language) : { kind: "unresolved", target: clean };
    }
    const normalized = clean.replace(/\\/g, "/");
    const sorted = [...this.polyglot.psr4].sort((a, b) => b.prefix.length - a.prefix.length);
    for (const entry of sorted) {
      const prefix = entry.prefix.replace(/\\/g, "/").replace(/\/+$/, "");
      if (!prefix || !normalized.startsWith(`${prefix}/`)) continue;
      const hit = this.probe(joinPath(entry.dir, normalized.slice(prefix.length + 1)));
      if (hit) return this.internal(hit, language);
    }
    const hit = this.probe(normalized);
    return hit
      ? this.internal(hit, language)
      : { kind: "external", target: normalized.split("/")[0]! };
  }

  /** Dart: package: imports point into the pubspec's own lib/ directory. */
  private dartResolve(from: string, clean: string, language: LanguageId): ResolvedImport {
    if (clean.startsWith("package:")) {
      const rest = clean.slice("package:".length);
      const slash = rest.indexOf("/");
      const name = slash === -1 ? rest : rest.slice(0, slash);
      const sub = slash === -1 ? "" : rest.slice(slash + 1);
      if (this.polyglot.dartPackage && name === this.polyglot.dartPackage && sub) {
        const hit = this.probe(joinPath("lib", sub));
        if (hit) return this.internal(hit, language);
      }
      return { kind: "external", target: name };
    }
    if (clean.startsWith(".") || clean.startsWith("/")) {
      const hit = this.probe(joinPath(dirname(from), clean));
      return hit ? this.internal(hit, language) : { kind: "unresolved", target: clean };
    }
    return { kind: "external", target: clean };
  }

  /** Lua: dots or slashes, with the init.lua convention. */
  private luaResolve(from: string, clean: string, language: LanguageId): ResolvedImport {
    if (clean.startsWith(".") || clean.startsWith("/")) {
      const base = joinPath(dirname(from), clean);
      const hit = this.probe(base) ?? this.probe(`${base}/init`);
      return hit ? this.internal(hit, language) : { kind: "unresolved", target: base };
    }
    const asPath = clean.replace(/\./g, "/");
    const hit =
      this.probe(asPath) ?? this.probe(joinPath("lua", asPath)) ?? this.probe(`${asPath}/init`);
    return hit ? this.internal(hit, language) : { kind: "external", target: clean.split(".")[0]! };
  }

  /** Stylesheets: @import composes files; Sass understands partials and
   *  extensionless imports. The reference is a real dependency edge. */
  private styleResolve(from: string, clean: string, language: LanguageId): ResolvedImport {
    let base: string;
    if (clean.startsWith(".") || clean.startsWith("/"))
      base = clean.startsWith("/") ? joinPath(clean) : joinPath(dirname(from), clean);
    else base = joinPath(dirname(from), clean);
    // Sass partial: @import "variables" or "./mixins/button" resolve to
    // _variables.scss / _button.scss — the underscore prefixes the basename.
    const baseName = base.split("/").pop() ?? base;
    const partial = baseName.startsWith("_") ? null : joinPath(dirname(base), `_${baseName}`);
    const hit = this.probe(base) ?? (partial ? this.probe(partial) : null);
    if (hit) return this.internal(hit, language);
    if (ASSET_PATTERN.test(clean)) return { kind: "asset", target: joinPath(dirname(from), clean) };
    return { kind: "unresolved", target: base };
  }

  /** C#: `using A.B.C` names a namespace, which is a file (Namespace.cs) or,
      more often, a directory of them — every file in it becomes an edge. */
  private csharpResolve(clean: string): ResolvedImport {
    const asPath = clean.replace(/\./g, "/");
    for (const root of ["", "src"]) {
      const file = this.probe(joinPath(root, asPath));
      if (file) return { kind: "internal", target: file };
      const files = this.filesInDir(joinPath(root, asPath)).filter((path) => path.endsWith(".cs"));
      if (files.length) return { kind: "internal", target: files[0]!, targets: files };
    }
    return { kind: "external", target: clean.split(".")[0]! };
  }

  /** Dotted module paths that map onto directories: C#, Elixir, Haskell. */
  private dotPathResolve(clean: string, extensions: string[], roots: string[]): ResolvedImport {
    const asPath = clean.replace(/\./g, "/");
    for (const root of roots) {
      for (const extension of extensions) {
        if (this.paths.has(joinPath(root, asPath) + extension))
          return { kind: "internal", target: joinPath(root, asPath) + extension };
      }
    }
    return { kind: "external", target: clean.split(".")[0]! };
  }
}

export function isSourcePath(path: string) {
  return (
    SOURCE_EXTENSIONS.some((ext) => path.endsWith(ext)) &&
    !path.endsWith(".d.ts") &&
    !/\.min\.[cm]?js$/.test(path) &&
    !VENDOR_DIR.test(path)
  );
}

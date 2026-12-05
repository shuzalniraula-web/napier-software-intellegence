/**
 * The polyglot extractor. Reads a source file of any language into the same
 * ParsedSource shape the TypeScript AST parser produces, so the engine, the
 * graph, the guard and the MCP tools never learn a language-specific path.
 *
 * Method: line patterns. Real parsers per language would be heavier than the
 * whole analysis pipeline; patterns find what dependency graphs actually need
 * — import specifiers, exported names, top-level symbols, environment reads
 * and service hosts — with the precision limitations stated in the analysis
 * output. Dynamic imports assembled from strings and generated code are the
 * known blind spots, exactly as for the TypeScript path.
 */

import { profileForPath, type LanguageId, type LanguageProfile } from "./languages";
import type { ParsedSource, RawDataCall, RawImport, RawSymbol } from "./parse-core";
import { bodyLines, callsInBody, scanSource, type ScannedSource } from "./scan";

const URL_PATTERN = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?=[/:?#]|$)/gi;
/** Env var names in practice are SCREAMING_SNAKE; this keeps assignments,
 *  dictionary keys and short false positives out. */
const ENV_NAME = /^[A-Z_][A-Z0-9_]{2,}$/;

interface ImportRule {
  /** Group 1 captures the raw specifier. */
  pattern: RegExp;
  /** Turns the raw specifier into the specifier the resolver understands. */
  spec?: (raw: string) => string;
  /** Group index of a comma-separated import list, when the language has one. */
  namesGroup?: number;
  /** Names captured but only used as a namespace (import * as ns). */
  namespace?: boolean;
}

/** Per-language import syntax. Languages with structure the line patterns
 *  cannot express (Go's parenthesised import blocks) are handled in code. */
const IMPORT_RULES: Partial<Record<LanguageId, ImportRule[]>> = {
  python: [
    {
      pattern: /^\s*from\s+([\w.]+)\s+import\s+(.+)$/,
      namesGroup: 2,
    },
    {
      pattern: /^\s*import\s+([\w.]+)/,
    },
  ],
  rust: [
    {
      // use crate::a::b::C; / use super::x::y; / use std::collections::HashMap;
      pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;{]+)/,
      spec: (raw) => raw.trim().replace(/::self$/, ""),
    },
    {
      // mod foo; declares a sibling file — the resolver treats the marker.
      pattern: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/,
      spec: (name) => `mod:${name}`,
    },
  ],
  java: [{ pattern: /^\s*import\s+(?:static\s+)?([\w.$]+?)(\.\*)?\s*;/ }],
  kotlin: [{ pattern: /^\s*import\s+([\w.]+)(\.\*)?\s*$/ }],
  scala: [
    {
      pattern: /^\s*import\s+([\w.]+?)(?:\s*\{[^}]*\})?\s*$/,
      spec: (raw) => raw.trim(),
    },
  ],
  objc: [{ pattern: /^\s*#\s*import\s+"([^"]+)"/ }],
  csharp: [{ pattern: /^\s*using\s+(?:static\s+)?([\w.]+)\s*;/ }],
  ruby: [
    {
      // require_relative paths are file-relative even without a ./ prefix.
      pattern: /^\s*require_relative\s+["']([^"']+)["']/,
      spec: (raw) => (/^\.{0,2}\//.test(raw) || raw.startsWith("/") ? raw : `./${raw}`),
    },
    { pattern: /^\s*require\s+["']([^"']+)["']/ },
    { pattern: /^\s*load\s+["']([^"']+)["']/ },
  ],
  php: [
    {
      pattern: /^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/,
      spec: (raw) => raw.replace(/\\/g, "/"),
    },
    { pattern: /^\s*(?:require|include)(?:_once)?\s*["']([^"']+)["']/ },
  ],
  swift: [{ pattern: /^\s*import\s+(?:struct\s+|class\s+|func\s+)?(\w+)/ }],
  dart: [
    { pattern: /^\s*import\s+["']([^"']+)["']/ },
    { pattern: /^\s*export\s+["']([^"']+)["']/, namespace: true },
  ],
  elixir: [
    { pattern: /^\s*(?:alias|import|use)\s+([\w.]+)/ },
    { pattern: /^\s*require\s+([\w.]+)/ },
  ],
  haskell: [{ pattern: /^\s*import\s+(?:qualified\s+)?([\w.]+)/ }],
  lua: [{ pattern: /\brequire\s*\(?\s*["']([^"']+)["']/ }],
  perl: [{ pattern: /^\s*use\s+([\w:]+)/ }, { pattern: /^\s*require\s+["']([^"']+)["']/ }],
  shell: [
    { pattern: /^\s*(?:source|\.)\s+["']?([^"'\s;]+)["']?\s*;?/ },
    { pattern: /^\s*(?:source|\.)\s+["']([^"']+)["']/ },
  ],
  r: [{ pattern: /\bsource\s*\(\s*["']([^"']+)["']/ }],
  solidity: [
    { pattern: /^\s*import\s*\{[^}]*\}\s*from\s*["']([^"']+)["']/ },
    { pattern: /^\s*import\s+["']([^"']+)["']/ },
  ],
  css: [{ pattern: /@import\s+["']([^"']+)["']/ }],
  scss: [
    { pattern: /@import\s+["']([^"']+)["']/ },
    { pattern: /@use\s+["']([^"']+)["']/ },
    { pattern: /@forward\s+["']([^"']+)["']/ },
  ],
  less: [{ pattern: /@import\s+\(?:[^)]*\)?\s*["']([^"']+)["']/ }],
  html: [
    { pattern: /<script[^>]*\ssrc=["']([^"']+)["']/ },
    { pattern: /<link[^>]*\shref=["']([^"']+)["']/ },
  ],
  // Vue and Svelte carry a script block with ordinary imports plus the
  // component references in the template.
  vue: [
    { pattern: /^\s*import\s+["']([^"']+)["']/ },
    { pattern: /^\s*import\s+.*?from\s+["']([^"']+)["']/ },
    { pattern: /<script[^>]*\ssrc=["']([^"']+)["']/ },
  ],
  svelte: [
    { pattern: /^\s*import\s+.*?from\s+["']([^"']+)["']/ },
    { pattern: /<script[^>]*\ssrc=["']([^"']+)["']/ },
  ],
};

/** C, C++ and Objective-C local includes. Angle-bracket includes are system
 *  headers and are skipped on purpose. */
const C_LOCAL_INCLUDE = /^\s*#\s*(?:import|include)\s*"([^"]+)"/;

interface EnvRule {
  pattern: RegExp;
}

const ENV_RULES: Partial<Record<LanguageId, EnvRule[]>> = {
  python: [
    { pattern: /os\.environ\[["']([\w]+)["']\]/g },
    { pattern: /os\.environ\.get\(\s*["']([\w]+)["']/g },
    { pattern: /os\.getenv\(\s*["']([\w]+)["']/g },
  ],
  go: [{ pattern: /os\.Getenv\(\s*["']([\w]+)["']/g }],
  rust: [
    { pattern: /env::var(?:Or)?\(\s*["']([\w]+)["']/g },
    { pattern: /env!\(\s*["']([\w]+)["']/g },
  ],
  java: [
    { pattern: /System\.getenv\(\s*["']([\w]+)["']/g },
    { pattern: /System\.getProperty\(\s*["']([\w.]+)["']/g },
  ],
  kotlin: [{ pattern: /System\.getenv\(\s*["']([\w]+)["']/g }],
  csharp: [{ pattern: /GetEnvironmentVariable\(\s*["']([\w]+)["']/g }],
  ruby: [
    { pattern: /\bENV\[?["']([\w]+)["']?/g },
    { pattern: /\bENV\.fetch\(\s*["']([\w]+)["']/g },
  ],
  php: [
    { pattern: /\bgetenv\(\s*["']([\w]+)["']/g },
    { pattern: /\$_ENV\[?["']([\w]+)["']?/g },
    { pattern: /\$_SERVER\[?["']([\w]+)["']?/g },
  ],
  c: [{ pattern: /\bgetenv\(\s*["']([\w]+)["']/g }],
  cpp: [{ pattern: /\bgetenv\(\s*["']([\w]+)["']/g }],
  objc: [{ pattern: /\b(?:getenv|NSProcessInfo)[\s\S]{0,40}?["']([\w]+)["']/g }],
  swift: [{ pattern: /ProcessInfo\.processInfo\.environment\[?["']([\w]+)["']\]?/g }],
  dart: [{ pattern: /Platform\.environment\[?["']([\w]+)["']\]?/g }],
  elixir: [{ pattern: /System\.get_env\(\s*["']([\w]+)["']/g }],
  lua: [{ pattern: /os\.getenv\(\s*["']([\w]+)["']/g }],
};

/** Any language: the two spellings of "read a declared environment variable". */
const GENERIC_ENV_RULES: EnvRule[] = [
  { pattern: /\bENV\[?["']([A-Z_][A-Z0-9_]{2,})["']\]?/g },
  { pattern: /\benviron\[?["']([A-Z_][A-Z0-9_]{2,})["']\]?/g },
];

interface SymbolRules {
  functions: RegExp[];
  classes: RegExp[];
}

const SYMBOL_RULES: Partial<Record<LanguageId, SymbolRules>> = {
  python: {
    functions: [/^\s*(?:async\s+)?def\s+(\w+)/],
    classes: [/^\s*class\s+(\w+)/],
  },
  go: {
    functions: [/^\s*func\s+(?:\([^)]*\)\s*)?(\w+)/],
    classes: [/^\s*type\s+(\w+)\s+(?:struct|interface)/],
  },
  rust: {
    functions: [
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+(\w+)/,
    ],
    classes: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union|type|const|static)\s+(\w+)/],
  },
  java: {
    functions: [
      /^\s*(?:public|private|protected|static|final|abstract|synchronized|\s)+[^(){};]+\s+(\w+)\s*\([^;{]*\)\s*(?:throws[\w\s.,]+)?\{/,
    ],
    classes: [/(?:^|\s)(?:class|interface|enum|record)\s+(\w+)/],
  },
  kotlin: {
    functions: [
      /^\s*(?:public|private|protected|internal|open|override|suspend|\s)*fun\s+(?:<[^>]*>\s*)?(\w+)/,
    ],
    classes: [
      /(?:^|\s)(?:class|interface|object|enum\s+class|annotation\s+class|data\s+class)\s+(\w+)/,
    ],
  },
  csharp: {
    functions: [
      /^\s*(?:public|private|protected|internal|static|virtual|override|async|partial|\s)*[^(){};]+\s+(\w+)\s*\([^;{]*\)\s*\{/,
    ],
    classes: [/(?:^|\s)(?:class|interface|struct|enum|record|delegate)\s+(\w+)/],
  },
  ruby: {
    functions: [/^\s*def\s+([\w.!?]+)/],
    classes: [/^\s*(?:class|module)\s+(\w+)/],
  },
  php: {
    functions: [/^\s*(?:public|private|protected|static|final|abstract|\s)*function\s+(\w+)/],
    classes: [/^\s*(?:final\s+|abstract\s+)?(?:class|interface|trait|enum)\s+(\w+)/],
  },
  swift: {
    functions: [
      /^\s*(?:public|private|internal|fileprivate|open|static|class|mutating|override|\s)*func\s+(\w+)/,
    ],
    classes: [/(?:^|\s)(?:class|struct|protocol|enum|extension|actor)\s+(\w+)/],
  },
  dart: {
    functions: [/^\s*(?:static\s+)?[\w<>,\s?]+\s+(\w+)\s*\([^;{]*\)\s*(?:async\s*)?[{=]/],
    classes: [/(?:^|\s)(?:class|mixin|enum|extension\s+type)\s+(\w+)/],
  },
  elixir: {
    functions: [/^\s*defp?\s+(\w+)/, /^\s*defp?\s+(\w+)\?/],
    classes: [/^\s*defmodule\s+([\w.]+)/],
  },
  haskell: {
    functions: [/^([a-z]\w*)\s*::/],
    classes: [/^(?:data|newtype|type|class)\s+(\w+)/],
  },
  lua: {
    functions: [/^\s*(?:local\s+)?function\s+([\w.:]+)/],
    classes: [],
  },
  solidity: {
    functions: [/^\s*function\s+(\w+)/],
    classes: [/(?:^|\s)(?:contract|library|interface|struct|enum)\s+(\w+)/],
  },
  perl: {
    functions: [/^\s*sub\s+(\w+)/],
    classes: [/^\s*package\s+([\w:]+)/],
  },
};

type StrippedLine = { text: string; line: number };

/** How a language marks the end of a declaration body. */
function bodyKind(id: LanguageId): "brace" | "indent" | "end-keyword" {
  if (id === "python" || id === "haskell") return "indent";
  if (
    id === "ruby" ||
    id === "elixir" ||
    id === "lua" ||
    id === "shell" ||
    id === "perl" ||
    id === "r"
  )
    return "end-keyword";
  return "brace";
}

/** Go's parenthesised import block needs state, so it is scanned directly. */
function goImports(stripped: StrippedLine[]): RawImport[] {
  const imports: RawImport[] = [];
  let inBlock = false;
  for (const { text, line } of stripped) {
    const open = /^\s*import\s*\(/.exec(text);
    if (open) inBlock = true;
    const single = /^\s*import\s+(?:\w+\s+)?"([^"]+)"/.exec(text);
    if (single && !inBlock) {
      imports.push({
        specifier: single[1]!,
        line,
        typeOnly: false,
        dynamic: false,
        names: [],
        namespace: false,
        defaultName: null,
      });
      continue;
    }
    if (inBlock || open) {
      for (const match of text.matchAll(/"([^"]+)"/g)) {
        imports.push({
          specifier: match[1]!,
          line,
          typeOnly: false,
          dynamic: false,
          names: [],
          namespace: false,
          defaultName: null,
        });
      }
      if (open && /\)/.test(text)) inBlock = false;
      continue;
    }
  }
  return imports;
}

function parseNamedList(raw: string): string[] {
  const cleaned = raw.replace(/^\(/, "").replace(/\)$/, "").replace(/\\$/, "").replace(/[()]/g, "");
  return cleaned
    .split(",")
    .map((part) =>
      part
        .trim()
        .split(/\s+as\s+/i)[0]
        ?.trim(),
    )
    .filter((name): name is string => !!name);
}

function extractImports(profile: LanguageProfile, stripped: StrippedLine[]): RawImport[] {
  const make = (
    specifier: string,
    line: number,
    names?: string[],
    namespace?: boolean,
  ): RawImport => ({
    specifier,
    line,
    typeOnly: false,
    dynamic: false,
    names: names ?? [],
    namespace: namespace ?? false,
    defaultName: null,
  });

  if (profile.id === "go") return goImports(stripped);
  if (profile.id === "c" || profile.id === "cpp" || profile.id === "objc") {
    const imports: RawImport[] = [];
    for (const { text, line } of stripped) {
      const match = C_LOCAL_INCLUDE.exec(text);
      if (match) imports.push(make(match[1]!, line));
    }
    return imports;
  }

  const rules = IMPORT_RULES[profile.id];
  if (!rules) return [];
  const imports: RawImport[] = [];
  for (const { text, line } of stripped) {
    for (const rule of rules) {
      const match = rule.pattern.exec(text);
      if (!match) continue;
      const raw = match[1];
      if (!raw) continue;
      const names = rule.namesGroup ? parseNamedList(match[rule.namesGroup] ?? "") : [];
      const specifier = rule.spec ? rule.spec(raw) : raw;
      imports.push(make(specifier, line, names, rule.namespace));
      // `from . import a, b` names submodules, not members — each one is its
      // own file, so each gets its own edge.
      if (profile.id === "python" && rule.namesGroup && /^\.+$/.test(specifier)) {
        for (const name of names) imports.push(make(`${specifier}${name}`, line));
      }
      // Python allows `import a, b`; publish each module as its own edge.
      if (profile.id === "python" && !rule.namesGroup) {
        const extra = /^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)+)/.exec(text);
        if (extra) {
          for (const part of extra[1]!.split(",")) {
            const name = part.trim();
            if (name && name !== raw) imports.push(make(name, line));
          }
        }
      }
      break;
    }
  }
  return imports;
}

function extractSymbols(
  profile: LanguageProfile,
  stripped: StrippedLine[],
  scanned: ScannedSource,
) {
  const functions: string[] = [];
  const classes: string[] = [];
  const symbols: RawSymbol[] = [];
  const byName = new Map<string, RawSymbol>();
  const rules = SYMBOL_RULES[profile.id];
  if (!rules) return { functions, classes, symbols };

  const kind = bodyKind(profile.id);
  // Classes first: a function declared inside one is a method, and the engine
  // turns `Class.method` into a method-of relation for free.
  const classRanges: { name: string; from: number; to: number }[] = [];
  for (let index = 0; index < stripped.length; index += 1) {
    for (const pattern of rules.classes) {
      const match = pattern.exec(stripped[index]!.text);
      if (match?.[1] && !classes.includes(match[1])) {
        const name = match[1];
        classes.push(name);
        const body = bodyLines(scanned.callSafe, index, kind);
        classRanges.push({ name, from: index, to: index + body.length });
        const symbol: RawSymbol = { name, kind: "class", line: index + 1, calls: [] };
        symbols.push(symbol);
        byName.set(name, symbol);
      }
      break;
    }
  }

  const add = (name: string, symbolKind: RawSymbol["kind"], line: number, calls: string[]) => {
    const existing = byName.get(name);
    if (existing) {
      existing.calls = [...new Set([...existing.calls, ...calls])];
      return;
    }
    const symbol: RawSymbol = { name, kind: symbolKind, line, calls };
    symbols.push(symbol);
    byName.set(name, symbol);
    if (symbolKind === "function") functions.push(name);
  };

  for (let index = 0; index < stripped.length; index += 1) {
    const text = stripped[index]!.text;
    for (const pattern of rules.functions) {
      const match = pattern.exec(text);
      if (!match?.[1]) break;
      const name = match[1];
      const body = bodyLines(scanned.callSafe, index, kind);
      // Bare callees plus qualified `Receiver.method` names, so a call to
      // `user.find()` can resolve to either `find` or `User.find` elsewhere.
      const calls = callsInBody(body);
      for (const line of body)
        for (const qualified of line.matchAll(/\b([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\(/g))
          calls.push(`${qualified[1]}.${qualified[2]}`);

      const enclosing = classRanges.find((range) => index > range.from && index < range.to);
      // Go's `func (r *T) Name` names the receiver T; Kotlin/Java methods live
      // in a class; Python methods are indented inside one.
      const receiver = /\((?:\w+\s+)?\*?(\w+)\)\s*\w+\s*\(/.exec(text)?.[1] ?? enclosing?.name;
      if (receiver && receiver !== name) add(`${receiver}.${name}`, "method", index + 1, calls);
      add(name, "function", index + 1, calls);
      break;
    }
  }
  return { functions, classes, symbols };
}

function extractEnvVars(
  profile: LanguageProfile,
  stripped: StrippedLine[],
  content: string,
): { name: string; line: number }[] {
  const found: { name: string; line: number }[] = [];
  const seen = new Set<string>();
  const rules = [...(ENV_RULES[profile.id] ?? []), ...GENERIC_ENV_RULES];
  for (const { text, line } of stripped) {
    for (const rule of rules) {
      for (const match of text.matchAll(rule.pattern)) {
        const name = match[1];
        if (!name || seen.has(name)) continue;
        if (!ENV_NAME.test(name) && !rule.pattern.source.includes("\\w")) continue;
        seen.add(name);
        found.push({ name, line });
      }
    }
  }
  // Some languages read env from files: .env.example style assignments stay
  // out, but Go's viper/flag and Python's dotenv calls are already covered by
  // the rules above. The content scan catches nothing extra — it keeps the
  // function honest about where names actually come from.
  void content;
  return found;
}

interface DataRule {
  pattern: RegExp;
  /** Which capture group is the table/model name. */
  group: number;
  /** Service spelling in the catalog; also becomes the resource owner. */
  receiver: string;
  kind: "table" | "model";
  /** Django/Rails/Slick style: the class name is the model, table is snake. */
  snake?: boolean;
}

/** Table and model declarations across the ecosystems' ORMs. A raw SQL
 *  pattern is applied to every language afterwards. */
const DATA_RULES: Partial<Record<LanguageId, DataRule[]>> = {
  python: [
    {
      pattern: /__tablename__\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "sqlalchemy",
      kind: "table",
    },
    { pattern: /op\.create_table\(["'](\w+)["']/, group: 1, receiver: "alembic", kind: "table" },
    {
      pattern: /class\s+(\w+)\s*\(\s*models\.Model\s*\)/,
      group: 1,
      receiver: "django",
      kind: "table",
      snake: true,
    },
  ],
  go: [
    { pattern: /\.Table\(["'](\w+)["']\)/, group: 1, receiver: "gorm", kind: "table" },
    { pattern: /return\s+["'](\w+)["']\s*\n?\s*\}/, group: 1, receiver: "gorm", kind: "table" },
  ],
  java: [
    {
      pattern: /@(?:[\w.]+\.)?Table\s*\(\s*name\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "jpa",
      kind: "table",
    },
  ],
  kotlin: [
    {
      pattern: /@Entity\s*\(\s*tableName\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "room",
      kind: "table",
    },
    {
      pattern: /@(?:[\w.]+\.)?Table\s*\(\s*name\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "jpa",
      kind: "table",
    },
  ],
  csharp: [
    { pattern: /\.ToTable\(["'](\w+)["']\)/, group: 1, receiver: "entityframework", kind: "table" },
  ],
  ruby: [
    { pattern: /create_table\s+:?["']?(\w+)/, group: 1, receiver: "activerecord", kind: "table" },
    {
      pattern: /self\.table_name\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "activerecord",
      kind: "table",
    },
  ],
  php: [
    {
      pattern: /protected\s+\$table\s*=\s*["'](\w+)["']/,
      group: 1,
      receiver: "eloquent",
      kind: "table",
    },
    { pattern: /Schema::create\(["'](\w+)["']/, group: 1, receiver: "eloquent", kind: "table" },
  ],
  scala: [
    { pattern: /TableQuery\[(\w+)\]/, group: 1, receiver: "slick", kind: "table", snake: true },
  ],
  rust: [
    { pattern: /table!\s*\{\s*(\w+)/, group: 1, receiver: "diesel", kind: "table" },
    { pattern: /table_name\s*=\s*(\w+)/, group: 1, receiver: "diesel", kind: "table" },
  ],
  elixir: [{ pattern: /schema\s+["'](\w+)["']\s+do/, group: 1, receiver: "ecto", kind: "table" }],
};

/** SQL written in any language: FROM / JOIN / INTO / UPDATE <table>. */
const RAW_SQL = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+["'`]?([a-z_]\w*)/g;

function snakeCase(name: string) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

function extractDataCalls(profile: LanguageProfile, stripped: StrippedLine[]): RawDataCall[] {
  const out: RawDataCall[] = [];
  const seen = new Set<string>();
  const add = (name: string, receiver: string, kind: "table" | "model", line: number) => {
    const key = `${kind}:${name.toLowerCase()}:${receiver}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ method: kind, name, receiver, line });
  };
  for (const { text, line } of stripped) {
    for (const rule of DATA_RULES[profile.id] ?? []) {
      const match = rule.pattern.exec(text);
      if (!match?.[rule.group]) continue;
      add(
        rule.snake ? snakeCase(match[rule.group]!) : match[rule.group]!,
        rule.receiver,
        rule.kind,
        line,
      );
    }
    for (const match of text.matchAll(RAW_SQL)) if (match[1]) add(match[1], "sql", "table", line);
  }
  return out;
}

function extractUrls(stripped: StrippedLine[]): { host: string; line: number }[] {
  const urls: { host: string; line: number }[] = [];
  const seen = new Set<string>();
  for (const { text, line } of stripped) {
    for (const match of text.matchAll(URL_PATTERN)) {
      const host = match[1];
      if (!host || seen.has(host)) continue;
      seen.add(host);
      urls.push({ host, line });
    }
  }
  return urls;
}

/**
 * C and C++ function definitions: either a line ending in ")" whose next line
 * opens the body, or a one-line definition ending in ") {". Reliable enough
 * for the symbol list, which the graph uses as evidence rather than as a call
 * graph.
 */
function cFunctionDefinitions(stripped: StrippedLine[]): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  for (let index = 0; index < stripped.length; index += 1) {
    const current = stripped[index]!.text.trimEnd();
    if (!current || current.endsWith(";")) continue;
    const next = (stripped[index + 1]?.text ?? "").trimStart();
    const bodyOnNextLine = current.endsWith(")") && next.startsWith("{");
    // One-line definition: `int add(int a, int b) { return a + b; }`.
    const bodyInline = /\)\s*\{[^}]*\}\s*$/.test(current) || /\{\s*$/.test(current);
    if (!bodyOnNextLine && !bodyInline) continue;
    const open = current.lastIndexOf("(");
    if (open === -1) continue;
    const head = current.slice(0, open);
    const name = /([\w~]+)\s*$/.exec(head)?.[1];
    if (!name || /^(if|for|while|switch|return|sizeof|else|do)$/.test(name)) continue;
    out.push({ name, line: stripped[index]!.line });
  }
  return out;
}

/** Extracts the same structural facts from any non-JS/TS source file. */
export function parseGeneric(path: string, content: string): ParsedSource {
  const profile = profileForPath(path);
  const lines = content.split("\n");
  const scanned = scanSource(content, profile.comment);
  const stripped = scanned.code.map((text, index) => ({ text, line: index + 1 }));
  // Declarations are searched in the call-safe view: a triple-quoted docstring
  // or any other string literal cannot smuggle in a `def` or `class`.
  const safeLines = scanned.callSafe.map((text, index) => ({ text, line: index + 1 }));

  const imports = extractImports(profile, stripped);
  const { functions, classes, symbols } = extractSymbols(profile, safeLines, scanned);
  if (profile.id === "c" || profile.id === "cpp" || profile.id === "objc") {
    for (const found of cFunctionDefinitions(safeLines)) {
      if (functions.includes(found.name)) continue;
      functions.push(found.name);
      const body = bodyLines(scanned.callSafe, found.line - 1, "brace");
      symbols.push({
        name: found.name,
        kind: "function",
        line: found.line,
        calls: callsInBody(body),
      });
    }
  }

  const exportKinds: Record<string, "value" | "type"> = {};
  for (const name of [...functions, ...classes]) exportKinds[name] = "value";
  // Interfaces and type aliases are type-only exports in the languages that
  // have them — the guard must not treat them as runtime dependents.
  for (const { text } of stripped) {
    const typeName = /\b(?:interface|type)\s+(\w+)\s*(?:\{|=)/.exec(text)?.[1];
    if (typeName) exportKinds[typeName] = "type";
  }

  return {
    imports,
    exports: [...functions, ...classes],
    exportKinds,
    functions,
    classes,
    envVars: extractEnvVars(profile, stripped, content),
    urls: extractUrls(stripped),
    dataCalls: extractDataCalls(profile, stripped),
    symbols,
    loc: lines.filter((line) => line.trim()).length,
  };
}

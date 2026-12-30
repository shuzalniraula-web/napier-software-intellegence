/**
 * The language registry. One entry per language: which extensions belong to
 * it, and — for everything that is not JavaScript or TypeScript — the line
 * patterns that find its imports, exports, functions and environment reads.
 *
 * JavaScript and TypeScript keep the real TypeScript AST (see parse-core.ts);
 * every other language is read with the patterns here. That keeps one shape
 * (ParsedSource) for the whole pipeline, so edges, blast radius, services and
 * memory work the same whatever the stack is.
 *
 * To add a language: extend the maps below and, if its import paths need
 * arithmetic beyond relative probing, add a branch in resolve.ts's
 * resolvePolyglot. Nothing else in the engine changes.
 */

export type LanguageId =
  // Parsed with the TypeScript AST.
  | "ts"
  | "tsx"
  | "js"
  | "jsx"
  // Everything else, read with the patterns in parse-generic.ts.
  | "python"
  | "go"
  | "rust"
  | "java"
  | "kotlin"
  | "c"
  | "cpp"
  | "objc"
  | "csharp"
  | "ruby"
  | "php"
  | "swift"
  | "dart"
  | "scala"
  | "elixir"
  | "haskell"
  | "lua"
  | "perl"
  | "shell"
  | "r"
  | "solidity"
  | "css"
  | "scss"
  | "less"
  | "html"
  | "vue"
  | "svelte"
  | "sql"
  | "other";

/** How each language writes a comment, so commented-out code is not read as
 *  real. Block comments are tracked per family. */
export type CommentStyle = "hash" | "slash" | "dash" | "lisp" | "html" | "none";

export interface LanguageProfile {
  id: LanguageId;
  /** Human name used across the UI, the graph and the MCP tools. */
  label: string;
  extensions: string[];
  /** Files of this language go through the TypeScript AST parser. */
  ast?: boolean;
  comment: CommentStyle;
}

const PROFILE_LIST: LanguageProfile[] = [
  {
    id: "ts",
    label: "TypeScript",
    extensions: [".ts", ".mts", ".cts"],
    ast: true,
    comment: "slash",
  },
  { id: "tsx", label: "TypeScript JSX", extensions: [".tsx"], ast: true, comment: "slash" },
  {
    id: "js",
    label: "JavaScript",
    extensions: [".js", ".mjs", ".cjs"],
    ast: true,
    comment: "slash",
  },
  { id: "jsx", label: "JavaScript JSX", extensions: [".jsx"], ast: true, comment: "slash" },
  { id: "python", label: "Python", extensions: [".py", ".pyi", ".pyx"], comment: "hash" },
  { id: "go", label: "Go", extensions: [".go"], comment: "slash" },
  { id: "rust", label: "Rust", extensions: [".rs"], comment: "slash" },
  { id: "java", label: "Java", extensions: [".java"], comment: "slash" },
  { id: "kotlin", label: "Kotlin", extensions: [".kt", ".kts"], comment: "slash" },
  { id: "c", label: "C", extensions: [".c", ".h"], comment: "slash" },
  { id: "cpp", label: "C++", extensions: [".cpp", ".cc", ".cxx", ".c++"], comment: "slash" },
  { id: "objc", label: "Objective-C", extensions: [".m", ".mm"], comment: "slash" },
  { id: "csharp", label: "C#", extensions: [".cs"], comment: "slash" },
  { id: "ruby", label: "Ruby", extensions: [".rb", ".rake"], comment: "hash" },
  { id: "php", label: "PHP", extensions: [".php"], comment: "slash" },
  { id: "swift", label: "Swift", extensions: [".swift"], comment: "slash" },
  { id: "dart", label: "Dart", extensions: [".dart"], comment: "slash" },
  { id: "scala", label: "Scala", extensions: [".scala", ".sc"], comment: "slash" },
  { id: "elixir", label: "Elixir", extensions: [".ex", ".exs"], comment: "hash" },
  { id: "haskell", label: "Haskell", extensions: [".hs", ".lhs"], comment: "dash" },
  { id: "lua", label: "Lua", extensions: [".lua"], comment: "dash" },
  { id: "perl", label: "Perl", extensions: [".pl", ".pm"], comment: "hash" },
  { id: "shell", label: "Shell", extensions: [".sh", ".bash", ".zsh"], comment: "hash" },
  { id: "r", label: "R", extensions: [".r"], comment: "hash" },
  { id: "solidity", label: "Solidity", extensions: [".sol"], comment: "slash" },
  { id: "css", label: "CSS", extensions: [".css"], comment: "slash" },
  { id: "scss", label: "Sass", extensions: [".scss", ".sass"], comment: "slash" },
  { id: "less", label: "Less", extensions: [".less"], comment: "slash" },
  { id: "html", label: "HTML", extensions: [".html", ".htm"], comment: "html" },
  { id: "vue", label: "Vue", extensions: [".vue"], comment: "html" },
  { id: "svelte", label: "Svelte", extensions: [".svelte"], comment: "html" },
  { id: "sql", label: "SQL", extensions: [".sql", ".psql"], comment: "dash" },
  { id: "other", label: "Source", extensions: [".graphql", ".gql"], comment: "hash" },
];

/** Longest extension first so ".ts" does not shadow ".tsx". */
const BY_EXTENSION = new Map<string, LanguageProfile>();
for (const profile of PROFILE_LIST) {
  for (const extension of profile.extensions) {
    if (!BY_EXTENSION.has(extension)) BY_EXTENSION.set(extension, profile);
  }
}

export function profileForPath(path: string): LanguageProfile {
  const lower = path.toLowerCase();
  let match: LanguageProfile | undefined;
  for (const [extension, profile] of BY_EXTENSION) {
    if (!lower.endsWith(extension)) continue;
    if (!match || extension.length > (match.extensions[0]?.length ?? 0)) match = profile;
  }
  return match ?? PROFILE_LIST[PROFILE_LIST.length - 1]!;
}

export function languageOfPath(path: string): LanguageId {
  return profileForPath(path).id;
}

export function languageLabel(id: LanguageId): string {
  const profile = PROFILE_LIST.find((candidate) => candidate.id === id);
  return profile ? profile.label : id;
}

export function isJsTsPath(path: string): boolean {
  return profileForPath(path).ast === true;
}

/** Every extension the engine treats as source, JS/TS first so path probing
 *  prefers them when several could match. */
export const ALL_SOURCE_EXTENSIONS: string[] = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ...[...BY_EXTENSION.keys()].filter(
    (extension) =>
      ![".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"].includes(extension),
  ),
];

/** Manifest files that tell the resolver how a language maps module paths. */
export const MODULE_MANIFESTS: RegExp[] = [
  /(^|\/)go\.mod$/,
  /(^|\/)composer\.json$/,
  /(^|\/)pubspec\.yaml$/,
  /(^|\/)Cargo\.toml$/,
  /(^|\/)package\.json$/, // JS/TS workspaces stay handled by the existing code
];

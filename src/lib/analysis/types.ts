/**
 * Shared shapes for the repository analysis engine. Produced on the server during
 * ingestion (engine.server.ts, history.server.ts) and consumed by the graph, the
 * inspector and the MCP endpoint. Keep this file free of server-only imports.
 */

import type { LanguageId } from "./languages";

export const ANALYSIS_VERSION = 1;

export type FileRole =
  | "route"
  | "api"
  | "component"
  | "hook"
  | "server"
  | "lib"
  | "test"
  | "config"
  | "script"
  | "types"
  | "generated"
  | "other";

export type ImportKind = "internal" | "external" | "builtin" | "asset" | "unresolved";

export interface ImportRef {
  specifier: string;
  line: number;
  kind: ImportKind;
  /** repository path for internal/asset imports, package name for external ones */
  target?: string;
  typeOnly: boolean;
  dynamic: boolean;
  /** named value bindings this import pulls, e.g. import { a, b as c } -> ["a", "b"] */
  names?: string[];
  /** true for namespace imports (import * as ns, export * from, require) */
  namespace?: boolean;
  /** local name of the default import, when present */
  defaultImport?: string | null;
}

export interface ResourceUse {
  /** e.g. "table:repository_ingestions", "rpc:get_user", "bucket:avatars" */
  id: string;
  line: number;
}

export type SymbolKind = "function" | "class" | "method";

export interface AnalyzedSymbol {
  id: string;
  name: string;
  kind: SymbolKind;
  line: number;
  calls: string[];
}

export interface SymbolRelation {
  from: string;
  to: string;
  /** extends/implements are type-hierarchy edges; http connects a client call
   *  to the route that serves it, possibly in another language entirely. */
  kind: "calls" | "method-of" | "extends" | "implements" | "http" | "graphql";
}

export interface DataFlowStep {
  source: string;
  transform: string;
  destination: string;
  path: string;
  line: number;
}

/** One HTTP client call detected in a file. Path is stored normalized
 *  (params collapsed to *, host/query stripped) so calls in one repository
 *  can be matched to route handlers in another. */
export interface HttpCall {
  method: string;
  path: string;
  line: number;
}

/** One HTTP route served by a file. Path is stored normalized (see HttpCall). */
export interface RouteDef {
  method: string;
  path: string;
  line: number;
  /** Handler name when the route syntax names one. */
  handler?: string;
}

export type GraphQLOperationKind = "query" | "mutation" | "subscription";

/** One GraphQL operation detected in a file (gql`` template, .graphql document,
 *  or a fetch body query string). `fields` are the operation's ROOT field names
 *  — the selection-set entries that map to Query/Mutation/Subscription
 *  resolvers. `selections` additionally carries dotted paths for nested
 *  selections literally in the document (e.g. "user.posts.title"), which the
 *  graph walks through the server schema's return types to reach nested
 *  field definitions. Fragment-internal nested selections are not expanded
 *  into `selections` (root fields from fragments still land in `fields`), so
 *  nothing here goes beyond what the document literally selects inline. */
export interface GraphQLOperation {
  operation: GraphQLOperationKind;
  /** Operation name when the document names one, e.g. `query GetUser`. */
  name?: string;
  fields: string[];
  /** Dotted selection paths including nested levels, when the document has them. */
  selections?: string[];
  /** Fragment names spread at the root level, for cross-file expansion. */
  spreads?: string[];
  line: number;
}

/** One server-side GraphQL field definition detected in a file: an SDL field
 *  on any type (root types set `operation`; custom root names arrive via a
 *  `schema { ... }` block), a key of a resolver map (`Query: { user: ... }`,
 *  `User: { posts: ... }`), or a decorator resolver (@Query()/@Mutation() in
 *  Nest/TypeGraphQL style, @query.field() in Ariadne style). `path` is the
 *  stable `TypeName.field` identity used for nested matching; `returnType`
 *  (SDL only) is the named type the field returns, wrappers stripped.
 *  `handler` is kept only when the resolver value is a plain identifier
 *  naming the implementing function. */
export interface GraphQLFieldDef {
  operation?: GraphQLOperationKind;
  /** GraphQL type carrying the field (Query, a custom root name, User, ...). */
  typeName: string;
  field: string;
  /** `${typeName}.${field}` — the nested-matching identity. */
  path?: string;
  /** Named return type from SDL, wrappers ([], !) stripped. */
  returnType?: string;
  handler?: string;
  line: number;
}

/** One queue/topic produce or consume detected in a file, by literal name. */
export interface QueueUse {
  topic: string;
  role: "produce" | "consume";
  line: number;
}

export interface AnalyzedFile {
  path: string;
  /** Any language in the registry — the analysis is not a TypeScript tool. */
  language: LanguageId;
  loc: number;
  /** workspace package directory ("" for the repository root package) */
  packageDir: string;
  role: FileRole;
  imports: ImportRef[];
  exports: string[];
  functions: string[];
  classes: string[];
  envVars: string[];
  /** external service ids used by this file */
  services: string[];
  resources: ResourceUse[];
  symbols: AnalyzedSymbol[];
  /** HTTP client calls detected in this file (absent on older snapshots). */
  httpCalls?: HttpCall[];
  /** HTTP routes served by this file (absent on older snapshots). */
  routes?: RouteDef[];
  /** Queue/topic produces and consumes detected in this file (absent on older snapshots). */
  queueUses?: QueueUse[];
  /** GraphQL operations this file sends (absent on older snapshots). */
  graphqlOperations?: GraphQLOperation[];
  /** GraphQL root fields this file defines/serves (absent on older snapshots). */
  graphqlFields?: GraphQLFieldDef[];
}

export interface ServiceEvidence {
  path: string;
  /** what proved the usage, e.g. `import "@supabase/supabase-js"` or `https://api.github.com` */
  reason: string;
  line?: number;
}

export interface ExternalService {
  id: string;
  name: string;
  category:
    | "database"
    | "auth"
    | "payments"
    | "ai"
    | "hosting"
    | "observability"
    | "email"
    | "api"
    | "infra"
    | "storage"
    | "analytics"
    | "queue";
  packages: string[];
  envVars: string[];
  files: string[];
  evidence: ServiceEvidence[];
}

export interface DataResource {
  id: string;
  kind: "table" | "rpc" | "bucket" | "model";
  name: string;
  /** service id that owns the resource (supabase, prisma, ...) */
  service: string;
  /** migration or schema file that defines it, if found */
  definedIn: string[];
  uses: { path: string; line: number }[];
}

export interface WorkspacePackage {
  name: string;
  dir: string;
}

export interface AnalysisStats {
  treeFiles: number;
  sourceFiles: number;
  analyzedFiles: number;
  internalEdges: number;
  externalPackages: number;
  unresolvedImports: number;
  skippedFiles: number;
  loc: number;
  durationMs: number;
}

export interface RepoAnalysis {
  version: number;
  generatedAt: string;
  /** How the sources were read: the TypeScript AST for JS/TS, patterns elsewhere. */
  method: "typescript-ast" | "polyglot-patterns";
  ref: string;
  packages: WorkspacePackage[];
  files: AnalyzedFile[];
  services: ExternalService[];
  resources: DataResource[];
  envVars: { name: string; files: string[] }[];
  cycles: string[][];
  stats: AnalysisStats;
  /** honest list of what the analysis could not see */
  limitations: string[];
  symbolRelations: SymbolRelation[];
  dataFlows: DataFlowStep[];
}

export interface HistoryCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
  files: string[];
  url?: string;
}

export interface HistoryPullRequest {
  number: number;
  title: string;
  author: string;
  state: string;
  mergedAt: string | null;
  url?: string;
  files: string[];
  /** issue numbers referenced as "fixes #12" / "closes #12" */
  closes: number[];
}

export interface RepoHistory {
  generatedAt: string;
  commits: HistoryCommit[];
  pullRequests: HistoryPullRequest[];
  limitations: string[];
}

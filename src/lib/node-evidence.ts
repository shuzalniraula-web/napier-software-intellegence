import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";

/**
 * Node-scoped evidence. A domain, subdomain or file must only see repository
 * facts that belong to its own paths — never the whole repository's history
 * presented as if it were local to the selected node.
 */

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** The analyzed paths this node stands for (empty for pathless legacy nodes). */
export function nodePaths(node: GraphNode): string[] {
  const raw = [
    ...(node.analysisRef?.paths ?? []),
    ...(node.detail?.path ? [node.detail.path] : []),
  ];
  return [...new Set(raw.map(normalize).filter(Boolean))].slice(0, 40);
}

function inScope(path: string, paths: string[]) {
  const value = normalize(path);
  return paths.some(
    (seed) => value === seed || value.startsWith(`${seed}/`) || seed.startsWith(`${value}/`),
  );
}

type RecordLike = Record<string, unknown>;

/** GitHub records expose files as strings or as `{ filename }` objects. */
function recordPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const record = entry as RecordLike;
        return typeof record["path"] === "string"
          ? record["path"]
          : typeof record["filename"] === "string"
            ? record["filename"]
            : "";
      }
      return "";
    })
    .filter(Boolean);
}

function hasScopedFile(record: RecordLike, paths: string[]) {
  return recordPaths(record["files"]).some((path) => inScope(path, paths));
}

/**
 * Returns a derived snapshot containing only the selected node's evidence.
 * Pathless nodes keep the full snapshot — there is no honest way to narrow it,
 * and the UI labels that case as repository-wide.
 */
export function scopeSnapshotToNode(
  snapshot: RepositorySnapshot,
  node: GraphNode,
): RepositorySnapshot {
  const paths = nodePaths(node);
  if (!paths.length) return snapshot;

  const analysis = snapshot.analysis;
  const files = (analysis?.files ?? []).filter((file) => inScope(file.path, paths));
  const services = (analysis?.services ?? []).filter((service) =>
    (service.files ?? []).some((file) => inScope(file, paths)),
  );
  const resources = (analysis?.resources ?? []).filter((resource) =>
    (resource.uses ?? []).some((use) => inScope(use.path, paths)),
  );
  const cycles = (analysis?.cycles ?? []).filter((cycle) =>
    cycle.some((path) => inScope(path, paths)),
  );
  const internalEdges = files.reduce(
    (total, file) =>
      total +
      (file.imports ?? []).filter((entry) => entry.target && inScope(entry.target, paths)).length,
    0,
  );
  const commits = (snapshot.commits ?? []).filter((commit) => hasScopedFile(commit, paths));
  const pullRequests = (snapshot.pull_requests ?? []).filter((pull) => hasScopedFile(pull, paths));
  const issues = (snapshot.issues ?? []).filter((issue) => {
    const body = `${String(issue["title"] ?? "")} ${String(issue["body"] ?? "")}`.toLowerCase();
    return paths.some((path) => {
      const base = path.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
      return base.length > 3 && body.includes(base.toLowerCase());
    });
  });

  return {
    ...snapshot,
    files: (snapshot.files ?? []).filter((file) => inScope(String(file.path ?? ""), paths)),
    commits,
    pull_requests: pullRequests,
    issues,
    dependency_graph: {
      ...snapshot.dependency_graph,
      // Keep real edges that touch the node in either direction — those are
      // the node's dependencies and dependents, not other areas' internal edges.
      edges: (snapshot.dependency_graph?.edges ?? []).filter(
        (edge) => edge.from && edge.to && (inScope(edge.from, paths) || inScope(edge.to, paths)),
      ),
    },
    ...(analysis
      ? {
          analysis: {
            ...analysis,
            files,
            services,
            resources,
            cycles,
            symbolRelations: (analysis.symbolRelations ?? []).filter(
              (relation) => inScope(relation.from, paths) && inScope(relation.to, paths),
            ),
            dataFlows: (analysis.dataFlows ?? []).filter((flow) => inScope(flow.path, paths)),
            envVars: (analysis.envVars ?? []).filter((env) =>
              (env.files ?? []).some((file) => inScope(file, paths)),
            ),
            stats: {
              ...analysis.stats,
              treeFiles: files.length,
              analyzedFiles: files.length,
              sourceFiles: files.length,
              internalEdges,
              loc: files.reduce((total, file) => total + (file.loc ?? 0), 0),
              externalPackages: new Set(
                files.flatMap((file) =>
                  file.imports
                    .filter((entry) => entry.kind === "external" && entry.target)
                    .map((entry) => entry.target as string),
                ),
              ).size,
              unresolvedImports: files.reduce(
                (total, file) => total + file.imports.filter((entry) => entry.kind === "unresolved").length,
                0,
              ),
              skippedFiles: 0,
              durationMs: 0,
            },
            limitations: [
              ...(analysis.limitations ?? []),
              `Scoped to ${paths.length} path(s) in the selected graph node.`,
            ],
          },
        }
      : {}),
    ...(snapshot.history
      ? {
          history: {
            ...snapshot.history,
            commits: (snapshot.history.commits ?? []).filter((commit) =>
              (commit.files ?? []).some((file) => inScope(file, paths)),
            ),
            pullRequests: (snapshot.history.pullRequests ?? []).filter((pull) =>
              (pull.files ?? []).some((file) => inScope(file, paths)),
            ),
            limitations: [
              ...(snapshot.history.limitations ?? []),
              `Scoped to ${paths.length} path(s) in the selected graph node.`,
            ],
          },
        }
      : {}),
  };
}

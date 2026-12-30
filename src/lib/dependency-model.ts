import type { GraphNode } from "./graph-data";
import { indexAnalysis, type AnalysisIndex } from "./analysis/impact";
import { normalizePath } from "./analysis/relationships";
import type { AnalyzedFile, DataResource, ExternalService, RepoAnalysis } from "./analysis/types";

/**
 * Dependency model for the (^) ribbon view — hidden chains only.
 *
 * A small error deep in one domain can surface in a distant domain through
 * transitive imports or a shared data table; that propagation is a nightmare
 * to track by hand, and it is exactly what this model surfaces. Obvious
 * things engineers already know (the infra/services they picked, direct
 * imports) are deliberately NOT listed here — they live in the i dossier
 * (Impact tab). Everything shown is derived from stored analysis data:
 * internal import edges, data-resource uses, HTTP caller->route-handler
 * matches, GraphQL operation->field matches, and shared surfaces across
 * repositories. Where the data has no directional cross-repo edge, the UI
 * says "Connected repositories", never a fake "Used by".
 */

export type DepItemKind = "service" | "resource" | "repo" | "file" | "node";

export interface DepItem {
  id: string;
  label: string;
  sub?: string;
  kind: DepItemKind;
  repoFull?: string;
}

export interface DepGroup {
  id: string;
  label: string;
  items: DepItem[];
}

export interface DependencyModel {
  centerLabel: string;
  centerSub: string;
  usedByTitle: string;
  usedBy: DepItem[];
  groups: DepGroup[];
  total: number;
  hasAnalysis: boolean;
  scopeNote: string;
}

export interface DependencyContextRow {
  repository_full_name: string;
  context: unknown;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Short repo label, flagging stale nykest-* duplicates of napier-* repos. */
function shortRepoLabel(full: string, allFulls: string[]): string {
  const short = full.split("/")[1] ?? full;
  const base = (s: string) =>
    s
      .toLowerCase()
      .replace(/^(nykest-|napier-|nykest-|nyks-)/i, "")
      .replace(/intellegence/g, "intelligence");
  const b = base(short);
  const dup = allFulls.some((o) => o !== full && base(o.split("/")[1] ?? o) === b);
  return dup && /^nykest-/i.test(short) ? `${short} (old)` : short;
}

function normalizeAnalysis(raw: unknown): RepoAnalysis | null {
  const a = record(raw);
  if (!Array.isArray(a["files"])) return null;
  const files = (a["files"] as unknown[])
    .map((item) => {
      const f = record(item);
      const normCalls = (v: unknown) =>
        (Array.isArray(v) ? v : [])
          .map((c) => {
            const r = record(c);
            return {
              method: text(r["method"]).toUpperCase() || "GET",
              path: text(r["path"]),
              line: typeof r["line"] === "number" ? r["line"] : 0,
            };
          })
          .filter((c) => c.path);
      const normRoutes = (v: unknown) =>
        (Array.isArray(v) ? v : [])
          .map((c) => {
            const r = record(c);
            const handler = text(r["handler"]);
            return {
              method: text(r["method"]).toUpperCase() || "GET",
              path: text(r["path"]),
              line: typeof r["line"] === "number" ? r["line"] : 0,
              ...(handler ? { handler } : {}),
            };
          })
          .filter((c) => c.path);
      const normGraphQLOperations = (v: unknown) =>
        (Array.isArray(v) ? v : [])
          .map((c) => {
            const r = record(c);
            const operation = text(r["operation"]).toLowerCase();
            if (operation !== "query" && operation !== "mutation" && operation !== "subscription")
              return null;
            const fields = (Array.isArray(r["fields"]) ? r["fields"] : [])
              .map((f) => text(f))
              .filter(Boolean);
            if (!fields.length) return null;
            const selections = (Array.isArray(r["selections"]) ? r["selections"] : [])
              .map((f) => text(f))
              .filter(Boolean);
            const name = text(r["name"]);
            return {
              operation: operation as "query" | "mutation" | "subscription",
              ...(name ? { name } : {}),
              fields,
              ...(selections.length ? { selections } : {}),
              line: typeof r["line"] === "number" ? r["line"] : 0,
            };
          })
          .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const normGraphQLFields = (v: unknown) =>
        (Array.isArray(v) ? v : [])
          .map((c) => {
            const r = record(c);
            const opText = text(r["operation"]).toLowerCase();
            const operation =
              opText === "query" || opText === "mutation" || opText === "subscription"
                ? opText
                : undefined;
            const field = text(r["field"]);
            if (!field) return null;
            const handler = text(r["handler"]);
            const typeName =
              text(r["typeName"]) ||
              (operation === "query"
                ? "Query"
                : operation === "mutation"
                  ? "Mutation"
                  : operation === "subscription"
                    ? "Subscription"
                    : "");
            if (!typeName) return null;
            const returnType = text(r["returnType"]);
            return {
              ...(operation ? { operation } : {}),
              typeName,
              field,
              path: text(r["path"]) || `${typeName}.${field}`,
              ...(returnType ? { returnType } : {}),
              ...(handler ? { handler } : {}),
              line: typeof r["line"] === "number" ? r["line"] : 0,
            };
          })
          .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const normQueue = (v: unknown) =>
        (Array.isArray(v) ? v : [])
          .map((c) => {
            const r = record(c);
            return {
              topic: text(r["topic"]).trim(),
              role: text(r["role"]) === "consume" ? ("consume" as const) : ("produce" as const),
              line: typeof r["line"] === "number" ? r["line"] : 0,
            };
          })
          .filter((c) => c.topic);
      return {
        ...f,
        path: text(f["path"]),
        imports: Array.isArray(f["imports"]) ? f["imports"] : [],
        services: Array.isArray(f["services"]) ? f["services"] : [],
        resources: Array.isArray(f["resources"]) ? f["resources"] : [],
        httpCalls: normCalls(f["httpCalls"]),
        routes: normRoutes(f["routes"]),
        queueUses: normQueue(f["queueUses"]),
        graphqlOperations: normGraphQLOperations(f["graphqlOperations"]),
        graphqlFields: normGraphQLFields(f["graphqlFields"]),
      } as unknown as AnalyzedFile;
    })
    .filter((f) => f.path);
  const services = (Array.isArray(a["services"]) ? a["services"] : []).map((item) => {
    const s = record(item);
    return {
      ...s,
      files: Array.isArray(s["files"]) ? s["files"] : [],
    } as unknown as ExternalService;
  });
  const resources = (Array.isArray(a["resources"]) ? a["resources"] : []).map((item) => {
    const r = record(item);
    return {
      ...r,
      uses: Array.isArray(r["uses"]) ? r["uses"] : [],
    } as unknown as DataResource;
  });
  return { ...a, files, services, resources } as unknown as RepoAnalysis;
}

/** Surfaces actually used by a repo's analyzed files (not just declared). */
function usedSurfaceIds(ix: AnalysisIndex): { services: Set<string>; resources: Set<string> } {
  const services = new Set<string>();
  const resources = new Set<string>();
  for (const file of ix.files.values()) {
    for (const id of file.services) services.add(id);
    for (const use of file.resources) resources.add(use.id);
  }
  return { services, resources };
}

const hopLabel = (hops: number) => `${hops} hop${hops === 1 ? "" : "s"}`;

function bfs(starts: string[], adjacency: Map<string, string[]>): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: Array<[string, number]> = [];
  for (const s of starts) {
    dist.set(s, 0);
    queue.push([s, 0]);
  }
  while (queue.length) {
    const [cur, d] = queue.shift()!;
    for (const next of adjacency.get(cur) ?? []) {
      if (!dist.has(next)) {
        dist.set(next, d + 1);
        queue.push([next, d + 1]);
      }
    }
  }
  for (const s of starts) dist.delete(s);
  return dist;
}

export function buildDependencyModel(
  node: GraphNode,
  opts: {
    contextRows?: DependencyContextRow[];
    snapshotAnalysis?: unknown;
    snapshotRepo?: string | null;
    allNodes?: Map<string, GraphNode>;
    parentOf?: Map<string, string>;
    allRepoFulls?: string[];
  } = {},
): DependencyModel {
  const analyses = new Map<string, RepoAnalysis>();
  for (const row of opts.contextRows ?? []) {
    const a = normalizeAnalysis(record(row.context)["analysis"]);
    if (a) analyses.set(row.repository_full_name, a);
  }
  const snap = opts.snapshotAnalysis ? normalizeAnalysis(opts.snapshotAnalysis) : null;
  if (snap && opts.snapshotRepo && !analyses.has(opts.snapshotRepo)) {
    analyses.set(opts.snapshotRepo, snap);
  }

  const indexes = new Map<string, AnalysisIndex>();
  const indexOf = (repo: string): AnalysisIndex | undefined => {
    let ix = indexes.get(repo);
    if (!ix) {
      const a = analyses.get(repo);
      if (!a) return undefined;
      ix = indexAnalysis(a);
      indexes.set(repo, ix);
    }
    return ix;
  };

  // HTTP route index across every available analysis: client calls in one
  // repository match route handlers in any (possibly another) repository on
  // METHOD + normalized path. Paths are already normalized at scan time;
  // re-normalizing here is idempotent and also covers older snapshots.
  const routesByKey = new Map<string, Array<{ repo: string; path: string }>>();
  for (const [repo, analysis] of analyses) {
    for (const file of analysis.files) {
      for (const route of file.routes ?? []) {
        const method = (route.method || "ANY").toUpperCase();
        const key = `${method}:${normalizePath(route.path)}`;
        const list = routesByKey.get(key) ?? [];
        if (!list.some((r) => r.repo === repo && r.path === file.path)) {
          list.push({ repo, path: file.path });
        }
        routesByKey.set(key, list);
      }
    }
  }
  const matchRoutes = (method: string, path: string): Array<{ repo: string; path: string }> => {
    const normalized = normalizePath(path);
    const exact = routesByKey.get(`${method.toUpperCase()}:${normalized}`) ?? [];
    const any = routesByKey.get(`ANY:${normalized}`) ?? [];
    return [...exact, ...any];
  };

  // GraphQL field index across every available analysis: a client
  // operation's root field matches the file defining/serving that
  // operation+field (SDL root type or resolver map) in any repository.
  // The key is operation+field, not the GraphQL type name, because clients
  // name the operation kind (query/mutation/subscription), never the
  // server's root type — custom roots (schema { query: RootQuery }) match
  // the same way. Two servers defining the same root field both match,
  // exactly like two repositories serving the same HTTP route.
  const graphqlFieldsByKey = new Map<string, Array<{ repo: string; path: string }>>();
  const graphqlDefsByPath = new Map<string, Array<{ repo: string; path: string }>>();
  const graphqlSchemaByRepo = new Map<string, Map<string, Map<string, string>>>();
  const graphqlRootsByRepo = new Map<string, Map<string, string>>();
  for (const [repo, analysis] of analyses) {
    for (const file of analysis.files) {
      for (const def of file.graphqlFields ?? []) {
        const at = { repo, path: file.path };
        if (def.operation) {
          const key = `${def.operation}:${def.field}`;
          const list = graphqlFieldsByKey.get(key) ?? [];
          if (!list.some((r) => r.repo === repo && r.path === file.path)) list.push(at);
          graphqlFieldsByKey.set(key, list);
          const roots = graphqlRootsByRepo.get(repo) ?? new Map<string, string>();
          if (!roots.has(def.operation)) roots.set(def.operation, def.typeName);
          graphqlRootsByRepo.set(repo, roots);
        }
        const pathKey = def.path ?? `${def.typeName}.${def.field}`;
        const byPath = graphqlDefsByPath.get(pathKey) ?? [];
        if (!byPath.some((r) => r.repo === repo && r.path === file.path)) byPath.push(at);
        graphqlDefsByPath.set(pathKey, byPath);
        if (def.returnType) {
          const schema = graphqlSchemaByRepo.get(repo) ?? new Map<string, Map<string, string>>();
          const typeFields = schema.get(def.typeName) ?? new Map<string, string>();
          typeFields.set(def.field, def.returnType);
          schema.set(def.typeName, typeFields);
          graphqlSchemaByRepo.set(repo, schema);
        }
      }
    }
  }
  /**
   * Match one client operation to the files serving it. Nested selection
   * paths are walked through each candidate server repo's schema (root type
   * → field return types), landing on the exact Type.field definitions;
   * when no schema walk succeeds (resolver-only servers, fragment-internal
   * selections), matching falls back to root operation+field. Every hit
   * carries its via label (`GraphQL query.user`, `GraphQL User.posts`).
   */
  const matchGraphQLOperation = (op: {
    operation: string;
    fields: string[];
    selections?: string[];
  }): Array<{ repo: string; path: string; via: string }> => {
    const hits = new Map<string, { repo: string; path: string; via: string }>();
    const add = (repo: string, path: string, via: string) => {
      const key = `${repo}\0${path}`;
      if (!hits.has(key)) hits.set(key, { repo, path, via });
    };
    if (op.selections?.length) {
      for (const [repo, roots] of graphqlRootsByRepo) {
        const rootType = roots.get(op.operation.toLowerCase());
        const schema = graphqlSchemaByRepo.get(repo);
        if (!rootType || !schema) continue;
        for (const selection of op.selections) {
          const segments = selection.split(".").filter(Boolean);
          if (!segments.length) continue;
          let type = rootType;
          let ok = true;
          const trail: Array<{ path: string; via: string }> = [];
          for (let s = 0; s < segments.length; s += 1) {
            const seg = segments[s]!;
            const typeFields = schema.get(type);
            if (!typeFields?.has(seg)) {
              ok = false;
              break;
            }
            for (const hit of graphqlDefsByPath.get(`${type}.${seg}`) ?? [])
              if (hit.repo === repo) trail.push({ path: hit.path, via: `GraphQL ${type}.${seg}` });
            type = typeFields.get(seg) ?? "";
            if (!type && s < segments.length - 1) {
              ok = false;
              break;
            }
          }
          if (ok) for (const t of trail) add(repo, t.path, t.via);
        }
      }
      // No early return: a successful schema walk in one repo must not hide
      // root-field servers in others (code-first servers often carry no SDL
      // return types to walk). Root hits union in below; dedupe keeps the
      // more specific nested via label for files both matched.
    }
    for (const fieldName of op.fields)
      for (const hit of graphqlFieldsByKey.get(`${op.operation.toLowerCase()}:${fieldName}`) ?? [])
        add(hit.repo, hit.path, `GraphQL ${op.operation.toLowerCase()}.${fieldName}`);
    return [...hits.values()];
  };

  const allRepoFulls =
    opts.allRepoFulls && opts.allRepoFulls.length ? opts.allRepoFulls : [...analyses.keys()];

  // Domain of a file: its top-level ancestor in the graph tree when the
  // caller supplies parents (single-repo detail graph), else the real
  // top-level source area from its path (src/<area>/...).
  const detailNodeByPath = new Map<string, GraphNode>();
  // The graph builder also lists each file under service/data views, so a
  // path can have several detail nodes — first-wins keeps the directory
  // domain view (walked first), and the clicked node itself wins for its path.
  if (node.detail?.path) detailNodeByPath.set(node.detail.path, node);
  if (opts.allNodes) {
    for (const n of opts.allNodes.values()) {
      if (n.detail?.path && !detailNodeByPath.has(n.detail.path)) {
        detailNodeByPath.set(n.detail.path, n);
      }
    }
  }
  const domainOfPath = (path: string): string => {
    const found = detailNodeByPath.get(path);
    if (found && opts.parentOf && opts.allNodes) {
      // Walk up to (but not past) the domain level: the ancestor whose own
      // parent is the root (org/repo root), e.g. API under billing-root.
      let cur: GraphNode = found;
      const seen = new Set<string>();
      while (!seen.has(cur.id)) {
        seen.add(cur.id);
        const parent = opts.parentOf.get(cur.id)
          ? opts.allNodes.get(opts.parentOf.get(cur.id)!)
          : undefined;
        if (!parent || !opts.parentOf.get(parent.id)) break;
        cur = parent;
      }
      if (cur.id !== found.id) return cur.label;
    }
    const parts = path.split("/").filter(Boolean);
    return parts[0] === "src" ? (parts[1] ?? "src") : (parts[0] ?? path);
  };

  const nodeRepo =
    node.repo ??
    (node.analysisRef?.type === "repository"
      ? ([...analyses.keys()].find((r) => r === node.analysisRef?.key) ?? node.analysisRef.key)
      : undefined);

  // ---- target files, grouped by owning repository ----
  const targetByRepo = new Map<string, Set<string>>();
  const addTarget = (repo: string | undefined, paths: Iterable<string>) => {
    if (!repo) return;
    const set = targetByRepo.get(repo) ?? new Set<string>();
    for (const p of paths) set.add(p);
    targetByRepo.set(repo, set);
  };

  const isExternalServiceNode =
    node.kind === "service" && !node.detail && !node.analysisRef && !node.repo;

  let wholeRepo: string | null = null;
  if (node.detail?.path && nodeRepo) {
    addTarget(nodeRepo, [node.detail.path]);
  } else if (isExternalServiceNode) {
    for (const repo of analyses.keys()) {
      const ix = indexOf(repo);
      if (!ix) continue;
      for (const svc of ix.services.values()) {
        if (svc.id === node.id || svc.name === node.label) {
          addTarget(repo, svc.files);
        }
      }
    }
  } else if (node.analysisRef?.paths?.length) {
    for (const p of node.analysisRef.paths) {
      const owner = [...analyses.keys()].find((r) => indexOf(r)?.files.has(p));
      addTarget(owner ?? nodeRepo, [p]);
    }
    if (node.analysisRef.type === "repository" && nodeRepo) wholeRepo = nodeRepo;
  } else if (nodeRepo && analyses.has(nodeRepo)) {
    wholeRepo = nodeRepo;
  }
  if (wholeRepo) {
    addTarget(wholeRepo, [...(indexOf(wholeRepo)?.files.keys() ?? [])]);
  }

  const groups: DepGroup[] = [];
  let usedByTitle = "Used by";
  const usedBy: DepItem[] = [];

  // Repo adjacency through shared surfaces (services + resources), used for
  // connected repos and for indirectly-coupled (hidden chain) detection.
  const repoAdjacency = (): Map<string, Set<string>> => {
    const surfaceToRepos = new Map<string, Set<string>>();
    for (const repo of analyses.keys()) {
      const ix = indexOf(repo);
      if (!ix) continue;
      const used = usedSurfaceIds(ix);
      for (const id of used.services) {
        const set = surfaceToRepos.get(`svc:${id}`) ?? new Set<string>();
        set.add(repo);
        surfaceToRepos.set(`svc:${id}`, set);
      }
      for (const id of used.resources) {
        const set = surfaceToRepos.get(`res:${id}`) ?? new Set<string>();
        set.add(repo);
        surfaceToRepos.set(`res:${id}`, set);
      }
    }
    const adj = new Map<string, Set<string>>();
    for (const repos of surfaceToRepos.values()) {
      for (const a of repos) {
        const set = adj.get(a) ?? new Set<string>();
        for (const b of repos) if (b !== a) set.add(b);
        adj.set(a, set);
      }
    }
    return adj;
  };

  if (wholeRepo) {
    // ---- whole repository: cross-repo propagation is the hidden chain ----
    usedByTitle = "Connected repositories";
    const mine = indexOf(wholeRepo);
    const myUsed = mine ? usedSurfaceIds(mine) : { services: new Set<string>(), resources: new Set<string>() };
    for (const repo of [...analyses.keys()].sort()) {
      if (repo === wholeRepo) continue;
      const ix = indexOf(repo);
      if (!ix) continue;
      const theirUsed = usedSurfaceIds(ix);
      const shared = [
        ...[...theirUsed.services]
          .filter((id) => myUsed.services.has(id))
          .map((id) => ix.services.get(id)?.name ?? id),
        ...[...theirUsed.resources]
          .filter((id) => myUsed.resources.has(id))
          .map((id) => ix.resources.get(id)?.name ?? id),
      ];
      if (shared.length) {
        usedBy.push({
          id: repo,
          label: shortRepoLabel(repo, allRepoFulls),
          sub: `shares ${shared.slice(0, 3).join(", ")}`,
          kind: "repo",
          repoFull: repo,
        });
      }
    }

    // Indirectly coupled: 2+ hops away in the shared-surface repo graph —
    // a change there reaches this repo through an intermediary. Hidden.
    const adjacency = new Map<string, string[]>(
      [...repoAdjacency().entries()].map(([k, v]) => [k, [...v]]),
    );
    const dist = new Map<string, number>([[wholeRepo, 0]]);
    const parent = new Map<string, string>();
    const queue = [wholeRepo];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of adjacency.get(cur) ?? []) {
        if (!dist.has(next)) {
          dist.set(next, dist.get(cur)! + 1);
          parent.set(next, cur);
          queue.push(next);
        }
      }
    }
    const indirect = [...dist.entries()]
      .filter(([, hops]) => hops >= 2)
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    if (indirect.length) {
      groups.push({
        id: "indirect",
        label: "Indirectly coupled",
        items: indirect.map(([repo, hops]) => ({
          id: repo,
          label: shortRepoLabel(repo, allRepoFulls),
          sub: `${hopLabel(hops)} via ${shortRepoLabel(parent.get(repo) ?? repo, allRepoFulls)}`,
          kind: "repo" as const,
          repoFull: repo,
        })),
      });
    }

    // Shared data coupling: tables this repo uses that other repos also use.
    const myResourceNames = new Map<string, string>();
    if (mine) {
      for (const p of targetByRepo.get(wholeRepo) ?? []) {
        const file = mine.files.get(p);
        for (const use of file?.resources ?? []) {
          const res = mine.resources.get(use.id);
          if (res) myResourceNames.set(res.id, res.name);
        }
      }
    }
    const coupling: DepItem[] = [];
    for (const [resId, name] of myResourceNames) {
      const others: string[] = [];
      for (const repo of analyses.keys()) {
        if (repo === wholeRepo) continue;
        const ix = indexOf(repo);
        if (!ix) continue;
        const used = [...ix.files.values()].some((f) =>
          f.resources.some((r) => r.id === resId),
        );
        if (used) others.push(shortRepoLabel(repo, allRepoFulls));
      }
      if (others.length) {
        coupling.push({
          id: resId,
          label: name,
          sub: `also in ${others.slice(0, 3).join(", ")}${others.length > 3 ? ` +${others.length - 3} more` : ""}`,
          kind: "resource",
        });
      }
    }
    coupling.sort((a, b) => a.label.localeCompare(b.label));
    if (coupling.length) {
      groups.push({ id: "data-coupling", label: "Shared data coupling", items: coupling });
    }
  } else if (targetByRepo.size === 1) {
    // ---- subset of one repository: import-chain propagation ----
    const [repo, pathSet] = [...targetByRepo.entries()][0]!;
    const ix = indexOf(repo);
    if (ix) {
      const targets = [...pathSet];
      const targetDomains = new Set(targets.map((p) => domainOfPath(p)));
      const depsAdj = new Map<string, string[]>(
        [...ix.dependencies.entries()].map(([k, edges]) => [k, edges.map((e) => e.path)]),
      );
      const dependentsAdj = new Map<string, string[]>(
        [...ix.dependents.entries()].map(([k, edges]) => [k, edges.map((e) => e.path)]),
      );
      // HTTP caller->handler edges and queue producer/consumer hubs (this
      // repo): a call to another domain's route handler is a real dependency
      // the import graph cannot see.
      const addAdj = (m: Map<string, string[]>, a: string, b: string) => {
        const s = m.get(a) ?? [];
        if (!s.includes(b)) s.push(b);
        m.set(a, s);
      };
      for (const f of ix.files.values()) {
        for (const call of f.httpCalls ?? []) {
          for (const hit of matchRoutes(call.method, call.path)) {
            if (hit.repo !== repo) continue;
            addAdj(depsAdj, f.path, hit.path);
            addAdj(dependentsAdj, hit.path, f.path);
          }
        }
        // GraphQL caller->server edges (this repo): a client operation
        // depends on the files defining/serving its root and nested fields.
        for (const op of f.graphqlOperations ?? []) {
          for (const hit of matchGraphQLOperation(op)) {
            if (hit.repo !== repo) continue;
            addAdj(depsAdj, f.path, hit.path);
            addAdj(dependentsAdj, hit.path, f.path);
          }
        }
        for (const q of f.queueUses ?? []) {
          const hub = `topic\0${q.topic}`;
          if (q.role === "produce") {
            addAdj(dependentsAdj, f.path, hub);
            addAdj(depsAdj, hub, f.path);
          } else {
            addAdj(depsAdj, f.path, hub);
            addAdj(dependentsAdj, hub, f.path);
          }
        }
      }
      const depDist = bfs(targets, depsAdj);
      const usedDist = bfs(targets, dependentsAdj);

      // Cross-repository propagation (team workspace): when other repos'
      // analyses are available, trace file-level chains across repos through
      // imports and shared-data hubs — the Sarojni-to-Tokyo paths. Gated to
      // multi-repo analyses so single-repo behavior is unchanged.
      let uniUsedBy: DepItem[] | null = null;
      let uniOtherRepos: DepItem[] = [];
      if (analyses.size > 1) {
        const fkey = (r: string, p: string) => `${r}\0${p}`;
        const hubName = new Map<string, string>();
        const httpViaU = new Map<string, string>();
        const graphqlViaU = new Map<string, string>();
        const depsAdjU = new Map<string, Set<string>>();
        const impAdjU = new Map<string, Set<string>>();
        const addEdge = (m: Map<string, Set<string>>, a: string, b: string) => {
          const s = m.get(a) ?? new Set<string>();
          s.add(b);
          m.set(a, s);
        };
        for (const r of analyses.keys()) {
          const rix = indexOf(r);
          if (!rix) continue;
          for (const f of rix.files.values()) {
            const fk = fkey(r, f.path);
            for (const e of rix.dependencies.get(f.path) ?? []) {
              addEdge(depsAdjU, fk, fkey(r, e.path));
              addEdge(impAdjU, fkey(r, e.path), fk);
            }
            for (const u of f.resources) {
              const res = rix.resources.get(u.id);
              if (!res) continue;
              const hk = `res\0${res.service}:${res.kind}:${res.name}`;
              hubName.set(hk, res.name);
              addEdge(depsAdjU, fk, hk);
              addEdge(depsAdjU, hk, fk);
              addEdge(impAdjU, fk, hk);
              addEdge(impAdjU, hk, fk);
            }
            // HTTP caller->handler edges, cross-repository included: the
            // match is on normalized METHOD+path across all analyses.
            for (const call of f.httpCalls ?? []) {
              for (const hit of matchRoutes(call.method, call.path)) {
                const tk = fkey(hit.repo, hit.path);
                addEdge(depsAdjU, fk, tk);
                addEdge(impAdjU, tk, fk);
                httpViaU.set(
                  `${fk}->${tk}`,
                  `${call.method.toUpperCase()} ${normalizePath(call.path)}`,
                );
              }
            }
            // GraphQL caller->server edges, cross-repository included:
            // nested selections walk the serving repo's schema, root fields
            // match operation+field across all analyses.
            for (const op of f.graphqlOperations ?? []) {
              for (const hit of matchGraphQLOperation(op)) {
                const tk = fkey(hit.repo, hit.path);
                addEdge(depsAdjU, fk, tk);
                addEdge(impAdjU, tk, fk);
                graphqlViaU.set(`${fk}->${tk}`, hit.via);
              }
            }
            // Queue/topic hubs, directed: producers feed the hub on the
            // impact side, consumers depend through it on the deps side.
            for (const q of f.queueUses ?? []) {
              const hk = `topic\0${q.topic}`;
              hubName.set(hk, q.topic);
              if (q.role === "produce") {
                addEdge(impAdjU, fk, hk);
                addEdge(depsAdjU, hk, fk);
              } else {
                addEdge(depsAdjU, fk, hk);
                addEdge(impAdjU, hk, fk);
              }
            }
          }
        }
        const bfsParent = (starts: string[], adj: Map<string, Set<string>>) => {
          const dist = new Map<string, number>();
          const via = new Map<string, string>();
          const q: string[] = [];
          for (const s of starts) {
            dist.set(s, 0);
            q.push(s);
          }
          while (q.length) {
            const cur = q.shift()!;
            const d = dist.get(cur)!;
            for (const nxt of adj.get(cur) ?? []) {
              if (dist.has(nxt)) continue;
              dist.set(nxt, d + 1);
              const lbl =
                hubName.get(cur) ??
                httpViaU.get(`${cur}->${nxt}`) ??
                httpViaU.get(`${nxt}->${cur}`) ??
                graphqlViaU.get(`${cur}->${nxt}`) ??
                graphqlViaU.get(`${nxt}->${cur}`);
              if (lbl) via.set(nxt, lbl);
              q.push(nxt);
            }
          }
          for (const s of starts) dist.delete(s);
          return { dist, via };
        };
        const parseKey = (k: string) => {
          const i = k.indexOf("\0");
          return { repo: k.slice(0, i), path: k.slice(i + 1) };
        };
        const startKeys = targets.map((p) => fkey(repo, p));
        const depU = bfsParent(startKeys, depsAdjU);
        const impU = bfsParent(startKeys, impAdjU);
        uniOtherRepos = [...depU.dist.entries()]
          .filter(([k]) => !hubName.has(k) && parseKey(k).repo !== repo)
          .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
          .map(([k, hops]) => {
            const { repo: r2, path: p2 } = parseKey(k);
            const v = depU.via.get(k);
            return {
              id: k,
              label: p2,
              sub: `${shortRepoLabel(r2, allRepoFulls)} · ${hopLabel(hops)}${v ? ` · via ${v}` : ""}`,
              kind: "file" as const,
            };
          });
        uniUsedBy = [...impU.dist.entries()]
          .filter(([k]) => !hubName.has(k))
          .map(([k, hops]) => {
            const { repo: r2, path: p2 } = parseKey(k);
            const v = impU.via.get(k);
            const other = r2 !== repo;
            return {
              id: k,
              label: p2,
              sub: other
                ? `${shortRepoLabel(r2, allRepoFulls)} · ${hopLabel(hops)}${v ? ` · via ${v}` : ""}`
                : `${domainOfPath(p2)} · ${hopLabel(hops)}`,
              kind: "file" as const,
              hops,
              other,
            };
          })
          .sort(
            (a, b) =>
              Number(b.other) - Number(a.other) || a.hops - b.hops || a.label.localeCompare(b.label),
          )
          .map(({ id, label, sub, kind }) => ({ id, label, sub, kind }));
      }

      // Used by: every transitive importer, other-domain impact first.
      const usedItems = [...usedDist.entries()]
        .filter(([p]) => !p.startsWith("topic\0"))
        .map(([p, hops]) => ({
        id: p,
        label: p,
        sub: `${domainOfPath(p)} · ${hopLabel(hops)}${targetDomains.has(domainOfPath(p)) ? "" : " · other domain"}`,
        kind: "file" as const,
        hops,
        other: !targetDomains.has(domainOfPath(p)),
      }));
      usedItems.sort(
        (a, b) =>
          Number(b.other) - Number(a.other) || a.hops - b.hops || a.label.localeCompare(b.label),
      );
      if (uniUsedBy?.length) {
        usedBy.push(...uniUsedBy);
      } else {
        for (const { id, label, sub, kind } of usedItems) usedBy.push({ id, label, sub, kind });
      }

      // Depends on: hidden chains only (direct same-domain imports excluded).
      const otherDomain = [...depDist.entries()]
        .filter(([p]) => !p.startsWith("topic\0") && !targetDomains.has(domainOfPath(p)))
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
      if (otherDomain.length) {
        groups.push({
          id: "cross-domain",
          label: "Other domains",
          items: otherDomain.map(([p, hops]) => ({
            id: p,
            label: p,
            sub: `${domainOfPath(p)} · ${hopLabel(hops)}`,
            kind: "file" as const,
          })),
        });
      }
      const deepHere = [...depDist.entries()]
        .filter(
          ([p, hops]) =>
            !p.startsWith("topic\0") && hops >= 2 && targetDomains.has(domainOfPath(p)),
        )
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
      if (deepHere.length) {
        groups.push({
          id: "deep-chain",
          label: "Deep chain here",
          items: deepHere.map(([p, hops]) => ({
            id: p,
            label: p,
            sub: hopLabel(hops),
            kind: "file" as const,
          })),
        });
      }

      // Shared data coupling: tables these files use in other domains.
      const couplingByResource = new Map<string, { name: string; domains: Set<string> }>();
      for (const p of targets) {
        const file = ix.files.get(p);
        for (const use of file?.resources ?? []) {
          const res = ix.resources.get(use.id);
          if (!res) continue;
          const outside = new Set(
            res.uses
              .map((u) => u.path)
              .filter((up) => !targetDomains.has(domainOfPath(up)))
              .map((up) => domainOfPath(up)),
          );
          if (outside.size) {
            const entry = couplingByResource.get(res.id) ?? { name: res.name, domains: new Set<string>() };
            for (const d of outside) entry.domains.add(d);
            couplingByResource.set(res.id, entry);
          }
        }
      }
      if (couplingByResource.size) {
        groups.push({
          id: "data-coupling",
          label: "Shared data coupling",
          items: [...couplingByResource.entries()]
            .sort((a, b) => a[1].name.localeCompare(b[1].name))
            .map(([id, { name, domains }]) => ({
              id,
              label: name,
              sub: `also in ${[...domains].sort().slice(0, 3).join(", ")}`,
              kind: "resource" as const,
            })),
        });
      }
      if (uniOtherRepos.length) {
        groups.unshift({ id: "other-repos", label: "Other repositories", items: uniOtherRepos });
      }
    }
  } else if (targetByRepo.size > 1) {
    // ---- multi-repository subset (company-graph areas, service nodes) ----
    usedByTitle = isExternalServiceNode ? "Used by" : "Repositories";
    for (const [repo, paths] of [...targetByRepo.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      usedBy.push({
        id: repo,
        label: shortRepoLabel(repo, allRepoFulls),
        sub: isExternalServiceNode ? `uses ${node.label}` : `${paths.size} file${paths.size === 1 ? "" : "s"} here`,
        kind: "repo",
        repoFull: repo,
      });
    }
    // Shared data coupling beyond this subset.
    const targetResourceIds = new Map<string, string>();
    for (const [repo, paths] of targetByRepo) {
      const ix = indexOf(repo);
      if (!ix) continue;
      for (const p of paths) {
        const file = ix.files.get(p);
        for (const use of file?.resources ?? []) {
          const res = ix.resources.get(use.id);
          if (res) targetResourceIds.set(res.id, res.name);
        }
      }
    }
    const coupling: DepItem[] = [];
    for (const [resId, name] of targetResourceIds) {
      const others: string[] = [];
      for (const repo of analyses.keys()) {
        if (targetByRepo.has(repo)) continue;
        const ix = indexOf(repo);
        if (ix && [...ix.files.values()].some((f) => f.resources.some((r) => r.id === resId))) {
          others.push(shortRepoLabel(repo, allRepoFulls));
        }
      }
      if (others.length) {
        coupling.push({
          id: resId,
          label: name,
          sub: `also in ${others.slice(0, 3).join(", ")}${others.length > 3 ? ` +${others.length - 3} more` : ""}`,
          kind: "resource",
        });
      }
    }
    coupling.sort((a, b) => a.label.localeCompare(b.label));
    if (coupling.length) {
      groups.push({ id: "data-coupling", label: "Shared data coupling", items: coupling });
    }
  }

  // ---- fallback: stored graph edges, only when analysis gave nothing ----
  const resolve = (id: string): DepItem => {
    const found = opts.allNodes?.get(id);
    return found
      ? {
          id,
          label: found.label,
          kind: "node",
          ...(found.repo ? { repoFull: found.repo } : {}),
        }
      : { id, label: id, kind: "node" };
  };
  if (!usedBy.length && node.dependents?.length) {
    usedByTitle = "Used by";
    const seen = new Set<string>();
    for (const id of node.dependents) {
      if (!seen.has(id)) {
        seen.add(id);
        usedBy.push(resolve(id));
      }
    }
  }
  if (!groups.length && node.dependencies?.length) {
    const seen = new Set<string>();
    const items: DepItem[] = [];
    for (const id of node.dependencies) {
      if (!seen.has(id)) {
        seen.add(id);
        items.push(resolve(id));
      }
    }
    if (items.length) groups.push({ id: "deps", label: "Dependencies", items });
  }

  return {
    centerLabel: node.label,
    centerSub: node.detail?.path ?? nodeRepo ?? node.kind,
    usedByTitle,
    usedBy,
    groups,
    total: groups.reduce((sum, g) => sum + g.items.length, 0),
    hasAnalysis: analyses.size > 0,
    scopeNote: "Only indirect links shown here — direct uses are listed in the issue details.",
  };
}

export interface IssueAnchorInput {
  title: string;
  number: string;
  state: string;
  repoFull: string;
  /** Files the issue actually touched (server-linked, exact). */
  touched: string[];
  /** Files from linked PRs/commits (exact). */
  extra: string[];
  body: string;
}

/**
 * Dependency model for an issue: centered on the issue, anchored only on
 * exact real links — touched files, then linked PR/commit files, then exact
 * analyzed paths named in the text — else repository-level chains. The
 * anchor reason is stated in the scope note; nothing is keyword-guessed.
 */
export function buildIssueDependencyModel(
  anchor: IssueAnchorInput,
  rows: DependencyContextRow[] | undefined,
): DependencyModel {
  const allRows = rows ?? [];
  const repoRow = allRows.find((r) => r.repository_full_name === anchor.repoFull);
  const analysis = normalizeAnalysis(record(repoRow?.context)["analysis"]);
  const analysisFiles = new Set((analysis?.files ?? []).map((f) => f.path));
  const exact = (paths: string[]) =>
    [...new Set(paths.map((p) => p.replace(/^\.\//, "")).filter((p) => analysisFiles.has(p)))];
  let anchors = exact(anchor.touched);
  let reason = "files this issue touched";
  if (!anchors.length) {
    anchors = exact(anchor.extra);
    reason = "files changed by linked pull requests and commits";
  }
  if (!anchors.length) {
    const hay = `${anchor.title}\n${anchor.body}`;
    anchors = [...analysisFiles].filter((p) => hay.includes(p));
    reason = "files named in the issue text";
  }
  const base = {
    id: `issue:${anchor.repoFull}#${anchor.number}`,
    summary: "",
    owners: [] as string[],
    dependencies: [] as string[],
    dependents: [] as string[],
    blast: { services: 0, modules: 0, files: anchors.length, teams: 0, level: "Low" as const },
    expandable: true,
  };
  const node = (
    anchors.length
      ? {
          ...base,
          label: anchor.title,
          kind: "module" as const,
          repo: anchor.repoFull,
          analysisRef: { type: "group" as const, key: anchor.repoFull, paths: anchors },
        }
      : {
          ...base,
          label: anchor.title,
          kind: "service" as const,
          repo: anchor.repoFull,
          analysisRef: { type: "repository" as const, key: anchor.repoFull, paths: [] as string[] },
        }
  ) as unknown as GraphNode;
  const model = buildDependencyModel(node, { contextRows: allRows });
  model.centerLabel = anchor.title;
  model.centerSub = `${anchor.repoFull} · #${anchor.number} · ${anchor.state}`;
  model.scopeNote = `${
    anchors.length
      ? `Starts from ${anchors.length} linked file(s) — ${reason}. `
      : "No file link found in this issue — showing whole-repo links. "
  }${model.scopeNote}`;
  return model;
}

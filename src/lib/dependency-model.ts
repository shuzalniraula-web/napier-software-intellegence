import type { GraphNode } from "./graph-data";
import { indexAnalysis, type AnalysisIndex } from "./analysis/impact";
import type { AnalyzedFile, ExternalService, RepoAnalysis } from "./analysis/types";

/**
 * Dependency model for the (^) ribbon view.
 *
 * Everything here is derived from stored analysis data only:
 * - direct file imports (internal edges of the TS analysis index),
 * - external services each analyzed file is detected using,
 * - data resources each analyzed file is detected using,
 * - repositories that share those services/resources (cross-repo links).
 * Nothing is invented: where the data has no directional edge (repo to
 * repo), the UI labels it "Connected repositories", never "Used by".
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
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const SERVICE_GROUP_LABELS: Record<string, string> = {
  ai: "AI providers",
  database: "Databases",
  infra: "Infrastructure",
  hosting: "Infrastructure",
  queue: "Messaging",
  email: "Messaging",
  payments: "Payments",
  auth: "Auth",
  storage: "Storage",
  observability: "Observability",
  analytics: "Analytics",
  api: "APIs",
};

const RESOURCE_GROUP_LABELS: Record<string, string> = {
  table: "Data tables",
  rpc: "RPC calls",
  bucket: "Storage buckets",
  model: "Data models",
};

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
      return {
        ...f,
        path: text(f["path"]),
        imports: Array.isArray(f["imports"]) ? f["imports"] : [],
        services: Array.isArray(f["services"]) ? f["services"] : [],
        resources: Array.isArray(f["resources"]) ? f["resources"] : [],
      } as unknown as AnalyzedFile;
    })
    .filter((f) => f.path);
  return {
    ...a,
    files,
    services: Array.isArray(a["services"]) ? a["services"] : [],
    resources: Array.isArray(a["resources"]) ? a["resources"] : [],
  } as unknown as RepoAnalysis;
}

export function buildDependencyModel(
  node: GraphNode,
  opts: {
    contextRows?: DependencyContextRow[];
    snapshotAnalysis?: unknown;
    snapshotRepo?: string | null;
    allNodes?: Map<string, GraphNode>;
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

  const allRepoFulls =
    opts.allRepoFulls && opts.allRepoFulls.length ? opts.allRepoFulls : [...analyses.keys()];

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

  // ---- depends-on: services, resources, internal files ----
  const serviceById = new Map<string, ExternalService>();
  const resourceById = new Map<string, { id: string; name: string; kind: string }>();
  const internalFiles = new Set<string>();

  for (const [repo, paths] of targetByRepo) {
    const ix = indexOf(repo);
    if (!ix) continue;
    for (const p of paths) {
      const file = ix.files.get(p);
      if (!file) continue;
      for (const sid of file.services) {
        const svc = ix.services.get(sid);
        if (svc && !serviceById.has(svc.id)) serviceById.set(svc.id, svc);
      }
      for (const use of file.resources) {
        const res = ix.resources.get(use.id);
        if (res && !resourceById.has(res.id)) {
          resourceById.set(res.id, { id: res.id, name: res.name, kind: res.kind });
        }
      }
      if (!wholeRepo && targetByRepo.size === 1) {
        for (const edge of ix.dependencies.get(p) ?? []) internalFiles.add(edge.path);
      }
    }
  }

  const groups: DepGroup[] = [];
  const byLabel = (label: string, kind: DepItemKind) => {
    let g = groups.find((x) => x.label === label);
    if (!g) {
      g = { id: `${kind}:${label}`, label, items: [] };
      groups.push(g);
    }
    return g;
  };
  for (const res of resourceById.values()) {
    const label = RESOURCE_GROUP_LABELS[res.kind] ?? "Data resources";
    byLabel(label, "resource").items.push({ id: res.id, label: res.name, kind: "resource" });
  }
  for (const svc of serviceById.values()) {
    const label = SERVICE_GROUP_LABELS[svc.category] ?? "Services";
    byLabel(label, "service").items.push({ id: svc.id, label: svc.name, kind: "service" });
  }
  // Deterministic order: resources first (as in the reference), then the
  // largest service groups, internal files last.
  const resourceGroups = groups.filter((g) => g.id.startsWith("resource:"));
  const serviceGroups = groups
    .filter((g) => g.id.startsWith("service:"))
    .sort((a, b) => b.items.length - a.items.length);
  const ordered: DepGroup[] = [...resourceGroups, ...serviceGroups];
  for (const g of ordered) {
    g.items.sort((a, b) => a.label.localeCompare(b.label));
  }
  if (internalFiles.size) {
    ordered.push({
      id: "file:internal",
      label: "Internal files",
      items: [...internalFiles]
        .sort()
        .map((p) => ({ id: p, label: p, kind: "file" as const })),
    });
  }

  // Cap the number of groups (smallest merge into "Other dependencies";
  // their items are still listed when the group is opened).
  let finalGroups = ordered;
  if (ordered.length > 8) {
    const sorted = [...ordered].sort((a, b) => b.items.length - a.items.length);
    const keep = sorted.slice(0, 7);
    const rest = sorted.slice(7);
    finalGroups = [
      ...ordered.filter((g) => keep.includes(g)),
      {
        id: "other",
        label: "Other dependencies",
        items: rest.flatMap((g) => g.items),
      },
    ];
  }

  // ---- used-by (left side) ----
  let usedByTitle = "Used by";
  const usedBy: DepItem[] = [];

  if (isExternalServiceNode && targetByRepo.size) {
    for (const repo of [...targetByRepo.keys()].sort()) {
      usedBy.push({
        id: repo,
        label: shortRepoLabel(repo, allRepoFulls),
        sub: `uses ${node.label}`,
        kind: "repo",
        repoFull: repo,
      });
    }
  } else if (wholeRepo) {
    // No directional repo->repo data exists, so this side is honestly
    // "shares surfaces with", proven by the shared names in each subline.
    usedByTitle = "Connected repositories";
    const mine = indexOf(wholeRepo);
    const myServices = new Set(mine?.services.keys() ?? []);
    const myResources = new Set(mine?.resources.keys() ?? []);
    for (const repo of [...analyses.keys()].sort()) {
      if (repo === wholeRepo) continue;
      const ix = indexOf(repo);
      if (!ix) continue;
      const shared = [
        ...[...ix.services.keys()]
          .filter((id) => myServices.has(id))
          .map((id) => ix.services.get(id)?.name ?? id),
        ...[...ix.resources.keys()]
          .filter((id) => myResources.has(id))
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
  } else if (targetByRepo.size > 1) {
    usedByTitle = "Repositories";
    for (const [repo, paths] of [...targetByRepo.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      usedBy.push({
        id: repo,
        label: shortRepoLabel(repo, allRepoFulls),
        sub: `${paths.size} file${paths.size === 1 ? "" : "s"} here`,
        kind: "repo",
        repoFull: repo,
      });
    }
  } else if (targetByRepo.size === 1) {
    const [repo, paths] = [...targetByRepo.entries()][0]!;
    const ix = indexOf(repo);
    if (ix) {
      const counts = new Map<string, number>();
      for (const p of paths) {
        for (const edge of ix.dependents.get(p) ?? []) {
          counts.set(edge.path, (counts.get(edge.path) ?? 0) + 1);
        }
      }
      for (const [path, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
        usedBy.push({
          id: path,
          label: path,
          sub: `${n} import${n === 1 ? "" : "s"}`,
          kind: "file",
        });
      }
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
  if (!finalGroups.length && node.dependencies?.length) {
    const seen = new Set<string>();
    const items: DepItem[] = [];
    for (const id of node.dependencies) {
      if (!seen.has(id)) {
        seen.add(id);
        items.push(resolve(id));
      }
    }
    if (items.length) finalGroups = [{ id: "deps", label: "Dependencies", items }];
  }

  return {
    centerLabel: node.label,
    centerSub: node.detail?.path ?? nodeRepo ?? node.kind,
    usedByTitle,
    usedBy,
    groups: finalGroups,
    total: finalGroups.reduce((sum, g) => sum + g.items.length, 0),
    hasAnalysis: analyses.size > 0,
  };
}

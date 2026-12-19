/**
 * Server-side data assembly for the five Team Workspace pillar endpoints.
 * Every value comes from stored compiler analyses (workspace context),
 * live telemetry tables, or the consequence ledgers — never fixtures.
 * Coverage is always reported honestly: unanalyzed repos count as missing
 * evidence, not as zeros.
 */

import { loadWorkspaceContext } from "@/lib/team-workspaces.server";
import type { PillarProvenance } from "@/lib/pillar-envelope";

type RepoRow = {
  repository_full_name: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  context: unknown;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export type RepoFact = {
  repository: string;
  owner: string;
  analyzed: boolean;
  snapshotAt: string | null;
  files: Array<{ path: string; services: string[]; resources: string[] }>;
  fileCount: number;
  internalEdges: number;
  exports: number;
  services: Array<{ id: string; name: string; files: string[] }>;
  resources: Array<{ id: string; kind: string; name: string; uses: string[] }>;
  envVars: string[];
  commits: Array<{ sha: string; message: string; author: string; date: string; files: string[] }>;
  pullRequests: Array<{ number: number; title: string }>;
};

export async function loadRepoFacts(workspaceId: string): Promise<RepoFact[]> {
  const rows = (await loadWorkspaceContext(workspaceId)) as RepoRow[];
  return rows.map((row) => {
    const ctx = record(row.context);
    const analysis = record(ctx["analysis"]);
    const files = list(analysis["files"]).map((item) => record(item));
    const history = record(ctx["history"]);
    const parsedFiles = files.map((file) => ({
      path: text(file["path"]),
      services: list(file["services"]).map((s) => text(s)).filter(Boolean),
      resources: list(file["resources"]).map((r) => text(record(r)["id"])).filter(Boolean),
    }));
    return {
      repository: row.repository_full_name,
      owner: row.contributor_github_login,
      analyzed: files.length > 0,
      snapshotAt: row.snapshot_created_at || null,
      files: parsedFiles.filter((f) => f.path),
      fileCount: files.length || num(record(analysis["stats"])["sourceFiles"]),
      internalEdges: files.reduce(
        (sum, file) =>
          sum +
          list(file["imports"]).filter((imp) => text(record(imp)["kind"]) === "internal").length,
        0,
      ),
      exports: files.reduce(
        (sum, file) => sum + (Array.isArray(file["exports"]) ? file["exports"].length : 0),
        0,
      ),
      services: list(analysis["services"]).map((item) => {
        const s = record(item);
        return {
          id: text(s["id"]) || text(s["name"]),
          name: text(s["name"]) || text(s["id"]),
          files: list(s["files"]).map((f) => text(f)).filter(Boolean),
        };
      }).filter((s) => s.id),
      resources: list(analysis["resources"]).map((item) => {
        const r = record(item);
        return {
          id: text(r["id"]),
          kind: text(r["kind"]) || text(r["type"]),
          name: text(r["name"]) || text(r["id"]),
          uses: list(r["uses"])
            .map((use) => text(record(use)["path"]))
            .filter(Boolean),
        };
      }).filter((r) => r.id),
      envVars: list(analysis["envVars"])
        .map((item) => text(record(item)["name"]))
        .filter(Boolean),
      commits: list(history["commits"]).map((item) => {
        const c = record(item);
        return {
          sha: text(c["sha"]),
          message: text(c["message"]),
          author: text(c["author"]),
          date: text(c["date"]),
          files: list(c["files"]).map((f) => text(f)).filter(Boolean),
        };
      }),
      pullRequests: list(history["pullRequests"]).map((item) => {
        const p = record(item);
        return { number: num(p["number"]), title: text(p["title"]) };
      }),
    };
  });
}

/**
 * Shared surfaces across repos, unioning BOTH evidence shapes the stored
 * analysis can carry: usage on file rows (`file.services` /
 * `file.resources`) and usage on the catalogue
 * (`analysis.services[].files` / `analysis.resources[].uses`).
 */
export type SharedSurface = {
  kind: "service" | "resource" | "env";
  id: string;
  name: string;
  usage: Array<{ repository: string; files: string[] }>;
};

export function sharedSurfacesFor(facts: RepoFact[]): SharedSurface[] {
  const byKey = new Map<
    string,
    { kind: SharedSurface["kind"]; id: string; name: string; byRepo: Map<string, Set<string>> }
  >();
  const add = (kind: SharedSurface["kind"], id: string, name: string, repo: string, file: string) => {
    if (!id || !file) return;
    const key = `${kind}:${id}`;
    const entry =
      byKey.get(key) ?? { kind, id, name, byRepo: new Map<string, Set<string>>() };
    const files = entry.byRepo.get(repo) ?? new Set<string>();
    files.add(file);
    entry.byRepo.set(repo, files);
    byKey.set(key, entry);
  };
  for (const fact of facts) {
    if (!fact.analyzed) continue;
    const serviceNames = new Map(fact.services.map((s) => [s.id, s.name]));
    const resourceNames = new Map(fact.resources.map((r) => [r.id, r.name]));
    const byFile = new Map<string, { services: Set<string>; resources: Set<string> }>();
    for (const file of fact.files) {
      byFile.set(file.path, {
        services: new Set(file.services),
        resources: new Set(file.resources),
      });
    }
    for (const service of fact.services) {
      for (const file of service.files) {
        const entry = byFile.get(file) ?? { services: new Set<string>(), resources: new Set<string>() };
        entry.services.add(service.id);
        byFile.set(file, entry);
      }
    }
    for (const resource of fact.resources) {
      for (const file of resource.uses) {
        const entry = byFile.get(file) ?? { services: new Set<string>(), resources: new Set<string>() };
        entry.resources.add(resource.id);
        byFile.set(file, entry);
      }
    }
    for (const [file, usage] of byFile) {
      for (const id of usage.services)
        add("service", id, serviceNames.get(id) ?? id, fact.repository, file);
      for (const id of usage.resources)
        add("resource", id, resourceNames.get(id) ?? id, fact.repository, file);
    }
  }
  return [...byKey.values()]
    .map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      name: entry.name,
      usage: [...entry.byRepo.entries()]
        .filter(([, files]) => files.size > 0)
        .map(([repository, files]) => ({ repository, files: [...files].sort() }))
        .sort((a, b) => a.repository.localeCompare(b.repository)),
    }))
    .filter((surface) => surface.usage.length >= 2)
    .sort(
      (a, b) =>
        b.usage.length - a.usage.length || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    );
}

export function provenanceFor(
  facts: RepoFact[],
  source: string,
): PillarProvenance {
  const analyzed = facts.filter((f) => f.analyzed).length;
  const latest = facts
    .map((f) => f.snapshotAt)
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1);
  return {
    source,
    syncedAt: latest ?? new Date().toISOString(),
    repoCount: facts.length,
    coverage: facts.length ? analyzed / facts.length : 0,
    isEstimated: false,
  };
}

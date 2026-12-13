import type { RepositorySnapshot } from "@/lib/repository-graph";

/**
 * Contract registry: the interfaces between repositories. These are the real
 * boundaries where a "safe" local change breaks someone else's production.
 * Pure functions — no network, no provider, deterministic over saved analysis.
 */

export type ContractKind = "export" | "service" | "resource" | "env";
export type Contract = {
  id: string;
  kind: ContractKind;
  name: string;
  owner: string;
  path: string;
  consumers: string[];
};

export function normalizeContractPath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function contractPathInScope(candidate: string, paths: string[]) {
  const value = normalizeContractPath(candidate);
  return paths.some((path) => {
    const target = normalizeContractPath(path);
    return value === target || value.endsWith(`/${target}`) || target.endsWith(`/${value}`);
  });
}

/** Extracts contract facts from one repository's compiler-backed analysis. */
export function contractsForSnapshot(snapshot: RepositorySnapshot): Contract[] {
  const owner = snapshot.repository?.full_name ?? "unknown repository";
  const contracts: Contract[] = [];
  const files = snapshot.analysis?.files ?? [];
  const consumersOf = (path: string) =>
    files
      .filter(
        (candidate) =>
          normalizeContractPath(candidate.path) !== normalizeContractPath(path) &&
          (candidate.imports ?? []).some(
            (entry) => entry.target && contractPathInScope(entry.target, [path]),
          ),
      )
      .map((candidate) => candidate.path)
      .slice(0, 8);
  for (const file of files) {
    for (const name of (file.exports ?? []).slice(0, 20)) {
      contracts.push({
        id: `${owner}:export:${name}`,
        kind: "export",
        name,
        owner,
        path: file.path,
        consumers: consumersOf(file.path),
      });
    }
    for (const name of (file.envVars ?? []).map((entry) =>
      typeof entry === "string" ? entry : String((entry as { name?: string }).name ?? ""),
    )) {
      contracts.push({
        id: `${owner}:env:${name}`,
        kind: "env",
        name,
        owner,
        path: file.path,
        consumers: [],
      });
    }
  }
  for (const service of snapshot.analysis?.services ?? []) {
    contracts.push({
      id: `${owner}:service:${service.id ?? service.name}`,
      kind: "service",
      name: service.name ?? service.id ?? "",
      owner,
      path: (service.files ?? [])[0] ?? "",
      consumers: (service.files ?? []).slice(1, 9),
    });
  }
  for (const resource of snapshot.analysis?.resources ?? []) {
    contracts.push({
      id: `${owner}:resource:${resource.name}`,
      kind: "resource",
      name: resource.name,
      owner,
      path: (resource.uses ?? [])[0]?.path ?? "",
      consumers: (resource.uses ?? []).slice(1, 9).map((use) => use.path),
    });
  }
  return contracts;
}

/** Contracts touched by a change, with consumers in the same and other repos. */
export function contractImpact(
  snapshots: RepositorySnapshot[],
  changedPaths: string[],
  currentRepo?: string,
) {
  const touched: Contract[] = [];
  const crossRepo: Array<{ contract: string; consumer: string }> = [];
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    const owner = snapshot.repository?.full_name ?? "unknown repository";
    for (const contract of contractsForSnapshot(snapshot)) {
      if (!contractPathInScope(contract.path, changedPaths) || seen.has(contract.id)) continue;
      seen.add(contract.id);
      const consumers = new Set<string>(contract.consumers);
      for (const candidate of snapshots) {
        const consumerRepo = candidate.repository?.full_name ?? "unknown repository";
        for (const file of candidate.analysis?.files ?? []) {
          if (
            normalizeContractPath(file.path) !== normalizeContractPath(contract.path) &&
            (file.imports ?? []).some(
              (entry) => entry.target && contractPathInScope(entry.target, [contract.path]),
            )
          ) {
            consumers.add(file.path);
            if (consumerRepo !== owner && consumerRepo !== currentRepo)
              crossRepo.push({
                contract: contract.name,
                consumer: `${consumerRepo}: ${file.path}`,
              });
          }
        }
      }
      touched.push({ ...contract, consumers: [...consumers].slice(0, 8) });
    }
  }
  return { touched: touched.slice(0, 12), crossRepo: crossRepo.slice(0, 12) };
}

/** Compact brief so agents know which contracts are in play. */
export function contractBrief(touched: Contract[]) {
  if (!touched.length) return "";
  return touched
    .slice(0, 8)
    .map(
      (contract) =>
        `- ${contract.kind} ${contract.name} (${contract.owner}: ${contract.path}) · consumers: ${contract.consumers.join(", ") || "none detected"}`,
    )
    .join("\n");
}

/**
 * Boundary classification + merge bundles — the Palantir objects of the team
 * workspace, computed deterministically from stored analysis.
 *
 * A contract is *public* when a consumer lives in another repository
 * (another pod/domain, or another repo in the same pod). Public contracts
 * are the boundary line every level above the pod sees — and the surface
 * pre-flight watches even inside one pod. Internal contracts (consumers
 * only in the owning repo) stay inside: they never roll up.
 *
 * A *merge bundle* groups open PRs that touch the same public contract:
 * PRs that must land together (or in order) because they share a boundary.
 * A PR touching no public contract is contained — it never becomes a bundle
 * and never reaches a parent level.
 *
 * Consumers here mean real importers found in stored analysis (the same
 * evidence contractImpact uses). Nothing is guessed from names.
 */

import {
  contractPathInScope,
  contractsForSnapshot,
  normalizeContractPath,
  type Contract,
} from "@/lib/contracts";
import type { RepositorySnapshot } from "@/lib/repository-graph";

export type BoundaryContract = Contract & {
  ownerUnitId: string;
  visibility: "public" | "internal";
  externalConsumers: Array<{ repository: string; unitId: string; file: string }>;
};

export type BundlePrInput = {
  repositoryFullName: string;
  number: string;
  title: string;
  url?: string;
  authorLogin?: string;
  updatedAt?: string;
  touchedPaths: string[];
};

/**
 * Classifies every contract in the workspace snapshots as internal/public.
 * `unitOfRepo` maps repository full name → org unit id ("org" for root).
 */
export function classifyBoundaries(
  snapshots: RepositorySnapshot[],
  unitOfRepo: (repositoryFullName: string) => string,
): BoundaryContract[] {
  const seen = new Set<string>();
  const result: BoundaryContract[] = [];

  for (const snapshot of snapshots) {
    const ownerRepo = snapshot.repository?.full_name ?? "unknown repository";
    const ownerUnitId = unitOfRepo(ownerRepo);
    for (const contract of contractsForSnapshot(snapshot)) {
      if (seen.has(contract.id)) continue;
      seen.add(contract.id);

      const externalConsumers: BoundaryContract["externalConsumers"] = [];
      if (contract.path) {
        for (const other of snapshots) {
          const consumerRepo = other.repository?.full_name ?? "unknown repository";
          const consumerUnitId = unitOfRepo(consumerRepo);
          for (const file of other.analysis?.files ?? []) {
            if (normalizeContractPath(file.path) === normalizeContractPath(contract.path)) continue;
            const importsContract = (file.imports ?? []).some(
              (entry) => entry.target && contractPathInScope(entry.target, [contract.path]),
            );
            if (!importsContract) continue;
            externalConsumers.push({
              repository: consumerRepo,
              unitId: consumerUnitId,
              file: file.path,
            });
          }
        }
      }

      // Public = consumed from another repository. A cross-pod consumer is
      // always cross-repo; a single-pod workspace can still have cross-repo
      // boundaries (repo B consumes repo A's contract) — those are exactly
      // the collisions/pre-flight surfaces, so they must light up too.
      const visibility = externalConsumers.some((c) => c.repository !== ownerRepo)
        ? "public"
        : "internal";
      result.push({
        ...contract,
        ownerUnitId,
        visibility,
        externalConsumers,
      });
    }
  }

  return result.sort((a, b) => a.id.localeCompare(b.id));
}

/* ---------------- Root-cause threads (Phase 3) ---------------- */

/**
 * A symptom: an open issue or error signal, with the upstream change(s) it
 * references — commit shas / pull refs from real GitHub timeline evidence
 * (the same extraction the issue detail view uses). Symptoms sharing an
 * origin ref collapse into ONE thread anchored at that origin.
 */
export type ThreadSymptom = {
  kind: "issue" | "signal";
  repositoryFullName: string;
  unitId: string;
  title: string;
  url?: string;
  /** GitHub issue/PR number, for issues — lets the UI open the full detail. */
  number?: string;
  state: string;
  /** e.g. "commit:<sha>", "pull:<owner/repo>#<n>" */
  originRefs: string[];
};

export type RootCauseThread = {
  id: string;
  /** the shared origin ref that anchored the thread */
  originRef: string;
  symptoms: ThreadSymptom[];
  unitIds: string[];
  ownerUnitId: string;
  /** open while any linked issue is open; contained when all are closed */
  state: "open" | "contained";
};

/**
 * Collapses symptoms into root-cause threads by shared origin ref.
 * Union-find: two symptoms join when they reference a common origin.
 * Symptoms with no origin ref stay unthreaded (never guessed into a thread).
 * A thread's identity is its most-shared origin ref (ties: lexicographic),
 * so the same evidence always produces the same thread id.
 */
export function groupRootThreads(symptoms: ThreadSymptom[]): RootCauseThread[] {
  const withRefs = symptoms.filter((s) => s.originRefs.length > 0);
  if (!withRefs.length) return [];

  const parent = withRefs.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  const byRef = new Map<string, number[]>();
  withRefs.forEach((s, i) => {
    for (const ref of s.originRefs) {
      const list = byRef.get(ref) ?? [];
      list.push(i);
      byRef.set(ref, list);
    }
  });
  for (const list of byRef.values())
    for (let k = 1; k < list.length; k++) union(list[0]!, list[k]!);

  const groups = new Map<number, ThreadSymptom[]>();
  withRefs.forEach((s, i) => {
    const rootIdx = find(i);
    const list = groups.get(rootIdx) ?? [];
    list.push(s);
    groups.set(rootIdx, list);
  });

  const threads: RootCauseThread[] = [];
  for (const members of groups.values()) {
    const refCounts = new Map<string, number>();
    for (const s of members)
      for (const ref of s.originRefs) refCounts.set(ref, (refCounts.get(ref) ?? 0) + 1);
    const originRef = [...refCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]![0];
    const unitIds = [...new Set(members.map((s) => s.unitId))].sort();
    const state = members.some((s) => s.kind === "issue" && s.state.toLowerCase() === "open")
      ? "open"
      : "contained";
    threads.push({
      id: `thread:${originRef}`,
      originRef,
      symptoms: members,
      unitIds,
      ownerUnitId: unitIds[0] ?? "org",
      state,
    });
  }

  return threads.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Live architectural awareness for one signal: when a signal touches a file
 * that is (part of) a public contract, the outside units consuming that
 * contract are the downstream teams impacted before any code is written.
 * Returns the matching public contracts (same owner repo, path in scope).
 */
export function signalContractImpact(
  boundary: BoundaryContract[],
  signal: { repositoryFullName: string | null; path: string | null },
): BoundaryContract[] {
  if (!signal.repositoryFullName || !signal.path) return [];
  return boundary.filter(
    (c) =>
      c.visibility === "public" &&
      c.owner === signal.repositoryFullName &&
      c.path &&
      contractPathInScope(c.path, [signal.path!]),
  );
}

export type MergeBundle = {
  id: string;
  contracts: BoundaryContract[];
  prs: BundlePrInput[];
  /** units outside the bundle's own repos that consume a touched contract */
  externalUnitIds: string[];
  verdict: string;
};

function sameRepoPath(contractRepo: string, prRepo: string) {
  return contractRepo === prRepo;
}

/**
 * Groups PRs into merge bundles by shared public contracts they touch.
 * Union-find over PRs: two PRs are in one bundle when they touch the same
 * public contract (in the contract owner's repo). Returns only bundles —
 * contained PRs (no public contract touched) produce nothing.
 */
export function groupMergeBundles(
  prs: BundlePrInput[],
  boundary: BoundaryContract[],
): MergeBundle[] {
  const publicContracts = boundary.filter((c) => c.visibility === "public" && c.path);
  if (!publicContracts.length || !prs.length) return [];

  const touches = (pr: BundlePrInput, contract: BoundaryContract) =>
    sameRepoPath(contract.owner, pr.repositoryFullName) &&
    pr.touchedPaths.some((p) => contractPathInScope(contract.path, [p]));

  // Union-find
  const parent = prs.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  const prContractIdx = new Map<number, BoundaryContract[]>();
  prs.forEach((pr, i) => {
    const hit = publicContracts.filter((c) => touches(pr, c));
    if (hit.length) prContractIdx.set(i, hit);
  });

  const byContract = new Map<string, number[]>();
  for (const [i, contracts] of prContractIdx)
    for (const c of contracts) {
      const list = byContract.get(c.id) ?? [];
      list.push(i);
      byContract.set(c.id, list);
    }
  for (const list of byContract.values())
    for (let k = 1; k < list.length; k++) union(list[0]!, list[k]!);

  const groups = new Map<number, number[]>();
  for (const i of prContractIdx.keys()) {
    const rootIdx = find(i);
    const list = groups.get(rootIdx) ?? [];
    list.push(i);
    groups.set(rootIdx, list);
  }

  const bundles: MergeBundle[] = [];
  for (const members of groups.values()) {
    const contracts = new Map<string, BoundaryContract>();
    for (const i of members) for (const c of prContractIdx.get(i) ?? []) contracts.set(c.id, c);
    const contractList = [...contracts.values()].sort((a, b) => a.id.localeCompare(b.id));
    const bundlePrs = members
      .map((i) => prs[i]!)
      .sort(
        (a, b) =>
          a.repositoryFullName.localeCompare(b.repositoryFullName) ||
          a.number.localeCompare(b.number),
      );
    const externalUnitIds = [
      ...new Set(contractList.flatMap((c) => c.externalConsumers.map((x) => x.unitId))),
    ].sort();
    const ownerUnitIds = [...new Set(contractList.map((c) => c.ownerUnitId))];
    const externalOutsideOwners = externalUnitIds.filter((u) => !ownerUnitIds.includes(u));
    const verdict =
      externalOutsideOwners.length > 0
        ? `Touches ${contractList.length === 1 ? "a contract" : `${contractList.length} contracts`} consumed outside its pod (${externalOutsideOwners.join(", ")}). Merge together, in the order shown.`
        : `Touches ${contractList.length === 1 ? "a contract" : `${contractList.length} contracts`} whose consumers are all inside the owning pod.`;
    bundles.push({
      id: `bundle:${contractList.map((c) => c.id).join("+")}`,
      contracts: contractList,
      prs: bundlePrs,
      externalUnitIds,
      verdict,
    });
  }

  return bundles.sort((a, b) => a.id.localeCompare(b.id));
}

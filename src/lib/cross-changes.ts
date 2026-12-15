/**
 * Cross-team change intelligence — the pre-merge layer.
 *
 * Two derived objects, both pure functions over evidence Napier already
 * stores (open PR files from GitHub, boundary contracts from stored
 * analysis, consequence lessons from joined CI outcomes):
 *
 * 1. Collisions ("open issues" between teams): pairs/groups of simultaneous
 *    changes that interact semantically — they touch the same public
 *    contract, or one changes a contract the other's pod consumes. Each
 *    change passes alone; together they break. Detected BEFORE merge,
 *    while the fix still costs one edit.
 *
 * 2. Pre-flight: for any open change touching a public contract, the shared
 *    ground truth in one place — contracts touched, downstream consuming
 *    pods, other active edits on the same boundary, and the historical
 *    invariants (measured lessons) for those paths.
 *
 * Nothing here needs runtime telemetry: it all comes from code structure
 * and recorded history, which is exactly the side of the merge line the
 * runtime tools cannot see.
 */

import { contractPathInScope, type Contract } from "@/lib/contracts";
import type { BoundaryContract } from "@/lib/org-boundary";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type OpenPr = {
  repositoryFullName: string;
  number: string;
  title: string;
  url?: string;
  authorLogin?: string;
  updatedAt?: string;
  unitId: string;
  touchedPaths: string[];
};

export type CollisionGroup = {
  id: string;
  kind: "shared-contract" | "downstream-break" | "mixed";
  prs: OpenPr[];
  contracts: Array<{ id: string; name: string; owner: string }>;
  affectedUnitIds: string[];
  verdict: string;
};

export type PreflightEntry = {
  pr: OpenPr;
  contracts: Array<{
    id: string;
    name: string;
    ownerUnitId: string;
    externalUnitIds: string[];
  }>;
  /** other PRs interacting with this one right now (its collision group, if any) */
  activeEdits: OpenPr[];
  /** measured historical invariants for the touched contract paths */
  invariants: Array<{ title: string; breakRatePercent: number; confidence: number }>;
};

function contractsTouchedBy(pr: OpenPr, boundary: BoundaryContract[]): BoundaryContract[] {
  return boundary.filter(
    (c) =>
      c.visibility === "public" &&
      c.owner === pr.repositoryFullName &&
      c.path &&
      pr.touchedPaths.some((p) => contractPathInScope(c.path, [p])),
  );
}

/**
 * Pre-flight scope: any contract with real consumers — same-repo consumers
 * count too. A change to a widely-imported export inside one repo ripples
 * exactly like a cross-repo one; restricting pre-flight to cross-repo
 * contracts made it invisible in single-repo and fork workspaces.
 */
function contractsTouchedByForPreflight(
  pr: OpenPr,
  boundary: BoundaryContract[],
): BoundaryContract[] {
  return boundary.filter(
    (c) =>
      c.owner === pr.repositoryFullName &&
      c.path &&
      (c.consumers.length > 0 || c.externalConsumers.length > 0) &&
      pr.touchedPaths.some((p) => contractPathInScope(c.path, [p])),
  );
}

function externalUnitsOf(contracts: BoundaryContract[]): string[] {
  return [
    ...new Set(
      contracts.flatMap((c) =>
        c.externalConsumers.map((x) => x.unitId).filter((u) => u !== c.ownerUnitId),
      ),
    ),
  ].sort();
}

/**
 * Groups simultaneous changes whose interaction can break a sibling pod:
 * union-find over PRs linked by (a) touching the same public contract, or
 * (b) one touching a contract whose consumers include the other's repo.
 * Solo changes are not collisions — they surface only in pre-flight.
 */
export function findCollisions(prs: OpenPr[], boundary: BoundaryContract[]): CollisionGroup[] {
  const publicContracts = boundary.filter((c) => c.visibility === "public");
  if (!prs.length || !publicContracts.length) return [];

  const touched = new Map<number, BoundaryContract[]>();
  prs.forEach((pr, i) => {
    const hits = contractsTouchedBy(pr, publicContracts);
    if (hits.length) touched.set(i, hits);
  });
  if (!touched.size) return [];

  const parent = prs.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  const edgeKinds = new Map<string, Set<string>>(); // groupKey later; per-pair kinds stored during union
  const pairKinds = new Map<string, string>();
  const key = (a: number, b: number) => `${Math.min(a, b)}:${Math.max(a, b)}`;

  // (a) shared contract
  const byContract = new Map<string, number[]>();
  for (const [i, contracts] of touched)
    for (const c of contracts) {
      const list = byContract.get(c.id) ?? [];
      list.push(i);
      byContract.set(c.id, list);
    }
  for (const list of byContract.values())
    for (let k = 1; k < list.length; k++) {
      union(list[0]!, list[k]!);
      pairKinds.set(key(list[0]!, list[k]!), "shared-contract");
    }

  // (b) downstream break: PR i changes contract C; PR j (other repo) touches
  // a file that stored analysis shows consuming C, or lives in a unit that does.
  prs.forEach((prI, i) => {
    for (const c of touched.get(i) ?? []) {
      prs.forEach((prJ, j) => {
        if (i === j) return;
        const consumerHit =
          c.externalConsumers.some(
            (x) =>
              x.repository === prJ.repositoryFullName &&
              prJ.touchedPaths.some(
                (p) => contractPathInScope(x.file, [p]) || contractPathInScope(p, [x.file]),
              ),
          ) ||
          c.externalConsumers.some((x) => x.unitId === prJ.unitId && x.unitId !== c.ownerUnitId);
        if (consumerHit) {
          union(i, j);
          const prev = pairKinds.get(key(i, j));
          pairKinds.set(
            key(i, j),
            prev && prev !== "downstream-break" ? "mixed" : "downstream-break",
          );
          edgeKinds.set(key(i, j), new Set([prev ?? "", "downstream-break"]));
        }
      });
    }
  });

  const groups = new Map<number, number[]>();
  // Group EVERY pr, not just contract-touching ones: the downstream side of
  // a collision often touches no contract itself (it touches the consumer).
  for (let i = 0; i < prs.length; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(i);
    groups.set(root, list);
  }

  const collisions: CollisionGroup[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    if (!members.some((i) => touched.has(i))) continue;
    const memberSet = new Set(members);
    const kinds = new Set<string>();
    for (const [k, kind] of pairKinds) {
      const [a, b] = k.split(":").map(Number);
      if (memberSet.has(a!) && memberSet.has(b!)) kinds.add(kind);
    }
    const contractsMap = new Map<string, BoundaryContract>();
    for (const i of members) for (const c of touched.get(i) ?? []) contractsMap.set(c.id, c);
    const contracts = [...contractsMap.values()].sort((a, b) => a.id.localeCompare(b.id));
    const groupPrs = members
      .map((i) => prs[i]!)
      .sort(
        (a, b) =>
          a.repositoryFullName.localeCompare(b.repositoryFullName) ||
          a.number.localeCompare(b.number),
      );
    const affected = [
      ...new Set([...contracts.map((c) => c.ownerUnitId), ...externalUnitsOf(contracts)]),
    ].sort();
    const kind: CollisionGroup["kind"] =
      kinds.size > 1 || kinds.has("mixed")
        ? "mixed"
        : kinds.has("downstream-break")
          ? "downstream-break"
          : "shared-contract";
    const contractNames = contracts.map((c) => c.name).join(", ");
    const verdict =
      kind === "shared-contract"
        ? `${groupPrs.length} changes touch the same public contract (${contractNames}) at the same time. Each passes alone; together they collide. Land them as one bundle, in order.`
        : kind === "downstream-break"
          ? `One change alters a contract another active change depends on (${contractNames}). Land the contract change and its consumers together, in order.`
          : `These changes interact through ${contractNames}: shared contracts and downstream consumers. Treat them as one bundle and merge in order.`;
    collisions.push({
      id: `collision:${contracts.map((c) => c.id).join("+")}:${groupPrs.map((p) => `${p.repositoryFullName}#${p.number}`).join(",")}`,
      kind,
      prs: groupPrs,
      contracts: contracts.map((c) => ({ id: c.id, name: c.name, owner: c.owner })),
      affectedUnitIds: affected,
      verdict,
    });
  }

  return collisions.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Pre-flight ground truth for every open change that touches a public
 * contract: contract diff surface, downstream consuming pods, other active
 * edits on the same boundary, and measured historical invariants.
 */
export function buildPreflight(
  prs: OpenPr[],
  boundary: BoundaryContract[],
  lessons: ConsequenceLesson[],
  collisions: CollisionGroup[],
): PreflightEntry[] {
  const entries: PreflightEntry[] = [];
  for (const pr of prs) {
    const contracts = contractsTouchedByForPreflight(pr, boundary);
    if (!contracts.length) continue;
    const group = collisions.find((g) =>
      g.prs.some((p) => p.repositoryFullName === pr.repositoryFullName && p.number === pr.number),
    );
    const invariants = contracts.flatMap((c) =>
      lessons
        .filter(
          (l) =>
            l.repository === c.owner &&
            l.path &&
            (contractPathInScope(c.path, [l.path]) || contractPathInScope(l.path, [c.path])) &&
            (l.breaks > 0 || l.lift > 1.5),
        )
        .map((l) => ({
          title: l.title,
          breakRatePercent: l.breakRatePercent,
          confidence: l.confidence,
        })),
    );
    entries.push({
      pr,
      contracts: contracts.map((c) => ({
        id: c.id,
        name: c.name,
        ownerUnitId: c.ownerUnitId,
        externalUnitIds: externalUnitsOf([c]),
      })),
      activeEdits: group
        ? group.prs.filter(
            (p) => !(p.repositoryFullName === pr.repositoryFullName && p.number === pr.number),
          )
        : [],
      invariants,
    });
  }
  return entries;
}

/* ---------------- Collision Radar (live presence + boundary reviews) ---------------- */

export type RadarEdit = {
  pr: OpenPr;
  unitId: string;
};

export type RadarContract = {
  contractId: string;
  contractName: string;
  ownerUnitId: string;
  ownerLeadLogin: string | null;
  edits: RadarEdit[];
  /** ≥2 distinct units editing this boundary simultaneously */
  collision: boolean;
};

export type RadarReview = {
  pr: OpenPr;
  contractId: string;
  contractName: string;
  reviewByLeadLogin: string | null;
  ownerUnitId: string;
  notifyUnitIds: string[];
};

export type Radar = {
  presence: RadarContract[];
  reviews: RadarReview[];
};

/**
 * Live spatial presence over boundary contracts: who (which pod, which
 * author) is editing what right now, sorted by most recent activity.
 * A contract edited from ≥2 units at once is a collision-radar alert.
 * Boundary reviews are the complement: a change whose owner pod differs
 * from the contract's owning pod routes to that pod's lead, with the
 * downstream pods named as reviewers to notify.
 */
export function deriveRadar(
  prs: OpenPr[],
  boundary: BoundaryContract[],
  units: Array<{ id: string; leadLogin: string | null }>,
): Radar {
  const leadOf = new Map(units.map((u) => [u.id, u.leadLogin]));
  const byContract = new Map<string, RadarContract>();
  const reviews: RadarReview[] = [];

  for (const pr of prs) {
    for (const contract of contractsTouchedBy(pr, boundary)) {
      const entry =
        byContract.get(contract.id) ??
        ({
          contractId: contract.id,
          contractName: contract.name,
          ownerUnitId: contract.ownerUnitId,
          ownerLeadLogin: leadOf.get(contract.ownerUnitId) ?? null,
          edits: [],
          collision: false,
        } as RadarContract);
      entry.edits.push({ pr, unitId: pr.unitId });
      byContract.set(contract.id, entry);

      if (pr.unitId !== contract.ownerUnitId) {
        reviews.push({
          pr,
          contractId: contract.id,
          contractName: contract.name,
          reviewByLeadLogin: leadOf.get(contract.ownerUnitId) ?? null,
          ownerUnitId: contract.ownerUnitId,
          notifyUnitIds: externalUnitsOf([contract]),
        });
      }
    }
  }

  const presence = [...byContract.values()].map((entry) => ({
    ...entry,
    edits: [...entry.edits].sort((a, b) =>
      (b.pr.updatedAt ?? "").localeCompare(a.pr.updatedAt ?? ""),
    ),
    collision: new Set(entry.edits.map((e) => e.unitId)).size >= 2,
  }));
  presence.sort((a, b) => {
    const ta = a.edits[0]?.pr.updatedAt ?? "";
    const tb = b.edits[0]?.pr.updatedAt ?? "";
    return tb.localeCompare(ta);
  });

  return { presence, reviews };
}

/* ---------------- Handoffs: swimlanes + living invariants ---------------- */

export type HandoffLane = {
  /** unit whose change others are waiting on */
  upstreamUnitId: string;
  contractId: string;
  contractName: string;
  /** the in-flight change carrying the handoff, when one exists */
  pr?: {
    repository: string;
    number: string;
    title: string;
    url: string;
    authorLogin?: string | undefined;
  };
  downstreamUnitIds: string[];
  status: "in-flight" | "unblocked";
  /** plain sentence: who is unblocked, waiting on what */
  signal: string;
};

export type LivingInvariant = {
  contractId: string | null;
  contractName: string | null;
  repository: string;
  path: string | null;
  title: string;
  rule: string;
  breakRatePercent: number;
  confidence: number;
};

export type Handoffs = {
  lanes: HandoffLane[];
  invariants: LivingInvariant[];
};

/**
 * Capability handoffs across the graph, in both directions of time:
 *
 * - Lanes (forward): an upstream pod's in-flight change on a public
 *   contract signals every downstream pod waiting on that contract —
 *   the handoff is visible before merge, not discovered by chatter.
 *   Resolved root-cause threads contribute "unblocked" lanes: the
 *   root change landed, downstream pods are clear.
 * - Living invariants (backward): measured lessons attached to the
 *   exact contract/path they govern, so the rule and its reason sit
 *   on the graph edge where future engineers and agents work.
 *
 * Pure derivation over already-computed objects (pre-flight entries,
 * threads, boundary contracts, lessons, units). No new ingestion,
 * no invented signals: a lane exists only where a real downstream
 * consumer exists in stored analysis.
 */
export function deriveHandoffs(input: {
  preflight: PreflightEntry[];
  threads: Array<{
    originRef: string;
    ownerUnitId: string;
    unitIds: string[];
    state: "open" | "contained";
  }>;
  boundary: BoundaryContract[];
  lessons: ConsequenceLesson[];
  units: Array<{ id: string; name: string }>;
}): Handoffs {
  const lanes: HandoffLane[] = [];

  for (const pf of input.preflight) {
    for (const contract of pf.contracts) {
      if (!contract.externalUnitIds.length) continue;
      lanes.push({
        upstreamUnitId: pf.pr.unitId,
        contractId: contract.id,
        contractName: contract.name,
        pr: {
          repository: pf.pr.repositoryFullName,
          number: pf.pr.number,
          title: pf.pr.title,
          url: pf.pr.url ?? "",
          authorLogin: pf.pr.authorLogin,
        },
        downstreamUnitIds: contract.externalUnitIds,
        status: "in-flight",
        signal: `${pf.pr.unitId} is changing ${contract.name} — ${contract.externalUnitIds.join(", ")} is waiting on it.`,
      });
    }
  }

  for (const thread of input.threads) {
    if (thread.state !== "contained") continue;
    const downstream = thread.unitIds.filter((u) => u !== thread.ownerUnitId);
    if (!downstream.length) continue;
    lanes.push({
      upstreamUnitId: thread.ownerUnitId,
      contractId: thread.originRef,
      contractName: thread.originRef,
      downstreamUnitIds: downstream,
      status: "unblocked",
      signal: `Root cause resolved (${thread.originRef}) — ${downstream.join(", ")} unblocked.`,
    });
  }

  lanes.sort((a, b) => a.signal.localeCompare(b.signal));

  const invariants: LivingInvariant[] = [];
  for (const lesson of input.lessons) {
    if (!lesson.path) continue;
    if (!(lesson.breaks > 0 || lesson.lift > 1.5)) continue;
    const contract = input.boundary.find(
      (c) =>
        c.owner === lesson.repository &&
        c.path &&
        (contractPathInScope(c.path, [lesson.path!]) ||
          contractPathInScope(lesson.path!, [c.path])),
    );
    invariants.push({
      contractId: contract?.id ?? null,
      contractName: contract?.name ?? null,
      repository: lesson.repository,
      path: lesson.path,
      title: lesson.title,
      rule: lesson.lesson,
      breakRatePercent: lesson.breakRatePercent,
      confidence: lesson.confidence,
    });
  }
  invariants.sort((a, b) => b.breakRatePercent - a.breakRatePercent);

  return { lanes, invariants };
}

export type { Contract };

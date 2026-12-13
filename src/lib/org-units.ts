/**
 * Org units — the SAP spine of the team workspace, Napier rules.
 *
 * SAP declares org structure up front through consultants. Napier infers it
 * from evidence the moment a team connects: memberships carry a team name,
 * a reports-to link, and technical-lead flags (already collected by workspace
 * settings); repositories carry the contributor who shared them. This module
 * derives a deterministic hierarchy from exactly those facts:
 *
 *   org (the workspace itself)
 *     └─ domain   (pods whose leads report to the same person)
 *          └─ pod (one team_name group; lead = technical lead, else the
 *                  member others report to, else highest role)
 *
 * No configuration screen exists. If nobody set team names, everyone lands in
 * one pod and the org is still correct — just shallow. Explicit units (the
 * team_units tables) can override this derivation later without changing any
 * consumer: everything reads the same OrgUnit shape.
 *
 * Roll-up rule (Linear zoom, SAP consolidation): an item belongs to exactly
 * one unit. It is *visible* at a parent unit only when it crosses that
 * unit's boundary (boundary=true) or was created there. Contained items stay
 * inside their pod at every level above.
 */

export type OrgMemberInput = {
  githubUserId: string;
  githubLogin: string;
  role?: string | null;
  teamName?: string | null;
  reportsToGithubUserId?: string | null;
  technicalLead?: boolean | null;
};

export type OrgRepositoryInput = {
  repositoryFullName: string;
  contributorGithubLogin: string;
  contributorGithubUserId?: string | null;
};

export type OrgUnitKind = "org" | "domain" | "pod";

export type OrgUnit = {
  id: string;
  kind: OrgUnitKind;
  name: string;
  parentId: string | null;
  /** login of the unit lead, when derivable */
  leadLogin: string | null;
  memberLogins: string[];
  repositories: string[];
};

export type OrgUnits = {
  root: OrgUnit;
  /** every unit including root, parents before children */
  units: OrgUnit[];
  memberToUnitId: Record<string, string>;
  repoToUnitId: Record<string, string>;
  /** repos whose contributor is not a member — they sit at the root */
  unassignedRepositories: string[];
};

const ROLE_RANK: Record<string, number> = {
  owner: 0,
  cto: 1,
  vp_engineering: 2,
  engineering_director: 3,
  engineering_manager: 4,
  principal_engineer: 5,
  staff_engineer: 6,
  team_lead: 7,
  senior_engineer: 8,
  mid_engineer: 9,
  junior_engineer: 10,
  member: 11,
};

function podIdFor(teamName: string): string {
  return `pod:${teamName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

function roleRank(role: string | null | undefined): number {
  return ROLE_RANK[role ?? ""] ?? 11;
}

/**
 * Derives the unit hierarchy from membership + repository facts.
 * Pure and deterministic: same inputs always produce the same tree
 * (ties broken by login, never by insertion order accidents).
 */
export function buildOrgUnits(input: {
  workspaceName: string;
  members: OrgMemberInput[];
  repositories: OrgRepositoryInput[];
}): OrgUnits {
  const members = [...input.members].sort((a, b) => a.githubLogin.localeCompare(b.githubLogin));
  const byId = new Map(members.map((m) => [m.githubUserId, m]));
  const byLogin = new Map(members.map((m) => [m.githubLogin.toLowerCase(), m]));

  // Who reports to whom (counts) — used for lead + domain derivation.
  const reportsCount = new Map<string, number>();
  for (const m of members)
    if (m.reportsToGithubUserId)
      reportsCount.set(
        m.reportsToGithubUserId,
        (reportsCount.get(m.reportsToGithubUserId) ?? 0) + 1,
      );

  // Pod key per member: their team name, else their lead's team, else "Team".
  const podNameOf = (member: OrgMemberInput): string => {
    const own = member.teamName?.trim();
    if (own) return own;
    const lead = member.reportsToGithubUserId ? byId.get(member.reportsToGithubUserId) : undefined;
    const leads = lead?.teamName?.trim();
    if (leads) return leads;
    return "Team";
  };

  const podGroups = new Map<string, OrgMemberInput[]>();
  for (const m of members) {
    const name = podNameOf(m);
    const group = podGroups.get(name) ?? [];
    group.push(m);
    podGroups.set(name, group);
  }
  if (podGroups.size === 0) podGroups.set("Team", []);

  const pickLead = (group: OrgMemberInput[]): OrgMemberInput | null => {
    if (!group.length) return null;
    const technical = group.find((m) => m.technicalLead);
    if (technical) return technical;
    const cited = [...group].sort(
      (a, b) =>
        (reportsCount.get(b.githubUserId) ?? 0) - (reportsCount.get(a.githubUserId) ?? 0) ||
        roleRank(a.role) - roleRank(b.role) ||
        a.githubLogin.localeCompare(b.githubLogin),
    )[0]!;
    return cited;
  };

  type PodDraft = { id: string; name: string; lead: OrgMemberInput | null; memberLogins: string[] };
  const pods: PodDraft[] = [...podGroups.entries()]
    .map(([name, group]) => ({
      id: podIdFor(name),
      name,
      lead: pickLead(group),
      memberLogins: group.map((m) => m.githubLogin),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Domains: pods whose leads report to the same person (≥2 pods) form a
  // domain under that person. A domain lead heading exactly one pod is not a
  // domain — the pod just sits under the org.
  const podsByDomainLead = new Map<string, PodDraft[]>();
  for (const pod of pods) {
    const lead = pod.lead;
    const domainLeadId = lead?.reportsToGithubUserId;
    const domainLead = domainLeadId ? byId.get(domainLeadId) : undefined;
    if (!domainLead || domainLead.githubUserId === lead?.githubUserId) continue;
    const list = podsByDomainLead.get(domainLead.githubUserId) ?? [];
    list.push(pod);
    podsByDomainLead.set(domainLead.githubUserId, list);
  }

  const units: OrgUnit[] = [];
  const memberToUnitId: Record<string, string> = {};
  const domainOfPod = new Map<string, string>();
  for (const [leadId, list] of [...podsByDomainLead.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (list.length < 2) continue;
    const lead = byId.get(leadId)!;
    const domainId = `domain:${lead.githubLogin.toLowerCase()}`;
    units.push({
      id: domainId,
      kind: "domain",
      name: `${lead.githubLogin}`,
      parentId: "org",
      leadLogin: lead.githubLogin,
      memberLogins: [],
      repositories: [],
    });
    for (const pod of list) domainOfPod.set(pod.id, domainId);
  }

  for (const pod of pods) {
    units.push({
      id: pod.id,
      kind: "pod",
      name: pod.name,
      parentId: domainOfPod.get(pod.id) ?? "org",
      leadLogin: pod.lead?.githubLogin ?? null,
      memberLogins: pod.memberLogins,
      repositories: [],
    });
    for (const login of pod.memberLogins) {
      const member = byLogin.get(login.toLowerCase());
      if (member) memberToUnitId[member.githubUserId] = pod.id;
    }
  }

  // Domain membership roll-up: the domain lead belongs to the domain itself
  // when they are not already a pod member of one of its pods.
  for (const unit of units) {
    if (unit.kind !== "domain") continue;
    const leadLogin = unit.leadLogin;
    const leadMember = leadLogin ? byLogin.get(leadLogin.toLowerCase()) : undefined;
    if (leadMember && !memberToUnitId[leadMember.githubUserId]) {
      memberToUnitId[leadMember.githubUserId] = unit.id;
      unit.memberLogins.push(leadMember.githubLogin);
    }
  }

  // Repositories attach to the contributor's pod; strangers sit at the root.
  const repoToUnitId: Record<string, string> = {};
  const unassignedRepositories: string[] = [];
  const unitById = new Map(units.map((u) => [u.id, u]));
  for (const repo of input.repositories) {
    const contributor =
      (repo.contributorGithubUserId ? byId.get(repo.contributorGithubUserId) : undefined) ??
      byLogin.get(repo.contributorGithubLogin.toLowerCase());
    const unitId = contributor ? memberToUnitId[contributor.githubUserId] : undefined;
    if (unitId) {
      repoToUnitId[repo.repositoryFullName] = unitId;
      unitById.get(unitId)?.repositories.push(repo.repositoryFullName);
    } else {
      unassignedRepositories.push(repo.repositoryFullName);
    }
  }
  for (const unit of units) unit.repositories.sort();

  const root: OrgUnit = {
    id: "org",
    kind: "org",
    name: input.workspaceName,
    parentId: null,
    leadLogin: null,
    memberLogins: [],
    repositories: [...unassignedRepositories].sort(),
  };

  return {
    root,
    units: [root, ...units],
    memberToUnitId,
    repoToUnitId,
    unassignedRepositories: [...unassignedRepositories].sort(),
  };
}

/** Ancestor chain (including self), root last. Unknown units → just [id]. */
export function ancestorChain(units: OrgUnit[], unitId: string): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const chain: string[] = [];
  let current: string | null = unitId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return chain;
}

/**
 * The roll-up rule, one place: an item is visible at `viewerUnitId` when it
 * belongs to that unit, or when it belongs to a descendant unit AND crosses
 * its boundary. Contained items never rise.
 */
export function isVisibleAtUnit(
  units: OrgUnit[],
  item: { unitId: string; boundary: boolean },
  viewerUnitId: string,
): boolean {
  if (item.unitId === viewerUnitId) return true;
  if (!item.boundary) return false;
  return ancestorChain(units, item.unitId).includes(viewerUnitId);
}

/** Counts of visible items per unit — the numbers every level's cards show. */
export function rollUpCounts<T extends { unitId: string; boundary: boolean }>(
  units: OrgUnit[],
  items: T[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const unit of units) {
    let n = 0;
    for (const item of items) if (isVisibleAtUnit(units, item, unit.id)) n += 1;
    counts[unit.id] = n;
  }
  return counts;
}

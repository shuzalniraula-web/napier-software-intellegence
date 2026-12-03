import type { ConsequenceLesson } from "@/lib/neural-consequence";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * Evidence, not a story. For one file, these groups answer what a person or an
 * agent actually needs before touching it. Every line comes from stored
 * analysis, history or an observed outcome — never invented.
 *
 * Extra lines available when the file sits in a team workspace: the shared
 * context tells us which other repositories touch the same services, tables,
 * environment variables and shipping windows, so the lines an agent cannot see
 * from its own repository become visible here.
 */

export type EvidenceLine = { text: string; detail?: string };
export type EvidenceSection = { title: string; blurb: string; lines: EvidenceLine[]; empty: string };

/** One other repository in the same workspace, in compact shared form. */
export type PeerRepo = {
  repository: string;
  services: string[];
  resources: string[];
  envVars: string[];
  /** "title: xyz" shape keeps the shared context payload honest about limits */
  commits: Array<{ date?: string; message?: string; sha?: string }>;
};

export type EvidenceReport = {
  path: string;
  repository: string;
  sections: EvidenceSection[];
};

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.?\//, "");
}

function sameLink(target: string, otherRepo: string) {
  return normalize(target) === normalize(otherRepo);
}

function nearby(path: string, candidate: string) {
  const a = normalize(path).replace(/\/$/, "");
  const b = normalize(candidate).replace(/\/$/, "");
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

/** Same day is the honest window: git only proves co-change to that precision. */
function dayOf(value?: string) {
  return value ? value.slice(0, 10) : "";
}

function percent(numerator: number, denominator: number) {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : null;
}

export function buildEvidence(input: {
  repository: string;
  path: string;
  analysis: RepoAnalysis;
  history?: RepoHistory;
  lessons?: ConsequenceLesson[];
  outages?: Array<{ summary: string; at: string }>;
  /** other repositories in the same workspace, for contract and co-change links */
  peers?: PeerRepo[];
}): EvidenceReport {
  const { repository, path, analysis, history, lessons = [], outages = [], peers = [] } = input;
  const files = analysis.files ?? [];
  const target = files.find((file) => normalize(file.path) === normalize(path));
  const dependents = files.filter((file) =>
    file.imports.some((ref) => ref.kind === "internal" && ref.target && nearby(ref.target, path)),
  );
  const dependencies = (target?.imports ?? []).filter(
    (ref) => ref.kind === "internal" && ref.target && !nearby(ref.target, path),
  );
  const relevantLessons = lessons.filter((lesson) => lesson.path && nearby(lesson.path, path));
  const commits = (history?.commits ?? []).filter((commit) =>
    commit.files.some((file) => nearby(file, path)),
  );
  const coChange = new Map<string, number>();
  for (const commit of commits)
    for (const file of commit.files)
      if (!nearby(file, path)) coChange.set(file, (coChange.get(file) ?? 0) + 1);
  const cycles = (analysis.cycles ?? []).filter((cycle) => cycle.some((item) => nearby(item, path)));
  const resources = target?.resources ?? [];
  const services = target?.services ?? [];
  const covered = new Set(
    files.filter((file) => file.role === "test").map((file) => normalize(file.path)),
  );
  const impactedWithoutTests = dependents.filter(
    (file) => !covered.has(normalize(file.path)),
  );
  const externalPackages = new Set(
    (target?.imports ?? [])
      .filter((ref) => ref.kind === "external" && ref.target)
      .map((ref) => String(ref.target).split("/")[0]!),
  );
  const peersExceptSelf = peers.filter((peer) => !sameLink(peer.repository, repository));

  // Contract links the agent cannot see alone: the same service, table, env var
  // is used by another repository in the same workspace.
  const sharedServices = services.filter((service) =>
    peersExceptSelf.some((peer) => peer.services.includes(service)),
  );
  const sharedResources = [...new Set(
    resources
      .filter((resource) => peersExceptSelf.some((peer) => peer.resources.includes(resource.id)))
      .map((resource) => resource.id),
  )];
  const sharedEnvVars = (target?.envVars ?? []).filter((envVar) =>
    peersExceptSelf.some((peer) => peer.envVars.includes(envVar)),
  );

  // Cross-repo co-change: files in other repositories changed on the same days
  // as this one. Real git evidence, reported as co-shipping, not a trace.
  const days = new Set(commits.map((commit) => dayOf(commit.date)));
  const coShipped = new Map<string, number>();
  for (const peer of peersExceptSelf)
    for (const commit of peer.commits) {
      const day = dayOf(commit.date);
      if (!day || !days.has(day)) continue;
      coShipped.set(peer.repository, (coShipped.get(peer.repository) ?? 0) + 1);
    }

  const risk: EvidenceSection = {
    title: "Risk",
    blurb: "What history says about this area.",
    empty: "No outcomes recorded here yet — Nykst stays neutral until CI reports a result.",
    lines: [],
  };
  const breaks = relevantLessons.reduce((sum, lesson) => sum + lesson.breaks, 0);
  if (commits.length)
    risk.lines.push({
      text:
        breaks > 0
          ? `Hotspot: changed ${commits.length} time(s) and broke something ${breaks} time(s).`
          : `Changed ${commits.length} time(s), with no break recorded here yet.`,
      detail: commits[0]?.message,
    });
  for (const outage of outages.slice(0, 2))
    risk.lines.push({
      text: `A real failure was recorded here: ${outage.summary.slice(0, 90)}.`,
      detail: outage.at.slice(0, 10),
    });
  if (impactedWithoutTests.length)
    risk.lines.push({
      text: `${impactedWithoutTests.length} dependent file(s) have no covering test in the analysis.`,
      detail: impactedWithoutTests.slice(0, 5).map((file) => file.path).join(", "),
    });

  const contracts: EvidenceSection = {
    title: "Contracts",
    blurb: "Who depends on this, and what it reaches.",
    empty: "No exports, data or services are registered for this file.",
    lines: [],
  };
  if (target?.exports.length)
    contracts.lines.push({
      text: `Connected to: ${dependents.length} caller(s) in this repository.`,
      detail: `Exports ${target.exports.slice(0, 6).join(", ")}${target.exports.length > 6 ? ` (+${target.exports.length - 6})` : ""}.`,
    });
  if (dependents.length)
    contracts.lines.push({
      text: `If you change it: ${[...new Set(dependents.flatMap((file) => file.services))].slice(0, 4).join(", ") || "no services"} and ${covered.size} test file(s) are in scope.`,
      detail: dependents.slice(0, 6).map((file) => file.path).join(", "),
    });
  // The lines an agent cannot see from its own repository.
  if (sharedServices.length)
    contracts.lines.push({
      text: `Contract across repositories: ${sharedServices.slice(0, 3).join(", ")} also used by ${peersExceptSelf.filter((peer) => peer.services.some((service) => sharedServices.includes(service))).length} other team repository(s).`,
      detail: "Nothing imports it in your repo, but the shared contract is real: changing the call changes theirs.",
    });
  if (sharedResources.length)
    contracts.lines.push({
      text: `Shared data: ${sharedResources.slice(0, 3).join(", ")} read by other team repositories.`,
      detail: "A schema or column change breaks every repository that reads it.",
    });
  for (const flag of (target?.envVars ?? [])
    .filter((env) => /FLAG|FEATURE|CONFIG|MODE|ENV/i.test(env))
    .slice(0, 4))
    contracts.lines.push({
      text: `Config flag: ${flag} can make this behave differently by environment.${sharedEnvVars.includes(flag) ? " Other team repositories read it too." : ""}`,
    });
  for (const resource of resources.slice(0, 4))
    contracts.lines.push({ text: `Touches ${resource.id} (line ${resource.line}).` });
  for (const env of (target?.envVars ?? []).slice(0, 4))
    contracts.lines.push({ text: `Reads ${env}.` });
  for (const service of services.slice(0, 4))
    contracts.lines.push({ text: `Uses ${service}.` });

  const structure: EvidenceSection = {
    title: "Structure",
    blurb: "How this part fits — and where it is tangled.",
    empty: "No structural facts recorded for this path.",
    lines: [],
  };
  if (target) structure.lines.push({ text: `Role: ${target.role} · ${target.loc} lines.` });
  if (dependencies.length)
    structure.lines.push({
      text: `Imports ${dependencies.length} other file(s).`,
      detail: dependencies.slice(0, 5).map((ref) => String(ref.target)).join(", "),
    });
  if (!dependents.length && target)
    structure.lines.push({
      text: "Nothing depends on this file — safe to delete if nothing else uses it at runtime.",
    });
  else if (dependents.length)
    structure.lines.push({
      text: `${dependents.length} direct importer(s).`,
      detail: dependents.slice(0, 5).map((file) => file.path).join(", "),
    });
  for (const cycle of cycles.slice(0, 2))
    structure.lines.push({
      text: `Hard to change safely: part of an import cycle (${cycle.join(" → ")}).`,
    });
  if (dependents.length && target?.exports.length)
    structure.lines.push({
      text: `Constraint: changing ${target.exports[0]} means updating ${dependents.length} place(s).`,
      detail: dependents.slice(0, 6).map((file) => file.path).join(", "),
    });
  const coChanged = [...coChange.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  for (const [file, count] of coChanged)
    if (!dependencies.some((ref) => normalize(String(ref.target)) === normalize(file)))
      structure.lines.push({
        text: `${file} changed with this ${count} time(s) but never imports it.`,
        detail: "A hidden coupling you cannot see from one session.",
      });

  const operations: EvidenceSection = {
    title: "Operations",
    blurb: "What this code actually serves.",
    empty: "No runtime evidence recorded in the analysis.",
    lines: [],
  };
  if (target?.role === "api" || target?.role === "route")
    operations.lines.push({ text: "This file is an entrypoint — a request can reach it." });
  const reachedEntrypoints = files.filter(
    (file) =>
      (file.role === "api" || file.role === "route") &&
      file.imports.some((ref) => ref.kind === "internal" && ref.target && nearby(ref.target, path)),
  );
  if (reachedEntrypoints.length)
    operations.lines.push({
      text: `Production link: ${reachedEntrypoints.length} endpoint(s) reach this code.`,
      detail: reachedEntrypoints.slice(0, 5).map((file) => file.path).join(", "),
    });
  const shipped = [...coChange.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [file, count] of shipped)
    operations.lines.push({
      text: `Ships with ${file} — changed together in ${count} commit(s).`,
      detail: "Deploy relationship from git history.",
    });
  for (const [peerRepository, count] of [...coShipped.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3))
    operations.lines.push({
      text: `Co-shipped with ${peerRepository}: changed on the same day in ${count} commit(s).`,
      detail: "Cross-repository shipping window, from real git history.",
    });
  if (externalPackages.size)
    operations.lines.push({
      text: `${externalPackages.size} external package(s) imported here.`,
      detail: "Nykst does not connect versions or vulnerability data — check your dependency scanner for what is outdated.",
    });
  operations.lines.push({
    text: `Traffic, error rates and cloud spend are not connected — Nykst does not claim them.`,
  });

  return { path, repository, sections: [risk, contracts, structure, operations] };
}
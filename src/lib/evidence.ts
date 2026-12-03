import type { ConsequenceLesson } from "@/lib/neural-consequence";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * Evidence, not a story. For one file, these four groups answer what a person
 * or an agent actually needs before touching it. Every line comes from stored
 * analysis, real history or an observed outcome — never invented.
 */

export type EvidenceLine = { text: string; detail?: string };
export type EvidenceSection = { title: string; blurb: string; lines: EvidenceLine[]; empty: string };

export type EvidenceReport = {
  path: string;
  repository: string;
  sections: EvidenceSection[];
};

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.?\//, "");
}

function nearby(path: string, candidate: string) {
  const a = normalize(path).replace(/\/$/, "");
  const b = normalize(candidate).replace(/\/$/, "");
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

export function buildEvidence(input: {
  repository: string;
  path: string;
  analysis: RepoAnalysis;
  history?: RepoHistory;
  lessons?: ConsequenceLesson[];
}): EvidenceReport {
  const { repository, path, analysis, history, lessons = [] } = input;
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

  const risk: EvidenceSection = {
    title: "Risk",
    blurb: "What history says about this area.",
    empty: "No outcomes recorded here yet — Nykst stays neutral until CI reports a result.",
    lines: [],
  };
  if (commits.length)
    risk.lines.push({ text: `Changed in ${commits.length} observed commit(s).`, detail: commits[0]?.message });
  for (const lesson of relevantLessons.slice(0, 2))
    risk.lines.push({
      text: `${lesson.breaks} of ${lesson.resolved} changes here broke something.`,
      detail: lesson.lesson,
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
      text: `Exports ${target.exports.slice(0, 6).join(", ")}${target.exports.length > 6 ? ` (+${target.exports.length - 6})` : ""}.`,
      detail: `${dependents.length} internal importer(s).`,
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
    structure.lines.push({ text: "Nothing depends on this file — safe to delete if nothing else uses it at runtime." });
  else if (dependents.length)
    structure.lines.push({
      text: `${dependents.length} direct importer(s).`,
      detail: dependents.slice(0, 5).map((file) => file.path).join(", "),
    });
  for (const cycle of cycles.slice(0, 2))
    structure.lines.push({ text: `Part of an import cycle: ${cycle.join(" → ")}` });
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
  for (const service of services.slice(0, 5))
    operations.lines.push({
      text: `Connected to ${service}.`,
      detail: (analysis.services ?? [])
        .find((entry) => entry.id === service || entry.name === service)
        ?.evidence.slice(0, 2)
        .map((evidence) => `${evidence.path}:${evidence.line ?? ""} ${evidence.reason}`)
        .join(" · "),
    });
  operations.lines.push({
    text: `${analysis.stats.externalPackages} external package(s) in this repository.`,
    detail: "Vulnerability and version health is not assessed by Nykst — check your dependency scanner.",
  });
  if (!commits.length)
    operations.lines.push({ text: "No deploy or traffic data is connected — Nykst does not claim it." });

  return {
    path,
    repository,
    sections: [risk, contracts, structure, operations],
  };
}
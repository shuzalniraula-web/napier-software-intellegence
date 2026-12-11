import { impactBriefing } from "@/lib/analysis/context";
import { indexAnalysis } from "@/lib/analysis/impact";
import { loadParser, parseSource } from "@/lib/analysis/parse";
import type { AnalyzedFile, ImportRef, RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * The blast-radius gate: a deterministic, compiler-backed check any agent can
 * call before it commits a change. It answers one question with evidence —
 * "does this exact before → after change break someone?" — from the import
 * graph and real export surfaces, never from a guess.
 *
 * Pure functions over stored analysis. No network, no AI, no side effects.
 */

export type GateVerdict = "clear" | "warn" | "block";

export interface BlastChange {
  path: string;
  /** current file contents; omit for a brand-new file */
  before?: string;
  /** proposed file contents; omit for a deletion */
  after?: string;
}

export interface TeamRepo {
  repository: string;
  analysis: RepoAnalysis;
}

export interface BlastInput {
  analysis?: RepoAnalysis | undefined;
  history?: RepoHistory | undefined;
  repository?: string | undefined;
  changes?: BlastChange[] | undefined;
  /** other repositories in the workspace, for cross-repo importers and contracts */
  teamRepos?: TeamRepo[] | undefined;
  /** what company consequence memory says about these paths */
  consequence?: { headline: string; riskMultiplier: number; confidence: number } | null | undefined;
  /** path of the file being analyzed, for display in UI narratives */
  filePath?: string | undefined;
  /** current file contents; omit for a brand-new file */
  before?: string | undefined;
  /** proposed file contents; omit for a deletion */
  after?: string | undefined;
}

export interface ExportFact {
  name: string;
  kind: "value" | "type";
  line: number;
}

export interface SurfaceDiff {
  path: string;
  parsed: boolean;
  removed: ExportFact[];
  changed: ExportFact[];
  added: ExportFact[];
}

export type BreakCertainty = "certain" | "evidenced" | "type-only" | "possible";

export interface BreakEvidence {
  /** the dependent file that breaks */
  path: string;
  role: AnalyzedFile["role"];
  /** the changed file it imports, and the exact import line */
  importing: string;
  line: number;
  certainty: BreakCertainty;
  exports: string[];
  /** the compiler evidence, when the import bindings were never captured */
  usage?: { symbol: string; line: number }[];
  note: string;
}

export interface BlastReport {
  verdict: GateVerdict;
  reasons: string[];
  changes: SurfaceDiff[];
  breaks: BreakEvidence[];
  impact: {
    level: "Low" | "Moderate" | "High" | "Critical";
    runtimeDependents: number;
    typeOnlyDependents: number;
    entrypoints: string[];
    tests: string[];
  };
  crossRepo: {
    importers: { repository: string; path: string }[];
    contractsTouched: number;
    crossRepoConsumers: { contract: string; consumer: string }[];
    services: string[];
    resources: string[];
  };
  consequence: { headline: string; riskMultiplier: number; confidence: number } | null;
  /**
   * The verification contract: what CI still has to decide. The gate never
   * runs tests, and it says so — instead it hands over exactly which tests
   * cover the changed files, which endpoints flip, and which files will fail
   * the moment this change lands.
   */
  verification: {
    tests: string[];
    expectedFailures: string[];
    entrypoints: string[];
    notChecked: string[];
  };
  /** true when this repository's analysis predates named-import capture */
  needsReanalysis: boolean;
  limitations: string[];
}

const EXPORT_MARKER = "* from ";

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function inScope(candidate: string, paths: string[]) {
  const value = normalize(candidate);
  return paths.some((path) => {
    const target = normalize(path);
    return value === target || value.endsWith(`/${target}`) || target.endsWith(`/${value}`);
  });
}

/** The runtime export surface of one file, from the compiler parse. */
export async function exportSurfaceOf(
  path: string,
  source: string,
): Promise<Map<string, ExportFact>> {
  await loadParser();
  const parsed = parseSource(path, source);
  const surfaces = new Map<string, ExportFact>();
  for (const name of parsed.exports) {
    if (name.startsWith(EXPORT_MARKER)) continue;
    surfaces.set(name, {
      name,
      kind: parsed.exportKinds[name] ?? "value",
      line: parsed.symbols.find((symbol) => symbol.name === name)?.line ?? 0,
    });
  }
  return surfaces;
}

/** What the change removes, adds or re-shapes, versus the current contents. */
export async function diffChange(change: BlastChange): Promise<SurfaceDiff> {
  const empty: SurfaceDiff = { path: change.path, parsed: false, removed: [], changed: [], added: [] };
  if (change.after === undefined && change.before === undefined) return empty;
  const before =
    change.before === undefined
      ? new Map<string, ExportFact>()
      : await exportSurfaceOf(change.path, change.before);
  const after =
    change.after === undefined
      ? new Map<string, ExportFact>()
      : await exportSurfaceOf(change.path, change.after);
  const removed: ExportFact[] = [];
  const changed: ExportFact[] = [];
  const added: ExportFact[] = [];
  for (const [name, fact] of before) {
    const next = after.get(name);
    if (!next) removed.push(fact);
    else if (next.kind !== fact.kind) changed.push(fact);
  }
  for (const [name, fact] of after) if (!before.has(name)) added.push(fact);
  return { path: change.path, parsed: true, removed, changed, added };
}

function importOf(file: AnalyzedFile, target: string): ImportRef | undefined {
  return file.imports.find((ref) => ref.kind === "internal" && ref.target === target);
}

/** True when the importer really consumes the named export, when bindings are known. */
function consumesName(ref: ImportRef, name: string) {
  if (ref.namespace) return true;
  if (ref.names) return ref.names.includes(name) || ref.defaultImport === name;
  if (ref.defaultImport) return ref.defaultImport === name;
  return null; // bindings not captured (analysis predates named-import capture)
}

/**
 * Compiler evidence that a file really uses a name, from what ingestion
 * already stored: symbols in the file call the name, or a recorded call edge
 * goes from a symbol in this file to the changed file's symbol. This is what
 * promotes a "possible" break to "evidenced" without re-ingesting anything.
 */
function usageEvidence(
  index: ReturnType<typeof indexAnalysis>,
  file: AnalyzedFile,
  importingPath: string,
  names: string[],
): { symbol: string; line: number }[] {
  const out: { symbol: string; line: number }[] = [];
  for (const symbol of file.symbols ?? []) {
    const calls = symbol.calls ?? [];
    const direct = names.some((name) => calls.includes(name));
    const edge = (index.analysis.symbolRelations ?? []).some(
      (relation) =>
        relation.from === symbol.id && names.some((name) => relation.to === `${importingPath}#${name}`),
    );
    if (direct || edge) out.push({ symbol: symbol.name, line: symbol.line });
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * Which dependents this change breaks, and how sure we are. Certainty tiers:
 *  certain   — the importer's stored import names the removed export
 *  evidenced — no bindings stored, but the file's symbols call the export
 *  possible  — the importer brings the module in at runtime; nothing more is known
 *  type-only — at worst a compile-time break
 */
function breaksFor(
  index: ReturnType<typeof indexAnalysis>,
  path: string,
  removed: ExportFact[],
  changed: ExportFact[],
): BreakEvidence[] {
  const out: BreakEvidence[] = [];
  const outOf: { fact: ExportFact; why: string }[] = [
    ...removed.map((fact) => ({ fact, why: "no longer exported" })),
    ...changed.map((fact) => ({ fact, why: "changed kind" })),
  ];
  if (!outOf.length) return out;
  for (const edge of index.dependents.get(path) ?? []) {
    const file = index.files.get(edge.path);
    if (!file) continue;
    const ref = importOf(file, path);
    if (!ref) continue;
    // null (bindings unknown) counts as a match: the importer brings the module
    // in at runtime, so a removed export is a possible break until proven.
    const matched = outOf.filter(({ fact }) => consumesName(ref, fact.name) !== false);
    if (!matched.length) continue;
    const names = matched.map(({ fact }) => fact.name).join(", ");
    const runtimeMatched = matched.filter(({ fact }) => fact.kind === "value");
    if (runtimeMatched.length && !ref.typeOnly) {
      const precise = runtimeMatched.every(({ fact }) => consumesName(ref, fact.name) !== null);
      const removedNames = runtimeMatched.map(({ fact }) => fact.name);
      if (precise) {
        out.push({
          path: file.path,
          role: file.role,
          importing: path,
          line: ref.line,
          certainty: "certain",
          exports: removedNames,
          note: `imports ${names} from ${path}; ${runtimeMatched[0]!.why}`,
        });
        continue;
      }
      // No import bindings stored (analysis predates named-import capture).
      // Look for real call evidence before falling back to "possible".
      const usage = usageEvidence(index, file, path, removedNames);
      out.push({
        path: file.path,
        role: file.role,
        importing: path,
        line: ref.line,
        certainty: usage.length ? "evidenced" : "possible",
        exports: removedNames,
        ...(usage.length ? { usage } : {}),
        note: usage.length
          ? `calls ${usage[0]!.symbol} which uses ${removedNames.join(", ")} from ${path}; ${runtimeMatched[0]!.why}`
          : `imports ${path} at runtime; ${runtimeMatched[0]!.why}, but this analysis predates named-import capture and no call evidence names the export`,
      });
      continue;
    }
    out.push({
      path: file.path,
      role: file.role,
      importing: path,
      line: ref.line,
      certainty: "type-only",
      exports: matched.map(({ fact }) => fact.name),
      note: ref.typeOnly
        ? `type-only import of ${path}; ${names} ${matched[0]!.why}`
        : `imports ${path} at runtime; only type exports moved (${names})`,
    });
  }
  return out;
}

/** Runs the full gate: diff every change, resolve breakage, verdict with evidence. */
export async function blastRadiusCheck(input: BlastInput): Promise<BlastReport> {
  await loadParser();
  // Without a stored analysis there is no import graph to resolve dependents
  // against — say so honestly instead of pretending there is nothing to check.
  if (!input.analysis) {
    return {
      verdict: "clear",
      reasons: [
        "No stored analysis was provided, so no dependents could be resolved. Run the analysis first for a real verdict.",
      ],
      changes: [],
      breaks: [],
      impact: {
        level: "Low",
        runtimeDependents: 0,
        typeOnlyDependents: 0,
        entrypoints: [],
        tests: [],
      },
      crossRepo: {
        importers: [],
        contractsTouched: 0,
        crossRepoConsumers: [],
        services: [],
        resources: [],
      },
      consequence: input.consequence ?? null,
      verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
      needsReanalysis: true,
      limitations: ["No stored analysis was provided — dependents unresolved."],
    };
  }
  const index = indexAnalysis(input.analysis);
  const limitations = [...input.analysis.limitations];

  const changes: SurfaceDiff[] = [];
  const breaks: BreakEvidence[] = [];
  for (const change of (input.changes ?? []).slice(0, 40)) {
    const diff = await diffChange(change);
    changes.push(diff);
    if (!diff.parsed) {
      limitations.push(`${change.path} was checked without contents — impact only, no export diff.`);
      continue;
    }
    if (!index.files.has(change.path))
      limitations.push(`${change.path} is not in the stored analysis — dependents unresolved.`);
    breaks.push(...breaksFor(index, change.path, diff.removed, diff.changed));
  }

  const briefing = impactBriefing(
    input.analysis,
    input.history,
    (input.changes ?? []).map((c) => c.path),
    { maxItems: 40 },
  );

  // Cross-repo: importers in the team's other repositories, and the contracts
  // (exports/services/resources) whose consumers live outside this repository.
  const importers: { repository: string; path: string }[] = [];
  const services = new Set<string>();
  const resources = new Set<string>();
  const crossRepoConsumers: { contract: string; consumer: string }[] = [];
  const changedPaths = (input.changes ?? []).map((change) => change.path);
  const removedNames = new Set(changes.flatMap((change) => [...change.removed, ...change.changed]).map((fact) => fact.name));
  for (const repo of input.teamRepos ?? []) {
    for (const file of repo.analysis.files ?? []) {
      if (file.imports.some((ref) => ref.target && inScope(ref.target, changedPaths)))
        importers.push({ repository: repo.repository, path: file.path });
      for (const service of file.services ?? []) services.add(service);
      for (const resource of file.resources ?? []) resources.add(resource.id);
    }
    for (const service of repo.analysis.services ?? []) services.add(service.name);
    for (const resource of repo.analysis.resources ?? []) resources.add(resource.name);
    const own = repo.repository;
    for (const file of repo.analysis.files ?? []) {
      for (const ref of file.imports) {
        if (!ref.target || !inScope(ref.target, changedPaths)) continue;
        if (ref.typeOnly) continue;
        if (ref.names && [...removedNames].some((name) => ref.names!.includes(name)))
          crossRepoConsumers.push({
            contract: [...removedNames].find((name) => ref.names!.includes(name))!,
            consumer: `${own}: ${file.path}`,
          });
      }
    }
  }
  const contractsTouched = [...removedNames].length;

  // The verdict is code-first; consequence memory can only escalate it.
  const certain = breaks.filter((item) => item.certainty === "certain");
  const evidenced = breaks.filter((item) => item.certainty === "evidenced");
  const unsure = breaks.filter((item) => item.certainty === "possible");
  const typed = breaks.filter((item) => item.certainty === "type-only");
  const blocking = [...certain, ...evidenced];
  const consequence =
    input.consequence && input.consequence.riskMultiplier >= 1.15 && input.consequence.confidence >= 0.4
      ? input.consequence
      : null;

  const reasons: string[] = [];
  let verdict: GateVerdict = "clear";
  if (blocking.length) verdict = "block";
  else if (
    unsure.length ||
    typed.length ||
    crossRepoConsumers.length ||
    briefing.impact.level === "High" ||
    briefing.impact.level === "Critical" ||
    consequence
  )
    verdict = "warn";

  for (const item of certain.slice(0, 6))
    reasons.push(`BLOCK · ${item.path}:${item.line} ${item.note}`);
  for (const item of evidenced.slice(0, 6))
    reasons.push(`BLOCK · ${item.path}:${item.line} ${item.note} (call evidence, import bindings unknown)`);
  for (const item of unsure.slice(0, 6))
    reasons.push(`WARN · ${item.path}:${item.line} ${item.note}`);
  for (const item of typed.slice(0, 4))
    reasons.push(`WARN · ${item.path}:${item.line} ${item.note}`);
  for (const item of crossRepoConsumers.slice(0, 6))
    reasons.push(`WARN · cross-repo consumer ${item.consumer} imports ${item.contract} from this change`);
  if (!blocking.length && (briefing.impact.level === "High" || briefing.impact.level === "Critical"))
    reasons.push(
      `WARN · blast level ${briefing.impact.level}: ${briefing.impact.runtime_dependents} runtime dependents, ${briefing.impact.entrypoints.length} entrypoint(s).`,
    );
  if (consequence)
    reasons.push(
      `WARN · consequence memory: ${consequence.headline} (risk ×${consequence.riskMultiplier}, confidence ${Math.round(consequence.confidence * 100)}%).`,
    );
  if (!reasons.length)
    reasons.push(
      `CLEAR · no dependent imports or calls a removed or re-shaped export; blast ${briefing.impact.level}.`,
    );

  return {
    verdict,
    reasons,
    changes,
    breaks,
    impact: {
      level: briefing.impact.level,
      runtimeDependents: briefing.impact.runtime_dependents,
      typeOnlyDependents: briefing.impact.type_only_dependents,
      entrypoints: briefing.impact.entrypoints.map((item) => item.path),
      tests: briefing.impact.tests_that_cover_it,
    },
    crossRepo: {
      importers,
      contractsTouched,
      crossRepoConsumers,
      services: [...services].slice(0, 12),
      resources: [...resources].slice(0, 12),
    },
    consequence: consequence ?? null,
    verification: {
      tests: briefing.impact.tests_that_cover_it,
      expectedFailures: blocking.map((item) => `${item.path}:${item.line} (${item.exports.join(", ")})`),
      entrypoints: briefing.impact.entrypoints.map((item) => item.path),
      notChecked: [
        "Napier did not run tests, build or deploy — CI is still authoritative.",
        "Behaviour inside the changed code is out of scope: only the export surface was compared.",
        "Type correctness beyond removed or re-shaped exports was not checked.",
      ],
    },
    needsReanalysis: unsure.length > 0,
    limitations,
  };
}

/** Plain-language summary an agent can quote to the user. */
export function gateSummary(report: BlastReport) {
  if (report.verdict === "block")
    return `Do not commit yet: ${report.reasons[0] ?? "a dependent imports an export this change removes"}`;
  if (report.verdict === "warn") return `Check before committing: ${report.reasons[0] ?? ""}`;
  return "Safe to commit on the graph: no dependent imports or calls a removed or re-shaped export. CI still decides.";
}

/**
 * Narrative analysis for display in UI — explains the blast radius in
 * human-readable terms: what breaks, which importers are affected, what the
 * runtime impact is, what consequence memory holds, and what to do about it.
 *
 * Uses only the stored analysis the report was built from. No AI key, no
 * network — the facts are already computed, this only joins them into prose.
 */
export function blastNarrative(report: BlastReport): string {
  const verdictLabel =
    report.verdict === "block" ? "BLOCK" : report.verdict === "warn" ? "WARN" : "CLEAR";
  const parts: string[] = [`Verdict: ${verdictLabel}.`];

  // Why — the first reason is the strongest one.
  if (report.reasons.length) parts.push(report.reasons[0]!);

  // Which files break, with the export that caused it.
  const certain = report.breaks.filter((item) => item.certainty === "certain");
  if (certain.length) {
    parts.push(
      `This will break ${certain.length} dependent(s): ${certain
        .slice(0, 5)
        .map((item) => `${item.path}${item.line ? `:${item.line}` : ""} (imports ${item.exports.join(", ")})`)
        .join("; ")}${certain.length > 5 ? ` and ${certain.length - 5} more` : ""}.`,
    );
  } else if (report.breaks.length) {
    parts.push(`${report.breaks.length} possible break(s) were found but could not be confirmed.`);
  }

  // Cross-repo consumers the importer's own repo cannot see.
  if (report.crossRepo.crossRepoConsumers.length) {
    parts.push(
      `Linked across ${report.crossRepo.crossRepoConsumers.length} shared contract(s) used by ` +
        `other team repository(ies).`,
    );
  }

  // Runtime and test surface.
  if (report.impact.runtimeDependents > 0) {
    parts.push(
      `${report.impact.runtimeDependents} runtime dependent(s)${report.impact.tests.length ? ` and ${report.impact.tests.length} test(s)` : ""} are in scope.`,
    );
  }

  // Consequence memory — the company's own history on this path.
  if (report.consequence) {
    parts.push(
      `Consequence memory: ${report.consequence.headline} Risk multiplier ×${report.consequence.riskMultiplier}, ` +
        `confidence ${Math.round(report.consequence.confidence * 100)}%.`,
    );
  }

  // What to do about it.
  if (certain.length) {
    parts.push(
      `Fix: keep or re-export ${certain[0]!.exports.join(", ")} from ${certain[0]!.path}${certain[0]!.line ? `:${certain[0]!.line}` : ""} to restore those dependents.`,
    );
  } else if (report.verdict === "block") {
    parts.push("Fix: update every dependent import statement before committing.");
  } else {
    parts.push("No confirmed break was found — CI still decides.");
  }

  // What this check could not see.
  if (report.limitations.length) parts.push(report.limitations[0]!);

  return parts.join("\n\n");
}
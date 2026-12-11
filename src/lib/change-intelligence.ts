import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { COWORK_PILLARS, isSafeCoworkSourcePath, type CoworkPillarId } from "@/lib/cowork";
import { teamImpactForPaths } from "@/lib/team-context";
import { contractBrief, contractImpact, type Contract } from "@/lib/contracts";
import { runVirtualCheck } from "@/lib/virtual-code";

/**
 * Deterministic pre-change review. Uses only evidence from the graph snapshot
 * (compiler analysis, imports, history, issues) and the static code checks — no
 * provider, no API key, no network. The verdict is an evidence-based prediction,
 * never a claim that tests or a production deploy actually ran.
 */

export type PillarCheck = {
  id: CoworkPillarId;
  label: string;
  status: "verified" | "limited" | "missing";
  findings: string[];
};

export type PartHealth = {
  part: string;
  kind: "file" | "module" | "package" | "service" | "resource";
  health: number;
  status: "healthy" | "watch" | "at-risk";
  affected: boolean;
  reason: string;
};

export type SafetyCheck = { label: string; passed: boolean; detail: string };

export type ChangeReview = {
  scope: string;
  path: string;
  prerequisites: PillarCheck[];
  affected: string[];
  parts: PartHealth[];
  checks: SafetyCheck[];
  verdict: "safe" | "risk" | "breaking";
  deployable: boolean;
  score: number;
  reasons: string[];
  limits: string[];
  contracts?: { touched: Contract[]; crossRepo: { contract: string; consumer: string }[] } | undefined;
  simulation?: { commands: string[]; executed: false; note: string } | undefined;
};

export type ChangeInput = {
  code: string;
  node: GraphNode;
  snapshot?: RepositorySnapshot | null | undefined;
  path?: string | undefined;
  related?: GraphNode[] | undefined;
  objective?: string | undefined;
  teamSnapshots?: RepositorySnapshot[] | undefined;
};

type IssueLike = {
  title?: string;
  body?: string;
  state?: string;
  number?: number;
  labels?: unknown[];
};

function clamp(value: number, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function samePath(a: string, b: string) {
  const left = normalize(a);
  const right = normalize(b);
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

function basename(path: string) {
  return normalize(path).split("/").pop() ?? "";
}

function blastPenalty(level: GraphNode["blast"]["level"]) {
  return level === "Critical" ? 20 : level === "High" ? 12 : level === "Moderate" ? 5 : 0;
}

function healthStatus(health: number): PartHealth["status"] {
  return health >= 80 ? "healthy" : health >= 60 ? "watch" : "at-risk";
}

function part(
  name: string,
  kind: PartHealth["kind"],
  health: number,
  reason: string,
  affected = true,
): PartHealth {
  return { part: name, kind, health: clamp(health), status: healthStatus(health), affected, reason };
}

function labelsOf(issue: IssueLike): string[] {
  return (issue.labels ?? [])
    .map((label) =>
      typeof label === "string"
        ? label
        : label && typeof label === "object" && "name" in label
          ? String((label as { name: unknown }).name ?? "")
          : "",
    )
    .filter(Boolean)
    .map((label) => label.toLowerCase());
}

/** Runs the five-pillar pre-flight and produces an explainable change verdict. */
export function reviewChange(input: ChangeInput): ChangeReview {
  const { code, node, snapshot, related = [] } = input;
  const analysis = snapshot?.analysis;
  const history = snapshot?.history;
  const issues = (snapshot?.issues ?? []) as IssueLike[];
  const staticCheck = runVirtualCheck(code, node);
  const errors = staticCheck.findings.filter((finding) => finding.severity === "error");
  const warnings = staticCheck.findings.filter((finding) => finding.severity === "warning");

  const seeds = [
    ...new Set([
      ...(node.analysisRef?.paths ?? []),
      ...(node.detail?.path ? [node.detail.path] : []),
      ...related.flatMap((item) => item.analysisRef?.paths ?? []),
      ...related.flatMap((item) => (item.detail?.path ? [item.detail.path] : [])),
    ]),
  ]
    .map(normalize)
    .filter((path) => path && isSafeCoworkSourcePath(path))
    .slice(0, 14);

  const requested = normalize(input.path ?? "");
  const path =
    requested && isSafeCoworkSourcePath(requested)
      ? requested
      : (seeds[0] ??
        `${node.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.ts`);

  // Dual context: the repository being edited plus the whole team's repos.
  const teamImpact = teamImpactForPaths(input.teamSnapshots ?? [], [...seeds, path]);

  const inScope = (candidate: string) =>
    samePath(candidate, path) || seeds.some((seed) => samePath(candidate, seed));

  // 1. Code analysis (pillar) — what the compiler actually saw.
  const targetFile = analysis?.files.find((file) => inScope(file.path));
  const codeAnalysis: PillarCheck = {
    id: "code_analysis",
    label: "Code Analysis",
    status: analysis ? (targetFile ? "verified" : "limited") : "missing",
    findings: analysis
      ? [
          `Compiler analysis covered ${analysis.stats.analyzedFiles} files / ${analysis.stats.loc.toLocaleString("en-US")} lines.`,
          targetFile
            ? `${targetFile.path}: ${targetFile.role}, ${targetFile.loc} LOC, ${targetFile.exports.length} export(s), ${targetFile.imports.length} import(s).`
            : `${path} is not in the compiler analysis; graph evidence only.`,
          analysis.stats.unresolvedImports
            ? `${analysis.stats.unresolvedImports} unresolved import(s) elsewhere in the repository.`
            : "No unresolved imports reported by the analysis.",
        ]
      : ["No compiler analysis in this snapshot; only graph structure is available."],
  };

  // 2. Architecture (pillar) — boundaries and cycles.
  const cycles = (analysis?.cycles ?? []).filter((cycle) => cycle.some(inScope));
  const boundaryErrors = errors.filter((finding) => finding.id.startsWith("imp-"));
  const architecture: PillarCheck = {
    id: "architecture",
    label: "Architecture",
    status: analysis || node.dependencies.length > 0 || node.dependents.length > 0 ? "verified" : "limited",
    findings: [
      `${node.dependencies.length} declared dependency(ies), ${node.dependents.length} dependents.`,
      `Blast radius ${node.blast.level}: ${node.blast.services} services, ${node.blast.modules} modules, ${node.blast.files} files, ${node.blast.teams} teams.`,
      cycles.length
        ? `${cycles.length} dependency cycle(s) touch this scope.`
        : "No dependency cycle touches this scope.",
    ],
  };

  // 3. Impact (pillar) — who imports this file and what fans out from it.
  const importers = (analysis?.files ?? []).filter((file) =>
    file.imports.some((ref) => ref.target && inScope(ref.target)),
  );
  const impact: PillarCheck = {
    id: "impact",
    label: "Impact",
    status: analysis ? "verified" : "limited",
    findings: [
      `${importers.length} file(s) import this scope directly.`,
      ...importers.slice(0, 4).map((file) => `  ${file.path}`),
      `${node.blast.services} downstream service(s) and ${node.blast.modules} module(s) are connected to this node.`,
    ],
  };

  // 4. History (pillar) — commits and PRs that touched this scope.
  const commits = (history?.commits ?? []).filter((commit) => commit.files.some(inScope));
  const pullRequests = (history?.pullRequests ?? []).filter((pull) => pull.files.some(inScope));
  const historyCheck: PillarCheck = {
    id: "history",
    label: "History",
    status: history ? "verified" : "missing",
    findings: history
      ? [
          `${commits.length} commit(s) and ${pullRequests.length} pull request(s) touched this scope.`,
          ...commits.slice(0, 2).map((commit) => `  ${commit.message.slice(0, 100)}`),
        ]
      : ["No commit history is attached to this snapshot."],
  };

  // 5. Memory (pillar) — recorded incidents pointing at this scope.
  const fileBase = basename(path).toLowerCase();
  const linkedIssues = issues.filter((issue) => {
    const text = `${issue.title ?? ""} ${issue.body ?? ""}`.toLowerCase();
    return (
      (fileBase.length > 3 && text.includes(fileBase)) ||
      seeds.some((seed) => {
        const seedBase = basename(seed).toLowerCase();
        return seedBase.length > 3 && text.includes(seedBase);
      })
    );
  });
  const highSeverityIssues = linkedIssues.filter((issue) => {
    const labels = labelsOf(issue);
    return ["critical", "sev1", "p0", "high", "blocker", "production"].some((tag) =>
      labels.some((label) => label.includes(tag)),
    );
  });
  const memory: PillarCheck = {
    id: "memory",
    label: "Memory",
    status: issues.length ? "verified" : "limited",
    findings: [
      `${linkedIssues.length} recorded issue(s) point at this scope.`,
      ...linkedIssues
        .slice(0, 3)
        .map((issue) => `  #${issue.number ?? "?"} ${(issue.title ?? "").slice(0, 100)}`),
      linkedIssues.length === 0 ? "No prior incident is linked to this path." : "",
    ].filter(Boolean),
  };

  // Per-part health: every affected part gets an explainable score.
  const parts: PartHealth[] = [
    part(
      path,
      "file",
      100 -
        errors.length * 25 -
        warnings.length * 7 -
        linkedIssues.length * 8 -
        Math.min(10, commits.length * 2) -
        blastPenalty(node.blast.level),
      `${errors.length} blocking and ${warnings.length} advisory finding(s); ${linkedIssues.length} linked issue(s); ${commits.length} prior commit(s).`,
    ),
  ];
  for (const file of importers.slice(0, 5)) {
    parts.push(
      part(
        file.path,
        "file",
        88 - importers.length * 3 - cycles.length * 5 - blastPenalty(node.blast.level),
        `Imports the changed scope directly; ${file.imports.length} import(s) of its own.`,
      ),
    );
  }
  for (const dependent of node.dependents.slice(0, 5)) {
    parts.push(
      part(
        dependent,
        "module",
        90 - blastPenalty(node.blast.level) * 2 - (node.blast.modules > 5 ? 8 : 0),
        `Declared dependent of ${node.label}; inherits this change's compatibility risk.`,
      ),
    );
  }
  for (const pkg of (analysis?.packages ?? []).slice(0, 4)) {
    const dir = normalize(pkg.dir).replace(/\/$/, "");
    if (!dir || path.startsWith(`${dir}/`)) {
      parts.push(
        part(
          `${pkg.name} (package)`,
          "package",
          92 - cycles.length * 10,
          `Owning package${cycles.length ? `; ${cycles.length} cycle(s) in scope` : " with no cycle in scope"}.`,
        ),
      );
    }
  }
  for (const service of (analysis?.services ?? []).slice(0, 5)) {
    if (service.files.some(inScope)) {
      parts.push(
        part(
          service.name,
          "service",
          90 - service.files.length - blastPenalty(node.blast.level),
          `${service.category} service used by ${service.files.length} file(s) in this scope.`,
        ),
      );
    }
  }
  for (const resource of (analysis?.resources ?? []).slice(0, 5)) {
    if (resource.uses.some((use) => inScope(use.path))) {
      parts.push(
        part(
          resource.name,
          "resource",
          90 - resource.uses.length * 2,
          `${resource.kind} owned by ${resource.service}; ${resource.uses.length} use(s) in scope.`,
        ),
      );
    }
  }

  for (const importer of teamImpact.importers.slice(0, 6)) {
    parts.push(
      part(
        `${importer.repository}: ${importer.path}`,
        "file",
        78 - teamImpact.importers.length * 2,
        `Another repository in the team imports this scope directly; a change here can break that repository.`,
      ),
    );
  }
  for (const service of teamImpact.services.slice(0, 4)) {
    parts.push(part(`${service} (team service)`, "service", 88, "Shared across the connected team repositories."));
  }

  // Contract registry: interfaces this change touches and who consumes them.
  const contractResult = contractImpact(
    [snapshot, ...(input.teamSnapshots ?? [])].filter(
      (item): item is RepositorySnapshot => Boolean(item),
    ),
    [...seeds, path],
    snapshot?.repository?.full_name,
  );
  const validationCommands = Array.isArray(snapshot?.validation_profile?.commands)
    ? (snapshot!.validation_profile!.commands as unknown[]).filter(
        (command): command is string => typeof command === "string",
      )
    : [];

  const checks: SafetyCheck[] = [
    {
      label: "Dependencies checked before writing",
      passed: Boolean(analysis || node.dependencies.length > 0 || node.analysisRef),
      detail: `${node.dependencies.length} declared dependency(ies); ${analysis ? "compiler import graph available" : "graph-only import evidence"}.`,
    },
    {
      label: "Architecture boundaries respected",
      passed: boundaryErrors.length === 0 && cycles.length === 0,
      detail: boundaryErrors.length
        ? `${boundaryErrors.length} import(s) cross the boundary of ${node.label}.`
        : cycles.length
          ? `${cycles.length} dependency cycle(s) in scope.`
          : "No cross-boundary import or cycle matched.",
    },
    {
      label: "Blast radius and impact contained",
      passed:
        node.blast.level !== "Critical" &&
        importers.length <= 12 &&
        !parts.some((item) => item.health < 40),
      detail: `${importers.length} direct importer(s); blast ${node.blast.level}; lowest part health ${Math.min(...parts.map((item) => item.health))}/100.`,
    },
    {
      label: "Contract boundaries reviewed",
      passed: contractResult.crossRepo.length <= 2,
      detail: contractResult.touched.length
        ? `${contractResult.touched.length} contract(s) touched; ${contractResult.crossRepo.length} cross-repo consumer(s).`
        : "No registered contract is touched by this change.",
    },
    {
      label: "Team blast radius understood",
      passed: teamImpact.importers.length <= 4,
      detail: input.teamSnapshots?.length
        ? `${input.teamSnapshots.length} team repo(s) checked; ${teamImpact.importers.length} cross-repo importer(s), ${teamImpact.services.length} shared service(s).`
        : "No team context connected — only this repository was checked.",
    },
    {
      label: "History reviewed",
      passed: Boolean(history),
      detail: history
        ? `${commits.length} commit(s), ${pullRequests.length} PR(s), ${linkedIssues.length} linked issue(s) reviewed.`
        : "No history evidence is attached to this snapshot.",
    },
    {
      label: "Static code safety",
      passed: errors.length === 0,
      detail: errors.length
        ? errors.map((finding) => `line ${finding.line}: ${finding.title}`).join("; ")
        : warnings.length
          ? `No blocking error; ${warnings.length} advisory finding(s).`
          : "No structural error matched.",
    },
  ];

  const reasons: string[] = [];
  for (const item of checks) if (!item.passed) reasons.push(`${item.label}: ${item.detail}`);
  for (const finding of errors) reasons.push(`Line ${finding.line}: ${finding.title} — ${finding.why}`);
  for (const finding of warnings)
    reasons.push(`Line ${finding.line}: ${finding.title} (advisory) — ${finding.why}`);
  for (const issue of highSeverityIssues)
    reasons.push(`Production-severity issue #${issue.number ?? "?"}: ${issue.title ?? ""}`);
  for (const importer of teamImpact.importers.slice(0, 5))
    reasons.push(
      `Cross-repo impact: ${importer.repository} imports ${importer.path}; include that repository in your tests.`,
    );

  for (const consumer of contractResult.crossRepo.slice(0, 5))
    reasons.push(`Contract ${consumer.contract} is consumed by ${consumer.consumer}.`);

  const lowest = Math.min(...parts.map((item) => item.health));
  const breaking =
    boundaryErrors.length > 0 ||
    errors.length > 0 ||
    highSeverityIssues.length > 0 ||
    parts[0]!.health < 45 ||
    lowest < 35;
  const risk =
    !breaking &&
    (warnings.length > 0 ||
      node.blast.level === "High" ||
      checks.some((item) => !item.passed) ||
      parts[0]!.health < 75);
  const verdict = breaking ? "breaking" : risk ? "risk" : "safe";

  const score = clamp(
    parts.reduce((sum, item) => sum + item.health, 0) / parts.length -
      errors.length * 5 -
      warnings.length * 2,
  );

  return {
    scope: node.label,
    path,
    prerequisites: COWORK_PILLARS.map((pillar) => ({
      id: pillar.id,
      label: pillar.label,
      status:
        pillar.id === "code_analysis"
          ? codeAnalysis.status
          : pillar.id === "architecture"
            ? architecture.status
            : pillar.id === "impact"
              ? impact.status
              : pillar.id === "history"
                ? historyCheck.status
                : memory.status,
      findings:
        pillar.id === "code_analysis"
          ? codeAnalysis.findings
          : pillar.id === "architecture"
            ? architecture.findings
            : pillar.id === "impact"
              ? impact.findings
              : pillar.id === "history"
                ? historyCheck.findings
                : memory.findings,
    })),
    affected: parts.filter((item) => item.affected).map((item) => item.part),
    parts,
    checks,
    verdict,
    deployable: verdict === "safe",
    score,
    reasons,
    contracts: contractResult.touched.length
      ? { touched: contractResult.touched, crossRepo: contractResult.crossRepo }
      : undefined,
    simulation: {
      commands: validationCommands,
      executed: false as const,
      note: validationCommands.length
        ? "Derived from the repository's validation profile. Napier does not execute tests; repository CI is authoritative."
        : "No validation command is configured in the saved repository profile.",
    },
    limits: [
      "Evidence-based prediction from the graph snapshot and static checks only — Napier did not compile, test, or deploy this code.",
      "Repository CI is authoritative: run its tests before merging the produced pull request.",
      ...(analysis?.limitations ?? []).slice(0, 2),
    ],
  };
}

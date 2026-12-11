/**
 * Issue intelligence — the Rust `napier-issues` worker client.
 *
 * The Issue panel's four views (Open, Blast Risk, Silent Drift,
 * Ready & Blocked) are classified by a standalone Rust worker
 * (napier-worker/, Option 2 deployment): petgraph blast walks, Tarjan SCC
 * drift detection and the 4-gate resolution orchestrator. This module only
 * builds the request from the stored analysis and calls it — it never
 * computes blast or drift numbers itself, and a failed call surfaces as a
 * visible error in the panel rather than invented fallback data.
 */

import type { GraphNode } from "@/lib/graph-data";
import { nodePaths } from "@/lib/node-evidence";
import type { RepositorySnapshot } from "@/lib/repository-graph";

/** Deployed Rust issue worker. Override at build time for other stages. */
export const ISSUES_WORKER_URL: string =
  ((import.meta.env?.["VITE_NAPIER_ISSUES_WORKER_URL"] as string | undefined) ?? "").replace(
    /\/$/,
    "",
  ) || "https://napier-issues.shuzalniraula.workers.dev";

export type IssueTabId = "open" | "blast" | "drift" | "ready";

export const ISSUE_TABS: Array<{ id: IssueTabId; label: string; description: string }> = [
  {
    id: "open",
    label: "Open",
    description:
      "Problems already reported — open GitHub issues and traced problems for this area.",
  },
  {
    id: "blast",
    label: "Blast Risk",
    description:
      "What hasn't crashed yet, but will break next because an upstream dependency or contract changed.",
  },
  {
    id: "drift",
    label: "Silent Drift",
    description:
      "Code that runs with 200 OK (no crash), but is quietly degrading — slowing down, leaking memory, or breaking architectural rules.",
  },
  {
    id: "ready",
    label: "Ready & Blocked",
    description:
      "Ready (verified fix waiting for 1-click merge) vs. Blocked (needs a human architectural decision).",
  },
];

/* ---------------- wire types (mirror napier-core serde) ---------------- */

export interface BlastAffectedNode {
  filePath: string;
  symbol?: string;
  hopDistance: number;
  breakageReason: string;
  confidence: number;
  via?: string;
}

export interface BlastReport {
  originCommit?: string;
  originFile: string;
  originSymbol: string;
  changeType: string;
  affectedNodes: BlastAffectedNode[];
  totalImpactedFiles: number;
}

export interface DriftReport {
  driftType: string;
  file: string;
  baselineValue?: number;
  currentValue: number;
  violatedRuleId: string;
  bisectFirstBadCommit?: string;
  detail: string;
}

export interface VerificationProof {
  typecheckOrBuildPassed: boolean;
  testsPassed: boolean;
  downstreamBlastClear: boolean;
  zeroNewDrift: boolean;
}

export interface BlockerOption {
  id: string;
  label: string;
  impactSummary: string;
}

export interface BlockerDecision {
  blockerType: string;
  summary: string;
  options: BlockerOption[];
  downstreamImpactedFiles: number;
}

export interface ResolutionOutcome {
  state: string;
  verifiedPatchDiff?: string;
  verificationProof?: VerificationProof;
  blocker?: BlockerDecision;
}

export interface IntelligenceIssue {
  id: string;
  title: string;
  category: string;
  file?: string;
  symbol?: string;
  severity: string;
  evidence: string;
  blast?: BlastReport;
  drift?: DriftReport;
  resolution?: ResolutionOutcome;
}

export interface ClassifyResponse {
  repository: string;
  generatedAt: string;
  open: IntelligenceIssue[];
  blastRisk: IntelligenceIssue[];
  silentDrift: IntelligenceIssue[];
  ready: IntelligenceIssue[];
  blocked: IntelligenceIssue[];
  engine: {
    files: number;
    edges: number;
    blastGroups: number;
    driftFindings: number;
    routedReady: number;
    routedBlocked: number;
    treeSitterSourceScan: boolean;
    limitations: string[];
  };
}

/* ---------------- request building ---------------- */

export type OpenIssueForClassify = {
  id: string;
  title: string;
  file?: string;
  symbol?: string;
  severity: string;
  evidence: string;
};

/**
 * Architectural layer for a stored file role. Only roles with an honest
 * layer mapping produce one; everything else stays unlayered and the
 * boundary rules skip it instead of guessing.
 */
export function layerForRole(role: string | undefined): string | undefined {
  switch (role) {
    case "component":
    case "hook":
    case "route":
    case "api":
      return "ui";
    case "lib":
      return "service";
    case "server":
      return "repo";
    default:
      return undefined;
  }
}

const ORDERED_LAYERS = ["ui", "service", "repo", "db"] as const;

function changeTypeFor(file: string, symbol: string, envVars: string[]): string {
  if (file.includes("/migrations/") || file.endsWith(".sql")) return "schema_migration";
  if (envVars.includes(symbol)) return "env_var";
  return "signature_change";
}

export type SourceForClassify = { path: string; language: string; content: string };

/**
 * The files the blast walk seeds from: open-issue files plus the inspected
 * node's own paths, restricted to analyzed files, capped at 20. Exported
 * so the panel can fetch exactly these files' sources for the
 * tree-sitter scan without duplicating the selection logic.
 */
export function classifySeedPaths(input: {
  snapshot: RepositorySnapshot;
  node: GraphNode;
  openIssues: Array<{ file?: string }>;
}): string[] {
  const analysis = input.snapshot.analysis;
  if (!analysis?.files?.length) return [];
  const have = new Set(analysis.files.map((file) => file.path));
  const candidates = [
    ...input.openIssues.flatMap((issue) => (issue.file ? [issue.file] : [])),
    ...nodePaths(input.node),
  ];
  return [...new Set(candidates)].filter((path) => have.has(path)).slice(0, 20);
}

export type CandidateForClassify = {
  issueId: string;
  verifiedPatchDiff: string;
  verificationProof: VerificationProof;
};

export function buildClassifyRequest(input: {
  repository: string;
  snapshot: RepositorySnapshot;
  node: GraphNode;
  openIssues: OpenIssueForClassify[];
  sources?: SourceForClassify[];
  candidates?: CandidateForClassify[];
}): Record<string, unknown> | null {
  const analysis = input.snapshot.analysis;
  if (!analysis?.files?.length) return null;

  const files = analysis.files.map((file) => ({
    path: file.path,
    ...(layerForRole(file.role) ? { layer: layerForRole(file.role) } : {}),
    role: file.role,
    importedSymbols: file.imports.flatMap((ref) => ref.names ?? []),
  }));

  const edgeKeys = new Set<string>();
  const edges: Array<{ from: string; to: string }> = [];
  for (const file of analysis.files) {
    for (const ref of file.imports) {
      if (ref.kind !== "internal" || !ref.target) continue;
      const key = `${file.path}->${ref.target}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({ from: file.path, to: ref.target });
    }
  }

  const byPath = new Map(analysis.files.map((file) => [file.path, file]));
  const seedFiles = classifySeedPaths(input);

  const changedSymbols = seedFiles.flatMap((path) => {
    const file = byPath.get(path)!;
    const symbols = file.exports.length
      ? file.exports.slice(0, 5)
      : [
          path
            .split("/")
            .pop()
            ?.replace(/\.[^.]+$/, "") || path,
        ];
    return symbols.map((symbol) => ({
      file: path,
      symbol,
      changeType: changeTypeFor(path, symbol, file.envVars),
    }));
  });

  const originCommit = (input.snapshot.history?.commits ?? []).find((commit) =>
    commit.files.some((file) => seedFiles.includes(file)),
  )?.sha;

  return {
    repository: input.repository,
    files,
    edges,
    changedSymbols,
    ...(originCommit ? { originCommit } : {}),
    maxHops: 5,
    orderedLayers: [...ORDERED_LAYERS],
    baselineEdges: [],
    baselineFanout: [],
    sources: input.sources ?? [],
    openIssues: input.openIssues,
    candidates: input.candidates ?? [],
  };
}

export async function classifyIssues(
  request: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ClassifyResponse> {
  const response = await fetch(`${ISSUES_WORKER_URL}/classify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`Rust issue engine returned HTTP ${response.status}`);
  }
  return (await response.json()) as ClassifyResponse;
}

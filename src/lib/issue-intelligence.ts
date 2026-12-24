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
import { sanitizeUnicode } from "@/lib/unicode";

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
      "problems people already reported for this code — GitHub issues you can open right here.",
  },
  {
    id: "blast",
    label: "Blast Risk",
    description: "what breaks next — the files that use changed code and could break with it.",
  },
  {
    id: "drift",
    label: "Silent Drift",
    description:
      "code that still runs, but is quietly getting worse — slower, leakier, or breaking the rules.",
  },
  {
    id: "ready",
    label: "Ready & Blocked",
    description:
      "fixes that are checked and safe to merge, plus issues that need your decision first.",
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

/* ---------------- issue depth (Rust-computed) ---------------- */

export interface IssueDepthWire {
  areas: Array<{ area: string; files: string[] }>;
  failure: {
    evidence: string;
    paths: string[];
    incidents: string[];
    recurrences: number;
  };
  dependencies: {
    direct: Array<{ path: string; role: string; line: number }>;
    count: number;
    tests: string[];
    services: string[];
    entrypoints: string[];
    cycles: string[][];
    transitive: Array<{ path: string; via: string }>;
  };
  logic: string;
  history: Array<{ sha: string; message: string; date: string; url?: string }>;
  pullRequests: Array<{
    number: number;
    title: string;
    state: string;
    mergedAt: string | null;
    url?: string;
  }>;
  legacy: {
    firstSeen: string | null;
    commitsTouching: number;
    coChanged: Array<{ path: string; count: number }>;
  };
  architecture: Array<{ path: string; layer: string | null }>;
  organization: {
    repositories: Array<{ repository: string; importers: string[]; services: string[] }>;
    totalImporters: number;
  };
  status: { level: string; teams: number; services: number };
}

export interface DepthResponseWire {
  repository: string;
  generatedAt: string;
  depths: Array<{ issueId: string; depth: IssueDepthWire }>;
  limitations: string[];
  /** Which backend actually ran: Go→Rust on Fly, or Rust/WASM on Cloudflare. */
  backend?: string;
}

type DepthEdgeLike = { from?: string; to?: string; kind?: string };

function depthEdges(edges: Array<DepthEdgeLike> | undefined) {
  return (edges ?? [])
    .filter((e) => typeof e.from === "string" && typeof e.to === "string")
    .map((e) => ({
      from: sanitizeUnicode(e.from as string),
      to: sanitizeUnicode(e.to as string),
      kind: sanitizeUnicode(e.kind ?? "internal"),
    }));
}

/**
 * Builds the depth request from the stored snapshot. Returns null when
 * the snapshot carries no analysis — depth then honestly does not exist
 * (demo/no-analysis rows stay plain text, never dressed up).
 */
export function buildDepthRequest(input: {
  repository: string;
  snapshot: RepositorySnapshot;
  node: GraphNode;
  openIssues: Array<{
    id: string;
    title: string;
    area?: string;
    evidence: string;
    likelyFiles?: string[];
  }>;
  teamSnapshots?: RepositorySnapshot[];
}): Record<string, unknown> | null {
  const analysis = input.snapshot.analysis;
  if (!analysis?.files?.length) return null;
  const clean = sanitizeUnicode;
  const cleanList = (values: string[] | undefined) => (values ?? []).map(clean);
  const serviceName = (s: unknown): string => {
    const rec = s as { name?: unknown; id?: unknown };
    return clean(typeof rec.name === "string" ? rec.name : String(rec.id ?? ""));
  };
  // Prefilter to the exact subgraph the Rust engine reads for these
  // issues. The unfiltered request (every file, edge, commit, PR and
  // closed-issue body in the snapshot) made the WASM worker exceed the
  // Free-plan 10ms CPU limit on real repositories: serde parsing alone
  // ate the budget before any depth math ran. Each filter below mirrors
  // a filter inside compute_depths, so results are identical:
  //  - commits/PRs: only those touching a likely file are ever read
  //  - closed snapshot issues: only closed records mentioning a likely
  //    path can become incident recurrences (their bodies are the
  //    largest single payload chunk)
  //  - edges: direct importers are edges INTO likely files; the
  //    transitive hop reads edges INTO those direct importers
  //  - analyzed files: role lookups happen only for likely files and
  //    their direct importers
  //  - team edges: only edges suffix-matching a likely path can hit
  const likelyFiles = [...new Set(input.openIssues.flatMap((i) => cleanList(i.likelyFiles)))];
  const likelySet = new Set(likelyFiles);
  const graphEdges = depthEdges(
    input.snapshot.dependency_graph?.edges as Array<DepthEdgeLike> | undefined,
  );
  // Snapshots ingested without a dependency graph would otherwise give the
  // engine no edges at all — zero importers, cycles and transitive files
  // for every issue, even though the analysis itself knows every import.
  // Derive the same edges from the analyzed files' imports in that case.
  const allEdges =
    graphEdges.length > 0
      ? graphEdges
      : depthEdges(
          analysis.files.flatMap((file) =>
            file.imports
              .filter((ref) => ref.kind === "internal" && ref.target)
              .map((ref) => ({ from: file.path, to: ref.target as string, kind: "internal" })),
          ),
        );
  const directImporters = new Set(
    allEdges.filter((e) => e.to && likelySet.has(e.to)).map((e) => e.from),
  );
  const relevantEdges = allEdges.filter(
    (e) => e.to && (likelySet.has(e.to) || directImporters.has(e.to)),
  );
  const relevantPaths = new Set([...likelySet, ...directImporters]);
  const touchesLikely = (files: string[]) => files.some((f) => likelySet.has(f));
  return {
    // Every string crossing into a Rust schema is sanitized: serde_json
    // rejects lone UTF-16 surrogates that JSON.stringify would emit for
    // emoji sliced mid-pair by a GitHub preview.
    repository: clean(input.repository),
    nodeLabel: clean(input.node.label),
    ...(input.node.detail?.path ? { nodePath: clean(input.node.detail.path) } : {}),
    nodeBlastLevel: clean(input.node.blast.level),
    nodeBlastTeams: input.node.blast.teams,
    nodeBlastServices: input.node.blast.services,
    analyzedFiles: analysis.files
      .filter((f) => relevantPaths.has(clean(f.path)))
      .map((f) => ({
        path: clean(f.path),
        role: clean(f.role),
        imports: f.imports.map((r) => ({
          target: r.target ? clean(r.target) : null,
          kind: clean(r.kind),
          names: cleanList(r.names),
        })),
        services: cleanList(f.services),
      })),
    servicesCatalog: analysis.services
      .filter((s) => cleanList(s.files).some((f) => likelySet.has(f)))
      .map((s) => ({
        name: serviceName(s),
        files: cleanList(s.files),
      })),
    cycles: analysis.cycles.map((cycle) => cleanList(cycle)),
    dependencyEdges: relevantEdges,
    historyCommits: (input.snapshot.history?.commits ?? [])
      .map((c) => ({
        sha: clean(c.sha),
        message: clean(c.message),
        date: clean(c.date),
        files: cleanList(c.files),
        ...(c.url ? { url: clean(c.url) } : {}),
      }))
      .filter((c) => touchesLikely(c.files)),
    historyPrs: (input.snapshot.history?.pullRequests ?? [])
      .map((pr) => ({
        number: pr.number,
        title: clean(pr.title),
        state: clean(pr.state),
        mergedAt: pr.mergedAt ? clean(pr.mergedAt) : null,
        files: cleanList(pr.files),
        closes: pr.closes,
      }))
      .filter((pr) => touchesLikely(pr.files)),
    snapshotIssues: (input.snapshot.issues ?? [])
      .map((r) => ({
        title: clean(String(r["title"] ?? "")),
        body: clean(String(r["body"] ?? "")),
        state: clean(String(r["state"] ?? "")),
      }))
      .filter(
        (r) =>
          r.state.toLowerCase() === "closed" &&
          likelyFiles.some((p) => `${r.title} ${r.body}`.toLowerCase().includes(p.toLowerCase())),
      ),
    teamRepositories: (input.teamSnapshots ?? []).map((s) => ({
      fullName: clean(s.repository?.full_name ?? ""),
      edges: depthEdges(s.dependency_graph?.edges as Array<DepthEdgeLike> | undefined).filter(
        (e) => {
          const to = e.to ?? "";
          return likelyFiles.some((p) => to.endsWith(p) || p.endsWith(to));
        },
      ),
      serviceNames: (s.analysis?.services ?? []).map(serviceName).filter(Boolean),
    })),
    openIssues: input.openIssues.map((i) => ({
      id: clean(i.id),
      title: clean(i.title),
      area: clean(i.area ?? ""),
      evidence: clean(i.evidence),
      body: "",
      likelyFiles: cleanList(i.likelyFiles),
    })),
  };
}

/**
 * Builds the closed-issue dossier request from stored GitHub data.
 * Returns null when no analysis exists — a closed ticket without a code
 * graph has no depth to show, and we say so instead of dressing it up.
 */
export function buildClosedRequest(input: {
  repository: string;
  snapshot: RepositorySnapshot;
  node: GraphNode;
  openIssues: Array<{
    id: string;
    title: string;
    evidence: string;
    likelyFiles?: string[];
  }>;
  teamSnapshots?: RepositorySnapshot[];
}): Record<string, unknown> | null {
  const analysis = input.snapshot.analysis;
  if (!analysis?.files?.length) return null;
  const clean = sanitizeUnicode;
  const cleanList = (values: string[] | undefined) => (values ?? []).map(clean);
  const serviceName = (s: unknown): string => {
    const rec = s as { name?: unknown; id?: unknown };
    return clean(typeof rec.name === "string" ? rec.name : String(rec.id ?? ""));
  };
  const labelNames = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    return value
      .map((label) => {
        if (typeof label === "string") return clean(label);
        const record = label as { name?: unknown };
        return typeof record?.name === "string" ? clean(record.name) : "";
      })
      .filter(Boolean);
  };
  const closedIssues = (input.snapshot.issues ?? []).map((record, index) => {
    const rawNumber = Number(record["number"] ?? record["id"] ?? 0);
    const str = (key: string) => {
      const value = record[key];
      return typeof value === "string" ? clean(value) : "";
    };
    return {
      id: String(record["id"] ?? record["number"] ?? index + 1),
      number: Number.isFinite(rawNumber) && rawNumber > 0 ? rawNumber : index + 1,
      title: str("title") || `Issue ${index + 1}`,
      body: str("body"),
      labels: labelNames(record["labels"]),
      createdAt: str("created_at"),
      closedAt: str("closed_at"),
      likelyFiles: [] as string[],
    };
  });

  const closedWithState = (input.snapshot.issues ?? []).reduce<
    Array<(typeof closedIssues)[number]>
  >((acc, record, index) => {
    if (String(record["state"] ?? "").toLowerCase() !== "closed") return acc;
    const match = closedIssues[index];
    if (match) acc.push(match);
    return acc;
  }, []);

  return {
    repository: clean(input.repository),
    analyzedFiles: analysis.files.map((f) => ({
      path: clean(f.path),
      role: clean(f.role),
      imports: f.imports.map((r) => ({
        target: r.target ? clean(r.target) : null,
        kind: clean(r.kind),
        names: cleanList(r.names),
      })),
      services: cleanList(f.services),
    })),
    dependencyEdges: depthEdges(
      input.snapshot.dependency_graph?.edges as Array<DepthEdgeLike> | undefined,
    ),
    historyCommits: (input.snapshot.history?.commits ?? []).map((c) => ({
      sha: clean(c.sha),
      message: clean(c.message),
      date: clean(c.date),
      files: cleanList(c.files),
      ...(c.url ? { url: clean(c.url) } : {}),
    })),
    historyPrs: (input.snapshot.history?.pullRequests ?? []).map((pr) => ({
      number: pr.number,
      title: clean(pr.title),
      state: clean(pr.state),
      mergedAt: pr.mergedAt ? clean(pr.mergedAt) : null,
      files: cleanList(pr.files),
      closes: pr.closes,
    })),
    closedIssues: closedWithState.map((issue) => ({
      ...issue,
      createdAt: issue.createdAt || null,
      closedAt: issue.closedAt || null,
    })),
    openIssues: input.openIssues.map((i) => ({
      id: clean(i.id),
      title: clean(i.title),
      evidence: clean(i.evidence),
      likelyFiles: cleanList(i.likelyFiles),
    })),
    teamRepositories: (input.teamSnapshots ?? []).map((s) => ({
      fullName: clean(s.repository?.full_name ?? ""),
      edges: depthEdges(s.dependency_graph?.edges as Array<DepthEdgeLike> | undefined),
      serviceNames: (s.analysis?.services ?? []).map(serviceName).filter(Boolean),
    })),
  };
}

/* ---------------- closed-issue intelligence (Rust-computed) ---------------- */

export interface ClosedIssueWire {
  id: string;
  number: number;
  title: string;
  classification: "recurred" | "fix_linked" | "commit_only" | "unlinked";
  classificationReason: string;
  failure: {
    evidence: string;
    labels: string[];
    createdAt?: string;
    closedAt?: string;
    rootCauseCandidates: string[];
  };
  paths: string[];
  architecture: Array<{ path: string; layer: string | null }>;
  fix: {
    linkedPrs: Array<{
      number: number;
      title: string;
      state: string;
      mergedAt: string | null;
      url: string;
      explicitlyCloses: boolean;
    }>;
    touchingCommits: Array<{
      sha: string;
      message: string;
      date: string;
      url?: string;
      afterIssueCreated: boolean;
      beforeIssueClosed: boolean;
    }>;
    hasMergedFix: boolean;
    hasCommitAfterCreation: boolean;
  };
  recurrence: {
    laterClosed: Array<{ id: string; title: string; at: string; kind: string }>;
    stillOpen: Array<{ id: string; title: string; at: string; kind: string }>;
    total: number;
  };
  legacy: {
    firstSeen: string | null;
    commitsTouching: number;
    coChanged: Array<{ path: string; count: number }>;
  };
  dependencies: {
    directImporters: string[];
    transitive: Array<{ path: string; via: string }>;
    cycles: string[][];
    entrypoints: string[];
    tests: string[];
    services: string[];
  };
  organization: {
    repositories: Array<{ repository: string; importers: string[]; services: string[] }>;
    totalImporters: number;
  };
  outcome: {
    ciVerified: boolean;
    verificationNote: string;
    guardLesson: string;
  };
}

export interface ClosedResponseWire {
  repository: string;
  generatedAt: string;
  dossiers: ClosedIssueWire[];
  limitations: string[];
  backend?: string;
}

// Depth/closed call the Rust worker DIRECTLY from the browser (like
// classify below), not via the main-worker's /api/issues/* proxies: on
// the Free plan the 10ms CPU budget is shared across the whole
// invocation chain, and the proxy's body copies + JSON parse/serialize
// on multi-MB payloads pushed real requests over "Worker exceeded CPU
// time limit" even when the Rust worker itself succeeded. Direct calls
// spend the budget only on parse + compute in the Rust worker. The
// proxy routes remain for non-browser callers.
export async function fetchClosed(
  request: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ClosedResponseWire> {
  const response = await fetch(`${ISSUES_WORKER_URL}/closed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const detail = payload
      ? Object.entries(payload)
          .filter(([key]) => key !== "error")
          .map(([key, value]) => `${key}: ${String(value)}`)
          .join(" · ")
      : "";
    const message =
      typeof payload?.["error"] === "string"
        ? payload["error"]
        : `Closed-issue engine returned HTTP ${response.status}`;
    throw new Error(detail ? `${message} — ${detail}` : message);
  }
  const payload = (await response.json()) as ClosedResponseWire;
  return {
    ...payload,
    backend: response.headers.get("x-closed-backend") ?? payload.backend ?? "rust",
  };
}

/**
 * The sub-request for ONE issue: the same exact-preserving filters as
 * buildDepthRequest, applied per issue. One issue per Rust invocation is
 * what keeps each call inside the Free-plan 10ms CPU budget — measured
 * live: a 785KB payload carrying 43 issues (even split to 1 issue with
 * the union payload) exceeds it (Cloudflare error 1102), while the
 * per-issue filtered payload (~28KB) returns 200 consistently.
 */
export function depthRequestForIssue(
  request: Record<string, unknown>,
  issue: Record<string, unknown>,
): Record<string, unknown> {
  const likely = [
    ...new Set(
      (Array.isArray(issue["likelyFiles"]) ? issue["likelyFiles"] : []).filter(
        (f): f is string => typeof f === "string",
      ),
    ),
  ];
  const likelySet = new Set(likely);
  const edges = (Array.isArray(request["dependencyEdges"]) ? request["dependencyEdges"] : []) as Array<
    Record<string, unknown>
  >;
  const directImporters = new Set(
    edges.filter((e) => typeof e["to"] === "string" && likelySet.has(e["to"])).map((e) => e["from"]),
  );
  const relevantPaths = new Set<string | unknown>([...likelySet, ...directImporters]);
  const touchesLikely = (files: unknown) =>
    Array.isArray(files) && files.some((f) => typeof f === "string" && likelySet.has(f));

  const analyzedFiles = (
    Array.isArray(request["analyzedFiles"]) ? request["analyzedFiles"] : []
  ).filter(
    (f) =>
      f &&
      typeof f === "object" &&
      relevantPaths.has((f as Record<string, unknown>)["path"]),
  );
  const servicesCatalog = (
    Array.isArray(request["servicesCatalog"]) ? request["servicesCatalog"] : []
  ).filter((s) => {
    const files = (s as Record<string, unknown>)?.["files"];
    return Array.isArray(files) && files.some((f) => typeof f === "string" && likelySet.has(f));
  });
  const relevantEdges = edges.filter(
    (e) =>
      typeof e["to"] === "string" && (likelySet.has(e["to"]) || directImporters.has(e["to"])),
  );
  const historyCommits = (
    Array.isArray(request["historyCommits"]) ? request["historyCommits"] : []
  ).filter((c) => touchesLikely((c as Record<string, unknown>)?.["files"]));
  const historyPrs = (
    Array.isArray(request["historyPrs"]) ? request["historyPrs"] : []
  ).filter((p) => touchesLikely((p as Record<string, unknown>)?.["files"]));
  const snapshotIssues = (
    Array.isArray(request["snapshotIssues"]) ? request["snapshotIssues"] : []
  ).filter((r) => {
    const rec = r as Record<string, unknown>;
    if (String(rec["state"] ?? "").toLowerCase() !== "closed") return false;
    const haystack = `${String(rec["title"] ?? "")} ${String(rec["body"] ?? "")}`.toLowerCase();
    return likely.some((p) => haystack.includes(p.toLowerCase()));
  });
  const teamRepositories = (
    Array.isArray(request["teamRepositories"]) ? request["teamRepositories"] : []
  ).map((t) => {
    const repo = t as Record<string, unknown>;
    const repoEdges = Array.isArray(repo["edges"]) ? repo["edges"] : [];
    return {
      ...repo,
      edges: repoEdges.filter((e) => {
        const to = String((e as Record<string, unknown>)?.["to"] ?? "");
        return likely.some((p) => to.endsWith(p) || p.endsWith(to));
      }),
    };
  });

  return {
    ...request,
    analyzedFiles,
    servicesCatalog,
    dependencyEdges: relevantEdges,
    historyCommits,
    historyPrs,
    snapshotIssues,
    teamRepositories,
    openIssues: [issue],
  };
}

async function postDepthOnce(
  request: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<DepthResponseWire> {
  const response = await fetch(`${ISSUES_WORKER_URL}/depth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const detail = payload
      ? Object.entries(payload)
          .filter(([key]) => key !== "error")
          .map(([key, value]) => `${key}: ${String(value)}`)
          .join(" · ")
      : "";
    const message =
      typeof payload?.["error"] === "string"
        ? payload["error"]
        : `Depth engine returned HTTP ${response.status}`;
    throw new Error(detail ? `${message} — ${detail}` : message);
  }
  const payload = (await response.json()) as DepthResponseWire;
  return {
    ...payload,
    backend: response.headers.get("x-depth-backend") ?? payload.backend ?? "rust",
  };
}

/**
 * Depth for every open issue, one Rust invocation per issue (see
 * depthRequestForIssue for why). Issues are fetched 4 at a time; a
 * single issue failing no longer blanks depth for all of them — it is
 * simply absent from the result. Only when every issue fails does this
 * throw (preserving the panel's unreachable banner).
 */
export async function fetchDepth(
  request: Record<string, unknown>,
  signal?: AbortSignal,
  options?: { onDepth?: (issueId: string, depth: IssueDepthWire) => void },
): Promise<DepthResponseWire> {
  const issues = (Array.isArray(request["openIssues"]) ? request["openIssues"] : []) as Array<
    Record<string, unknown>
  >;
  if (!issues.length) return postDepthOnce(request, signal);

  const depths: DepthResponseWire["depths"] = [];
  const limitations: string[] = [];
  let firstError: Error | null = null;
  let successes = 0;
  const CONCURRENCY = 4;
  for (let start = 0; start < issues.length; start += CONCURRENCY) {
    const batch = issues.slice(start, start + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (issue) => {
        try {
          return { payload: await postDepthOnce(depthRequestForIssue(request, issue), signal) };
        } catch (error) {
          return { error: error instanceof Error ? error : new Error(String(error)) };
        }
      }),
    );
    for (const result of results) {
      if ("error" in result) {
        firstError ??= result.error;
        continue;
      }
      successes += 1;
      depths.push(...(result.payload.depths ?? []));
      // Deliver each batch as it lands: with many issues the caller used
      // to wait for ALL batches before seeing any depth at all.
      for (const entry of result.payload.depths ?? []) {
        options?.onDepth?.(entry.issueId, entry.depth);
      }
      for (const note of result.payload.limitations ?? []) {
        if (!limitations.includes(note)) limitations.push(note);
      }
    }
  }
  if (!successes) throw firstError ?? new Error("Depth engine returned no depths");
  return {
    repository: String(request["repository"] ?? ""),
    generatedAt: new Date().toISOString(),
    depths,
    limitations,
    backend: "rust",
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

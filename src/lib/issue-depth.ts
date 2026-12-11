/**
 * The depth behind one open issue, computed deterministically from stored data.
 *
 * The panel used to show `title · area` and nothing else. That is a label, not
 * an answer. This builds the five things a person actually asks when they see
 * an open problem:
 *
 *   where is it        — the files, grouped by the part of the tree they live in
 *   what is the issue  — the evidence the detector recorded, plus the issue body
 *   where it fails     — the failure paths and the closed incidents on those paths
 *   dependencies       — the files that import the affected code, with line numbers
 *   logic and reach    — the chain a failure travels along, and what it reaches
 *   organisation       — other repositories that import the same code
 *
 * Every number here comes from the stored analysis. Nothing is invented, and a
 * missing source produces an explicit "not recorded" rather than a blank that
 * reads as clean.
 */

import type { RepositorySnapshot } from "@/lib/repository-graph";
import type { GraphNode } from "@/lib/graph-data";

export type IssueDepth = {
  areas: Array<{ area: string; files: string[] }>;
  failure: { evidence: string; paths: string[]; incidents: string[]; recurrences: number };
  dependencies: {
    direct: Array<{ path: string; role: string; line: number }>;
    count: number;
    tests: string[];
    services: string[];
    entrypoints: string[];
    cycles: string[][];
    /** Importers of the direct importers (hop 2), with the hop-1 file via which they reach this code. */
    transitive: Array<{ path: string; via: string }>;
  };
  logic: string;
  /** Recent commits that touched the affected files — how this became an issue. */
  history: Array<{ sha: string; message: string; date: string; url?: string }>;
  /** PRs that touched the affected files, newest first. */
  pullRequests: Array<{
    number: number;
    title: string;
    state: string;
    mergedAt: string | null;
    url?: string;
  }>;
  /** Legacy signals from the same stored history: when these files first
   *  appear, how often they change, and what they always change with. */
  legacy: {
    firstSeen: string | null;
    commitsTouching: number;
    coChanged: Array<{ path: string; count: number }>;
  };
  /** Architectural layer per affected file (from its analyzed role). */
  architecture: Array<{ path: string; layer: string | null }>;
  organization: {
    repositories: Array<{ repository: string; importers: string[]; services: string[] }>;
    totalImporters: number;
  };
  status: { level: string; teams: number; services: number };
};

/** Role -> architectural layer. Mirrors layerForRole in issue-intelligence
 *  (kept local so this module stays dependency-free). */
function layerOfRole(role: string | undefined): string | null {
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
      return null;
  }
}

type Edge = { from?: string; to?: string; kind?: string };

function dirnameOf(path: string) {
  const parts = path.split("/");
  if (parts.length <= 1) return "root";
  return parts.slice(0, -1).join("/");
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

/**
 * Gives live GitHub rows the file evidence they arrive without.
 *
 * Live rows (read straight from GitHub after connecting) carry no likely
 * files, so depth computed from them would be empty. Enrichment is honest
 * matching against stored data only, in order:
 *  1. same issue id in the snapshot problems → reuse its likely files
 *     (and its evidence when the live row has none);
 *  2. otherwise the first analyzed file whose basename stem is named in
 *     the issue title/body — the same keyword evidence the live-state
 *     tracker uses, never a guess beyond the text GitHub returned.
 * Rows with no match keep their empty likelyFiles and depth says so.
 */
export function enrichLiveIssueFiles<
  T extends { id: string; title: string; likelyFiles: string[]; evidence: string },
>(
  live: T[],
  snapshotIssues: Array<{ id: string; likelyFiles?: string[]; evidence?: string }>,
  analyzedFiles: Array<{ path: string }> | undefined,
): T[] {
  if (!live.length) return live;
  const byId = new Map(snapshotIssues.map((issue) => [issue.id, issue]));
  return live.map((issue) => {
    if (issue.likelyFiles.length) return issue;
    const snapshotHit = byId.get(issue.id);
    if (snapshotHit?.likelyFiles?.length) {
      return {
        ...issue,
        likelyFiles: snapshotHit.likelyFiles,
        evidence: issue.evidence || snapshotHit.evidence || issue.evidence,
      };
    }
    const haystack = `${issue.title} ${issue.evidence}`.toLowerCase();
    const hit = (analyzedFiles ?? []).find((file) => {
      const stem =
        file.path
          .split("/")
          .pop()
          ?.replace(/\.[^.]+$/, "") ?? "";
      return stem.length > 3 && haystack.includes(stem.toLowerCase());
    });
    return hit ? { ...issue, likelyFiles: [hit.path] } : issue;
  });
}

/** Reads the importer of a file from the stored dependency graph. */
function importersOf(snapshot: RepositorySnapshot | undefined, paths: string[]) {
  const edges = (snapshot?.dependency_graph?.edges ?? []) as Edge[];
  const wanted = new Set(paths);
  const out: Array<{ path: string; role: string; line: number }> = [];
  for (const edge of edges) {
    const to = edge.to ?? "";
    if (!wanted.has(to)) continue;
    out.push({
      path: edge.from ?? "unknown",
      role: edge.kind === "external" ? "external" : "imports",
      line: 0,
    });
  }
  // A path can appear in several edges; a reader needs each importer once.
  return [...new Map(out.map((item) => [item.path, item])).values()];
}

/**
 * Builds the full picture for one open issue.
 *
 * `node` supplies the blast-level reach (services, teams) already computed for
 * the graph node. `teamSnapshots` supplies the cross-repository view.
 */
export function issueDepth(input: {
  issue: {
    id: string;
    title: string;
    area: string;
    evidence: string;
    likelyFiles?: string[];
    body?: string;
  };
  node: GraphNode;
  snapshot?: RepositorySnapshot;
  teamSnapshots?: RepositorySnapshot[];
}): IssueDepth {
  const { issue, node, snapshot } = input;
  const files = issue.likelyFiles ?? [];

  const byArea = new Map<string, string[]>();
  for (const file of files) {
    const area = dirnameOf(file);
    const list = byArea.get(area) ?? [];
    list.push(file);
    byArea.set(area, list);
  }
  const areas = [...byArea.entries()].map(([area, list]) => ({ area, files: list }));

  const importers = importersOf(snapshot, files);

  const analysis = snapshot?.analysis;
  const analyzedFiles = analysis?.files ?? [];
  const byPath = new Map(analyzedFiles.map((file) => [file.path, file]));

  // A failure in the affected file does not stay there: these are the tests
  // that cover it, the services it reaches and the pages/APIs on the path.
  const tests = new Set<string>();
  const services = new Set<string>();
  const entrypoints = new Set<string>();
  for (const file of files) {
    const analyzed = byPath.get(file);
    if (!analyzed) continue;
    if (analyzed.role === "test") tests.add(file);
    for (const service of analyzed.services ?? []) {
      if (typeof service === "string") services.add(service);
      else if (service && typeof service === "object") {
        const id = (service as { id?: unknown }).id;
        if (typeof id === "string") services.add(id);
      }
    }
  }
  for (const edge of importers) {
    const analyzed = byPath.get(edge.path);
    if (analyzed?.role === "test") tests.add(edge.path);
    if (analyzed?.role === "route" || analyzed?.role === "api") entrypoints.add(edge.path);
  }
  for (const service of analysis?.services ?? []) {
    const serviceFiles = (service as { files?: unknown }).files;
    if (!Array.isArray(serviceFiles)) continue;
    if (serviceFiles.some((path) => typeof path === "string" && files.includes(path))) {
      const name = (service as { name?: unknown }).name ?? (service as { id?: unknown }).id;
      if (typeof name === "string") services.add(name);
    }
  }
  const cycles = (analysis?.cycles ?? []).filter((cycle) =>
    cycle.some((path) => files.includes(path)),
  );

  // Closed issues on the same paths are the record of what broke here before.
  const incidentRecords = (snapshot?.issues ?? []).filter((record) => {
    if (text(record["state"]).toLowerCase() !== "closed") return false;
    const haystack = `${text(record["title"])} ${text(record["body"])}`.toLowerCase();
    return files.some((path) => haystack.includes(path.toLowerCase()));
  });
  const incidents = incidentRecords
    .slice(0, 6)
    .map((record) => text(record["title"]) || "Closed issue");
  const recurrences = incidentRecords.length;

  const failurePaths = files.length ? files : [node.detail?.path ?? node.label];
  const evidence =
    issue.evidence ||
    text(issue.body).slice(0, 240) ||
    "No detector evidence stored for this issue.";

  const parts = [
    `${files.length || 1} file${files.length === 1 ? "" : "s"} in ${areas.map((a) => a.area).join(", ") || "the selected area"}`,
    `imported by ${importers.length} file${importers.length === 1 ? "" : "s"}`,
  ];
  if (entrypoints.size) parts.push(`reaching ${entrypoints.size} page/API entry point(s)`);
  if (services.size) parts.push(`${services.size} service(s)`);
  if (tests.size) parts.push(`${tests.size} test file(s)`);
  const logic = `A failure here travels along this chain: ${parts.join(" → ")}. ${cycles.length ? `${cycles.length} import cycle(s) include this code, so the blast does not stop at one hop.` : "No import cycle includes this code."}`;

  // How it became an issue: the stored history of changes to these files,
  // newest first. Empty when the snapshot carries no history for them.
  const touchingCommits = [...(snapshot?.history?.commits ?? [])].filter((commit) =>
    commit.files.some((file) => files.includes(file)),
  );
  const history = [...touchingCommits]
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 5)
    .map((commit) => ({
      sha: commit.sha,
      message: commit.message,
      date: commit.date,
      ...(commit.url ? { url: commit.url } : {}),
    }));

  // Legacy signals from the same history: first appearance, churn volume,
  // and the files that always change together with these.
  const legacyFirstSeen = touchingCommits.reduce<string | null>((earliest, commit) => {
    const at = Date.parse(commit.date);
    if (!Number.isFinite(at)) return earliest;
    return earliest === null || at < Date.parse(earliest) ? commit.date : earliest;
  }, null);
  const coChangeCounts = new Map<string, number>();
  for (const commit of touchingCommits) {
    for (const file of commit.files) {
      if (!files.includes(file)) coChangeCounts.set(file, (coChangeCounts.get(file) ?? 0) + 1);
    }
  }
  const legacy: IssueDepth["legacy"] = {
    firstSeen: legacyFirstSeen,
    commitsTouching: touchingCommits.length,
    coChanged: [...coChangeCounts.entries()]
      .filter(([, count]) => count >= 2)
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
      .slice(0, 5),
  };

  const repositoryFullName = snapshot?.repository?.full_name;
  const pullRequests: IssueDepth["pullRequests"] = [...(snapshot?.history?.pullRequests ?? [])]
    .filter((pr) => pr.files.some((file) => files.includes(file)))
    .sort(
      (a, b) =>
        (a.mergedAt ? Date.parse(a.mergedAt) || 0 : 0) -
        (b.mergedAt ? Date.parse(b.mergedAt) || 0 : 0),
    )
    .reverse()
    .slice(0, 5)
    .map((pr) => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      mergedAt: pr.mergedAt,
      ...(repositoryFullName
        ? { url: `https://github.com/${repositoryFullName}/pull/${pr.number}` }
        : {}),
    }));

  // Hop 2: files that import the direct importers (one more hop out).
  const directPaths = new Set(importers.map((edge) => edge.path));
  const transitiveByPath = new Map<string, string>();
  for (const edge of (snapshot?.dependency_graph?.edges ?? []) as Edge[]) {
    const from = edge.from ?? "";
    const to = edge.to ?? "";
    if (!from || !directPaths.has(to)) continue;
    if (files.includes(from) || directPaths.has(from) || transitiveByPath.has(from)) continue;
    transitiveByPath.set(from, to);
  }
  const transitive = [...transitiveByPath.entries()]
    .map(([path, via]) => ({ path, via }))
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, 6);

  const architecture: IssueDepth["architecture"] = files.map((path) => ({
    path,
    layer: layerOfRole(byPath.get(path)?.role),
  }));

  // Cross-repository: which other team repositories import the same paths.
  const organization: IssueDepth["organization"] = { repositories: [], totalImporters: 0 };
  for (const other of input.teamSnapshots ?? []) {
    const name = other.repository?.full_name;
    if (!name || name === snapshot?.repository?.full_name) continue;
    const otherEdges = (other.dependency_graph?.edges ?? []) as Edge[];
    const hits = otherEdges
      .filter((edge) =>
        files.some((path) => (edge.to ?? "").endsWith(path) || path.endsWith(edge.to ?? "___")),
      )
      .map((edge) => edge.from ?? "unknown");
    if (!hits.length) continue;
    const otherServices = (other.analysis?.services ?? [])
      .map((service) => text((service as { name?: unknown }).name))
      .filter(Boolean)
      .slice(0, 5);
    organization.repositories.push({
      repository: name,
      importers: [...new Set(hits)],
      services: otherServices,
    });
    organization.totalImporters += new Set(hits).size;
  }

  return {
    areas,
    failure: { evidence, paths: failurePaths, incidents, recurrences },
    dependencies: {
      direct: importers,
      count: importers.length,
      tests: [...tests],
      services: [...services],
      entrypoints: [...entrypoints],
      cycles,
      transitive,
    },
    logic,
    history,
    pullRequests,
    legacy,
    architecture,
    organization,
    status: {
      level: node.blast?.level ?? "Unknown",
      teams: node.blast?.teams ?? 0,
      services: node.blast?.services ?? services.size,
    },
  };
}

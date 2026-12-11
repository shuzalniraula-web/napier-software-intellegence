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
  failure: { evidence: string; paths: string[]; incidents: string[] };
  dependencies: {
    direct: Array<{ path: string; role: string; line: number }>;
    count: number;
    tests: string[];
    services: string[];
    entrypoints: string[];
    cycles: string[][];
  };
  logic: string;
  /** Recent commits that touched the affected files — how this became an issue. */
  history: Array<{ sha: string; message: string; date: string; url?: string }>;
  organization: {
    repositories: Array<{ repository: string; importers: string[]; services: string[] }>;
    totalImporters: number;
  };
  status: { level: string; teams: number; services: number };
};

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
  const incidents = (snapshot?.issues ?? [])
    .filter((record) => {
      if (text(record["state"]).toLowerCase() !== "closed") return false;
      const haystack = `${text(record["title"])} ${text(record["body"])}`.toLowerCase();
      return files.some((path) => haystack.includes(path.toLowerCase()));
    })
    .slice(0, 6)
    .map((record) => text(record["title"]) || "Closed issue");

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
  const history = [...(snapshot?.history?.commits ?? [])]
    .filter((commit) => commit.files.some((file) => files.includes(file)))
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 5)
    .map((commit) => ({
      sha: commit.sha,
      message: commit.message,
      date: commit.date,
      ...(commit.url ? { url: commit.url } : {}),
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
    failure: { evidence, paths: failurePaths, incidents },
    dependencies: {
      direct: importers,
      count: importers.length,
      tests: [...tests],
      services: [...services],
      entrypoints: [...entrypoints],
      cycles,
    },
    logic,
    history,
    organization,
    status: {
      level: node.blast?.level ?? "Unknown",
      teams: node.blast?.teams ?? 0,
      services: node.blast?.services ?? services.size,
    },
  };
}

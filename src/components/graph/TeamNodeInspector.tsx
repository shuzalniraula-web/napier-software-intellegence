import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowUpRight,
  Brain,
  Check,
  Code,
  Copy,
  GitBranch,
  History,
  Layers,
  LoaderCircle,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import type { NodeSignal } from "@/components/graph/GraphCanvas";
import type { Phase2Snapshot } from "@/lib/phase2";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { classifyBoundaries, type BoundaryContract } from "@/lib/org-boundary";
import { impactPathsWithRust } from "@/lib/rust-engine";
import { explainLesson } from "@/lib/consequence-explain";
import type { CoreAiFileEvidence } from "@/lib/core-ai";
import { readJsonSafe } from "@/lib/safe-json";

/**
 * Team Node Inspector — the 5 pillars, cross-repo only, and deliberately
 * different data from the Issues tab (per-issue depth) and the
 * Consequence Memory tab (per-path lesson list):
 *
 *   1. Code Analysis — which contracts link Repo A to Repo B, grouped by
 *      repo pair, from the GitHub analyses already loaded. No server
 *      round-trip: contracts are classified locally from real exports /
 *      services / resources / env vars and proven external consumers.
 *   2. Architecture — the live multi-repo topology between analyzed
 *      repos (provides/consumes), plus derived coupling. Unanalyzed
 *      repos are one quiet line, not eight empty rows.
 *   3. Impact — cross-repo blast radius computed by the Rust/WASM
 *      engine over the merged multi-repo import graph (internal imports
 *      + proven cross-repo contract edges), grouped by affected repo.
 *      The engine verdict is labelled honestly (Rust authoritative vs
 *      TypeScript fallback) — never silently substituted.
 *   4. History — one combined timeline of commits · PRs · telemetry
 *      signals across repos. Identical telemetry repeated on a day is
 *      collapsed into one counted row instead of flooding the panel.
 *   5. Memory — cross-repo rules ONLY: consequence lessons that touch a
 *      shared contract or a path pattern present in several repos, plus
 *      a copyable agent brief. The full per-path lesson list stays in
 *      the Consequence Memory tab where it belongs.
 */

type TabId = "code" | "architecture" | "impact" | "history" | "memory";

type WorkspaceRepo = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
  added_at: string;
  updated_at: string;
};
type WorkspaceMember = {
  github_user_id: string;
  github_login: string;
  role: string;
  team_name?: string | null;
  technical_lead?: boolean;
  joined_at?: string;
};
type WorkspaceSignalLite = {
  id: string;
  source: string;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
};
type DecisionEntry = {
  id: string;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload?: Record<string, unknown>;
  created_at: string;
};
type ContextRow = {
  repository_full_name: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  context: unknown;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function normalizePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}
function pathInScope(candidate: string, scope: string[]) {
  const value = normalizePath(candidate);
  return scope.some((p) => {
    const target = normalizePath(p);
    return (
      value === target ||
      value.endsWith(`/${target}`) ||
      target.endsWith(`/${value}`) ||
      value.startsWith(`${target.replace(/\/$/, "")}/`) ||
      target.startsWith(`${value.replace(/\/$/, "")}/`)
    );
  });
}
function shortDate(value: string): string {
  return value ? value.slice(0, 10) : "—";
}
function githubUrl(repository: string, path: string): string {
  return `https://github.com/${repository}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;
}
function repoShort(fullName: string): string {
  return fullName.split("/")[1] ?? fullName;
}

type TimelineItem = {
  key: string;
  at: string;
  repository: string;
  kind: "commit" | "pull" | "signal";
  title: string;
  actor: string;
  url?: string | undefined;
  severity?: string | undefined;
  count?: number | undefined;
};

type RustImpact = {
  engine: "rust" | "typescript";
  ok: boolean;
  limitations: string[];
  /** impacted "repo::path" grouped by repo */
  byRepo: Array<{ repository: string; count: number; examples: string[]; crossRepo: boolean }>;
  total: number;
} | null;

const TABS: Array<{ id: TabId; label: string; icon: typeof Code; question: string }> = [
  { id: "code", label: "1. Code Analysis", icon: Code, question: "Which contracts actually link these repos?" },
  { id: "architecture", label: "2. Architecture", icon: Layers, question: "How do the analyzed repos connect, and who owns each link?" },
  { id: "impact", label: "3. Impact", icon: GitBranch, question: "Rust-engine blast radius across repos — before anything merges." },
  { id: "history", label: "4. History", icon: History, question: "Legacy vault + one combined timeline — repos that change or break together." },
  { id: "memory", label: "5. Memory", icon: Brain, question: "What has actually been done in this repo/domain/module — real events, where and which." },
];

export function TeamNodeInspector({
  node,
  open,
  onClose,
  workspaceId,
  workspaceName,
  repositories,
  members,
  signals,
  contextRows,
  phase2,
  focusedSnapshot,
  nodeSignal,
}: {
  node: GraphNode | null;
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName: string;
  repositories: WorkspaceRepo[];
  members: WorkspaceMember[];
  signals: WorkspaceSignalLite[];
  contextRows: ContextRow[];
  phase2?: Phase2Snapshot | null;
  focusedSnapshot?: RepositorySnapshot | null;
  nodeSignal?: NodeSignal | undefined;
}) {
  const [tab, setTab] = useState<TabId>("code");
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);
  const [decisions, setDecisions] = useState<DecisionEntry[]>([]);
  const [rustImpact, setRustImpact] = useState<RustImpact>(null);
  const [rustLoading, setRustLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "commits" | "telemetry">("all");
  const [expandedPairs, setExpandedPairs] = useState<Set<string>>(new Set());
  const [selectedLegacyKey, setSelectedLegacyKey] = useState<string | null>(null);
  const [legacySha, setLegacySha] = useState<string | null>(null);
  const [legacyEvidence, setLegacyEvidence] = useState<CoreAiFileEvidence | null>(null);
  const [legacyLoading, setLegacyLoading] = useState(false);
  const [legacyError, setLegacyError] = useState("");

  useEffect(() => {
    if (open) {
      setTab("code");
      setCopied(false);
      setHistoryFilter("all");
      setExpandedPairs(new Set());
      setSelectedLegacyKey(null);
      setLegacySha(null);
      setLegacyEvidence(null);
      setLegacyError("");
    }
  }, [open, node?.id]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?limit=25&offset=0`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { lessons?: ConsequenceLesson[] } | null;
        return Array.isArray(data?.lessons) ? data.lessons : [];
      })
      .then((rows) => active && setLessons(rows))
      .catch(() => active && setLessons([]));
    return () => {
      active = false;
    };
  }, [open, workspaceId]);

  /* Shared team decisions ledger — fail-soft, renders only when present. */
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions`, {
      signal: AbortSignal.timeout(30_000),
    })
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { entries?: DecisionEntry[] } | null;
        return Array.isArray(data?.entries) ? data.entries : [];
      })
      .then((rows) => active && setDecisions(rows))
      .catch(() => active && setDecisions([]));
    return () => {
      active = false;
    };
  }, [open, workspaceId]);

  /* Legacy snapshot fetch for the selected vault file — one bounded
     GitHub file-evidence read, only when a file is opened. */
  useEffect(() => {
    if (!open || !selectedLegacyKey) return;
    const separator = selectedLegacyKey.indexOf("::");
    if (separator < 0) return;
    const repository = selectedLegacyKey.slice(0, separator);
    const path = selectedLegacyKey.slice(separator + 2);
    const [owner, repo] = repository.split("/");
    if (!owner || !repo || !path) return;
    const controller = new AbortController();
    let active = true;
    setLegacyLoading(true);
    setLegacyError("");
    setLegacyEvidence(null);
    fetch(
      `/api/integrations/github/file-evidence?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}`,
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { evidence?: CoreAiFileEvidence; error?: string } | null;
        if (!response.ok || !data?.evidence) throw new Error(data?.error ?? "Legacy snapshot unavailable.");
        return data.evidence;
      })
      .then((evidence) => {
        if (!active) return;
        setLegacyEvidence(evidence);
        setLegacySha(evidence.legacyVersions?.[0]?.sha ?? null);
      })
      .catch((cause) => {
        if (active)
          setLegacyError(
            cause instanceof Error ? cause.message : "Could not load the legacy snapshot for this file.",
          );
      })
      .finally(() => active && setLegacyLoading(false));
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, selectedLegacyKey]);

  /* ---------------- scope ---------------- */

  const scope = useMemo(() => {
    const repos = new Set<string>();
    const all = repositories.map((r) => r.repository_full_name);
    if (!node) return { repos: new Set(all), label: "Whole workspace" };
    if (node.repo) repos.add(node.repo);
    for (const dep of [...node.dependencies, ...node.dependents]) {
      if (all.includes(dep)) repos.add(dep);
    }
    for (const child of node.children ?? []) {
      if (child.repo) repos.add(child.repo);
      for (const dep of child.dependencies) if (all.includes(dep)) repos.add(dep);
    }
    if (all.includes(node.label)) repos.add(node.label);
    if (node.kind === "domain" && !node.repo) {
      const ownerPrefix = node.label.split("/")[0];
      for (const repo of all) if (repo.startsWith(`${ownerPrefix}/`)) repos.add(repo);
    }
    const login = node.label.replace(/^@/, "");
    const member = members.find((m) => m.github_login === login);
    if (member) {
      for (const repo of repositories) {
        if (repo.contributor_github_user_id === member.github_user_id) repos.add(repo.repository_full_name);
      }
    }
    for (const repo of all) {
      const slug = encodeURIComponent(repo.toLowerCase());
      if (node.id.includes(slug) || (node.children ?? []).some((c) => c.id.includes(slug))) {
        repos.add(repo);
      }
    }
    if (!repos.size || node.kind === "org") return { repos: new Set(all), label: "Whole workspace" };
    return {
      repos,
      label: repos.size === 1 ? [...repos][0]! : `${repos.size} repositories`,
    };
  }, [node, repositories, members]);

  const nodePathsList = useMemo(() => {
    if (!node) return [] as string[];
    return [...(node.analysisRef?.paths ?? []), ...(node.detail?.path ? [node.detail.path] : [])];
  }, [node]);

  /* ---------------- snapshots from workspace context (local, no round-trip) ---------------- */

  const snapshots = useMemo<RepositorySnapshot[]>(() => {
    return contextRows.map((row) => {
      const ctx = record(row.context);
      return {
        repository: {
          full_name: row.repository_full_name,
          default_branch: text(ctx["default_branch"]) || "main",
          description: null,
          html_url: `https://github.com/${row.repository_full_name}`,
        },
        files: list(ctx["files"]) as RepositorySnapshot["files"],
        commits: list(ctx["commits"]) as RepositorySnapshot["commits"],
        branches: [],
        pull_requests: list(ctx["pull_requests"]) as RepositorySnapshot["pull_requests"],
        issues: [],
        contributors: [],
        dependency_graph: { generated_at: "", method: "", scanned_files: 0, edges: [] },
        validation_profile: {},
        analysis: (ctx["analysis"] ?? undefined) as RepositorySnapshot["analysis"],
        history: (ctx["history"] ?? undefined) as RepositorySnapshot["history"],
      } as RepositorySnapshot;
    });
  }, [contextRows]);

  const unitOfRepo = useMemo(() => {
    const byLogin = new Map(members.map((m) => [m.github_login, m]));
    return (repo: string) => {
      const contributor = repositories.find((r) => r.repository_full_name === repo)?.contributor_github_login;
      const member = contributor ? byLogin.get(contributor) : undefined;
      return member?.team_name ?? (contributor ? `@${contributor}` : "org");
    };
  }, [members, repositories]);

  /** Boundary contracts classified locally from the loaded GitHub analyses. */
  const boundaryContracts = useMemo<BoundaryContract[]>(() => {
    const analyzed = snapshots.filter((s) => (s.analysis?.files?.length ?? 0) > 0);
    if (!analyzed.length) return [];
    try {
      return classifyBoundaries(analyzed, unitOfRepo);
    } catch {
      return [];
    }
  }, [snapshots, unitOfRepo]);

  const relevantContracts = useMemo(() => {
    const inScope = boundaryContracts.filter(
      (c) =>
        scope.repos.has(c.owner) ||
        c.externalConsumers.some((consumer) => scope.repos.has(consumer.repository)) ||
        (c.path && nodePathsList.length > 0 && pathInScope(c.path, nodePathsList)),
    );
    return inScope.filter((c) => c.visibility === "public");
  }, [boundaryContracts, scope.repos, nodePathsList]);

  /* Contracts grouped by owner → consumer-repo pair (the clean summary unit). */
  const contractPairs = useMemo(() => {
    const pairs = new Map<
      string,
      {
        key: string;
        owner: string;
        consumer: string;
        contracts: BoundaryContract[];
        files: string[];
      }
    >();
    for (const contract of relevantContracts) {
      const consumers = new Map<string, string[]>();
      for (const consumer of contract.externalConsumers) {
        if (consumer.repository === contract.owner) continue;
        const files = consumers.get(consumer.repository) ?? [];
        if (consumer.file) files.push(consumer.file);
        consumers.set(consumer.repository, files);
      }
      for (const [consumerRepo, files] of consumers) {
        const key = `${contract.owner}→${consumerRepo}`;
        const entry = pairs.get(key) ?? { key, owner: contract.owner, consumer: consumerRepo, contracts: [], files: [] };
        entry.contracts.push(contract);
        for (const f of files) if (!entry.files.includes(f)) entry.files.push(f);
        pairs.set(key, entry);
      }
    }
    return [...pairs.values()].sort((a, b) => b.contracts.length - a.contracts.length);
  }, [relevantContracts]);

  /* ---------------- per-repo facts ---------------- */

  type RepoFact = {
    fullName: string;
    contributor: string;
    snapshotAt: string;
    fileCount: number;
    internalEdges: number;
    unresolvedImports: number;
    services: Array<{ id: string; name: string }>;
    resources: Array<{ id: string; kind: string; name: string }>;
    envVars: string[];
    hasAnalysis: boolean;
  };

  const repoFacts = useMemo<RepoFact[]>(() => {
    const byRepo = new Map(contextRows.map((row) => [row.repository_full_name, row]));
    return repositories.map((repo) => {
      const row = byRepo.get(repo.repository_full_name);
      const ctx = record(row?.context);
      const analysis = record(ctx["analysis"]);
      const files = list(analysis["files"]).map((item) => record(item));
      const stats = record(analysis["stats"]);
      return {
        fullName: repo.repository_full_name,
        contributor: repo.contributor_github_login,
        snapshotAt: row?.snapshot_created_at ?? "",
        fileCount: files.length || num(stats["sourceFiles"]),
        internalEdges: num(stats["internalEdges"]),
        unresolvedImports: num(stats["unresolvedImports"]),
        services: list(analysis["services"]).map((item) => {
          const s = record(item);
          return { id: text(s["id"]) || text(s["name"]), name: text(s["name"]) || text(s["id"]) };
        }).filter((s) => s.id),
        resources: list(analysis["resources"]).map((item) => {
          const r = record(item);
          return {
            id: text(r["id"]),
            kind: text(r["kind"]) || text(r["type"]),
            name: text(r["name"]) || text(r["id"]),
          };
        }).filter((r) => r.name),
        envVars: list(analysis["envVars"]).map((item) => text(record(item)["name"])).filter(Boolean),
        hasAnalysis: files.length > 0,
      };
    });
  }, [contextRows, repositories]);

  const analyzedFacts = repoFacts.filter((f) => f.hasAnalysis);
  const unanalyzedFacts = repoFacts.filter((f) => !f.hasAnalysis);

  /* Shared surfaces grouped by repo pair: "A ↔ B · 9 services · 5 tables". */
  const pairSurfaces = useMemo(() => {
    const pairs = new Map<
      string,
      { a: string; b: string; services: string[]; resources: string[]; envs: string[] }
    >();
    const addPair = (repoA: string, repoB: string, kind: "service" | "resource" | "env", name: string) => {
      if (repoA === repoB) return;
      const [a, b] = [repoA, repoB].sort();
      if (!a || !b) return;
      const key = `${a}↔${b}`;
      const entry = pairs.get(key) ?? { a, b, services: [], resources: [], envs: [] };
      const bucket = kind === "service" ? entry.services : kind === "resource" ? entry.resources : entry.envs;
      if (!bucket.includes(name)) bucket.push(name);
      pairs.set(key, entry);
    };
    const indexByKey = <T extends { id: string }>(items: (fact: RepoFact) => T[]) => {
      const map = new Map<string, { label: string; repos: string[] }>();
      for (const fact of repoFacts) {
        if (!fact.hasAnalysis) continue;
        for (const item of items(fact)) {
          const entry = map.get(item.id) ?? { label: item.id, repos: [] };
          if (!entry.repos.includes(fact.fullName)) entry.repos.push(fact.fullName);
          map.set(item.id, entry);
        }
      }
      return map;
    };
    for (const { label, repos } of indexByKey((f) => f.services).values()) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "service", label);
    }
    for (const { label, repos } of indexByKey((f) => f.resources).values()) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "resource", label);
    }
    const envIndex = new Map<string, string[]>();
    for (const fact of repoFacts) {
      if (!fact.hasAnalysis) continue;
      for (const name of fact.envVars) {
        const repos = envIndex.get(name) ?? [];
        if (!repos.includes(fact.fullName)) repos.push(fact.fullName);
        envIndex.set(name, repos);
      }
    }
    for (const [name, repos] of envIndex) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "env", name);
    }
    return [...pairs.values()]
      .map((p) => ({ ...p, total: p.services.length + p.resources.length + p.envs.length }))
      .filter((p) => scope.repos.has(p.a) || scope.repos.has(p.b))
      .sort((x, y) => y.total - x.total);
  }, [repoFacts, scope.repos]);

  /* ---------------- Rust cross-repo impact ---------------- */

  const rustGraph = useMemo(() => {
    const paths: string[] = [];
    const index = new Map<string, number>();
    const addPath = (key: string) => {
      if (index.has(key)) return;
      index.set(key, paths.length);
      paths.push(key);
    };
    const edges: Array<{ from: string; to: string }> = [];
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo) continue;
      for (const file of snapshot.analysis?.files ?? []) addPath(`${repo}::${file.path}`);
    }
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo) continue;
      for (const file of snapshot.analysis?.files ?? []) {
        for (const imp of file.imports ?? []) {
          if (imp.kind !== "internal" || !imp.target) continue;
          const target = normalizePath(imp.target);
          const to = `${repo}::${target}`;
          if (index.has(to)) edges.push({ from: `${repo}::${file.path}`, to });
        }
      }
    }
    // Proven cross-repo contract edges: consumer file → contract's owner file.
    for (const contract of boundaryContracts) {
      if (!contract.path) continue;
      const to = `${contract.owner}::${normalizePath(contract.path)}`;
      if (!index.has(to)) continue;
      for (const consumer of contract.externalConsumers) {
        const from = `${consumer.repository}::${normalizePath(consumer.file)}`;
        if (index.has(from) && from !== to) edges.push({ from, to });
      }
    }
    // Seeds: this node's files in scoped repos; whole-workspace scope seeds
    // the public-contract owner files (the cross-repo surface).
    const seeds: string[] = [];
    if (nodePathsList.length > 0) {
      for (const repo of scope.repos) {
        for (const p of nodePathsList) {
          const key = `${repo}::${normalizePath(p)}`;
          if (index.has(key)) seeds.push(key);
        }
      }
    }
    if (!seeds.length) {
      for (const contract of relevantContracts) {
        if (!contract.path) continue;
        const key = `${contract.owner}::${normalizePath(contract.path)}`;
        if (index.has(key) && !seeds.includes(key)) seeds.push(key);
      }
    }
    return { paths, edges: edges.slice(0, 20_000), seeds: seeds.slice(0, 200) };
  }, [snapshots, boundaryContracts, relevantContracts, nodePathsList, scope.repos]);

  useEffect(() => {
    if (!open || !rustGraph.seeds.length || !rustGraph.paths.length) {
      setRustImpact(null);
      return;
    }
    let active = true;
    setRustLoading(true);
    impactPathsWithRust(rustGraph.paths, rustGraph.edges, rustGraph.seeds, 8, false)
      .then((result) => {
        if (!active) return;
        const seedRepos = new Set(rustGraph.seeds.map((s) => s.split("::")[0]));
        const byRepoMap = new Map<string, string[]>();
        for (const impacted of result.paths) {
          const repo = impacted.split("::")[0] ?? "";
          const bucket = byRepoMap.get(repo) ?? [];
          bucket.push(impacted.split("::").slice(1).join("::"));
          byRepoMap.set(repo, bucket);
        }
        setRustImpact({
          engine: result.engine,
          ok: result.ok,
          limitations: result.limitations,
          byRepo: [...byRepoMap.entries()]
            .map(([repository, files]) => ({
              repository,
              count: files.length,
              examples: files.slice(0, 3),
              crossRepo: !seedRepos.has(repository),
            }))
            .sort((a, b) => b.count - a.count),
          total: result.paths.length,
        });
      })
      .catch(() => active && setRustImpact(null))
      .finally(() => active && setRustLoading(false));
    return () => {
      active = false;
    };
  }, [open, rustGraph]);

  /* ---------------- combined history (telemetry collapsed) ---------------- */

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    const seen = new Set<string>();
    const push = (item: TimelineItem) => {
      if (seen.has(item.key) || !item.at) return;
      seen.add(item.key);
      items.push(item);
    };
    const fromSnapshot = (repoName: string, history: RepositorySnapshot["history"]) => {
      if (!history) return;
      for (const c of history.commits ?? []) {
        push({
          key: `${repoName}:commit:${c.sha}`,
          at: c.date,
          repository: repoName,
          kind: "commit",
          title: c.message,
          actor: c.author,
          url: c.url,
        });
      }
      for (const p of history.pullRequests ?? []) {
        const at = p.mergedAt ?? "";
        push({
          key: `${repoName}:pr:${p.number}`,
          at,
          repository: repoName,
          kind: "pull",
          title: `#${p.number} ${p.title} (${p.state})`,
          actor: "",
          url: p.url,
        });
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (!repoName || !scope.repos.has(repoName)) continue;
      fromSnapshot(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) fromSnapshot(repoName, focusedSnapshot.history);
    }

    // Telemetry: collapse identical (repo · title · severity · day) signals
    // into one counted row — check-run spam becomes "×14 today", not 14 rows.
    const collapsed = new Map<string, TimelineItem>();
    for (const signal of signals) {
      if (signal.repository_full_name && !scope.repos.has(signal.repository_full_name)) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      const key = `signal:${signal.repository_full_name ?? "workspace"}:${signal.title}:${signal.severity}:${day}`;
      const existing = collapsed.get(key);
      if (existing) {
        existing.count = (existing.count ?? 1) + 1;
        if (signal.occurred_at > existing.at) existing.at = signal.occurred_at;
        continue;
      }
      collapsed.set(key, {
        key,
        at: signal.occurred_at,
        repository: signal.repository_full_name ?? "workspace",
        kind: "signal",
        title: signal.title,
        actor: signal.actor ?? signal.source,
        severity: signal.severity,
        count: 1,
      });
    }
    for (const item of collapsed.values()) push(item);

    return items.sort((a, b) => b.at.localeCompare(a.at));
  }, [snapshots, signals, scope.repos, focusedSnapshot]);

  const historyStats = useMemo(() => {
    const commits = timeline.filter((i) => i.kind === "commit").length;
    const pulls = timeline.filter((i) => i.kind === "pull").length;
    const telemetry = timeline
      .filter((i) => i.kind === "signal")
      .reduce((sum, i) => sum + (i.count ?? 1), 0);
    const telemetryErrors = timeline
      .filter((i) => i.kind === "signal" && (i.severity === "error" || i.severity === "critical" || i.severity === "warning"))
      .reduce((sum, i) => sum + (i.count ?? 1), 0);
    return { commits, pulls, telemetry, telemetryErrors, totalRaw: commits + pulls + telemetry };
  }, [timeline]);

  const sameDayChanges = useMemo(() => {
    const byDay = new Map<string, Set<string>>();
    for (const item of timeline) {
      if (item.kind === "signal") continue;
      const day = item.at.slice(0, 10);
      if (!day) continue;
      const repos = byDay.get(day) ?? new Set<string>();
      repos.add(item.repository);
      byDay.set(day, repos);
    }
    return [...byDay.entries()]
      .filter(([, repos]) => repos.size >= 2)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 4)
      .map(([day, repos]) => ({ day, repos: [...repos].sort() }));
  }, [timeline]);

  /* Cross-repo telemetry patterns: same title firing in >=2 repos. */
  const crossRepoTelemetry = useMemo(() => {
    const byTitle = new Map<string, { title: string; repos: Set<string>; count: number; lastAt: string }>();
    for (const signal of signals) {
      if (!signal.repository_full_name) continue;
      const entry = byTitle.get(signal.title) ?? { title: signal.title, repos: new Set<string>(), count: 0, lastAt: "" };
      entry.repos.add(signal.repository_full_name);
      entry.count += 1;
      if (signal.occurred_at > entry.lastAt) entry.lastAt = signal.occurred_at;
      byTitle.set(signal.title, entry);
    }
    return [...byTitle.values()]
      .filter((e) => e.repos.size >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [signals]);

  /* ---------------- legacy files across scoped repos ---------------- */

  type LegacyFile = {
    key: string;
    repository: string;
    path: string;
    firstAt: string;
    lastAt: string;
    changes: number;
    fixes: number;
    reverts: number;
    authors: string[];
    lastMessage: string;
  };

  const legacyFiles = useMemo(() => {
    const map = new Map<string, LegacyFile & { authorSet: Set<string> }>();
    const consider = (repository: string, history: RepositorySnapshot["history"]) => {
      if (!history || !scope.repos.has(repository)) return;
      for (const commit of history.commits ?? []) {
        const isFix = /fix|bug|patch/i.test(commit.message);
        const isRevert = /revert/i.test(commit.message);
        for (const file of commit.files ?? []) {
          if (nodePathsList.length > 0 && !pathInScope(file, nodePathsList)) continue;
          const key = `${repository}::${file}`;
          const entry =
            map.get(key) ??
            ({
              key,
              repository,
              path: file,
              firstAt: commit.date,
              lastAt: commit.date,
              changes: 0,
              fixes: 0,
              reverts: 0,
              authors: [],
              authorSet: new Set<string>(),
              lastMessage: commit.message,
            } as LegacyFile & { authorSet: Set<string> });
          entry.changes += 1;
          if (isFix) entry.fixes += 1;
          if (isRevert) entry.reverts += 1;
          if (commit.date && (!entry.firstAt || commit.date < entry.firstAt)) entry.firstAt = commit.date;
          if (commit.date && commit.date > entry.lastAt) {
            entry.lastAt = commit.date;
            entry.lastMessage = commit.message;
          }
          if (commit.author) entry.authorSet.add(commit.author);
          map.set(key, entry);
        }
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (repoName) consider(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) consider(repoName, focusedSnapshot.history);
    }
    const files = [...map.values()]
      .map(({ authorSet, ...rest }) => ({ ...rest, authors: [...authorSet].slice(0, 6) }))
      .sort(
        (a, b) =>
          b.fixes + b.reverts * 2 + b.changes - (a.fixes + a.reverts * 2 + a.changes) ||
          a.firstAt.localeCompare(b.firstAt),
      );
    return {
      files,
      totals: {
        snapshots: files.reduce((sum, f) => sum + f.changes, 0),
        fixes: files.reduce((sum, f) => sum + f.fixes, 0),
        reverts: files.reduce((sum, f) => sum + f.reverts, 0),
      },
    };
  }, [snapshots, focusedSnapshot, scope.repos, nodePathsList]);

  /* ---------------- memory: cross-repo rules only ---------------- */

  const allLessons = useMemo(() => {
    const map = new Map<string, ConsequenceLesson>();
    for (const lesson of [...lessons, ...(phase2?.consequence?.lessons ?? [])]) map.set(lesson.id, lesson);
    return [...map.values()];
  }, [lessons, phase2]);

  const crossRepoLessons = useMemo(() => {
    if (!node) return [];
    const contractPaths = new Set(relevantContracts.map((c) => normalizePath(c.path ?? "")).filter(Boolean));
    const contractOwners = new Set(relevantContracts.map((c) => c.owner));
    const consumerRepos = new Set(relevantContracts.flatMap((c) => c.externalConsumers.map((x) => x.repository)));
    // Path patterns present in more than one analyzed repo.
    const basenameRepos = new Map<string, Set<string>>();
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      for (const file of snapshot.analysis?.files ?? []) {
        const base = file.path.split("/").pop() ?? file.path;
        const repos = basenameRepos.get(base) ?? new Set<string>();
        repos.add(repo);
        basenameRepos.set(base, repos);
      }
    }
    return allLessons.filter((lesson) => {
      if (!scope.repos.has(lesson.repository) && !contractOwners.has(lesson.repository) && !consumerRepos.has(lesson.repository)) return false;
      if (lesson.path && contractPaths.has(normalizePath(lesson.path))) return true;
      if (contractOwners.has(lesson.repository) || consumerRepos.has(lesson.repository)) {
        // Linked repos' lessons count as shared rules only when the lesson
        // is proven (has outcomes) — watching rows stay in Consequence Memory.
        if (lesson.resolved > 0) return true;
      }
      if (lesson.path) {
        const base = lesson.path.split("/").pop() ?? lesson.path;
        if ((basenameRepos.get(base)?.size ?? 0) >= 2 && lesson.resolved > 0) return true;
      }
      return false;
    });
  }, [allLessons, node, relevantContracts, scope.repos, snapshots]);

  /* What has actually been DONE in this node's area — real commits, PRs,
     fixes/reverts, telemetry and lessons touching its exact paths (or,
     for repo/group nodes without paths, its scoped repos). Every row
     carries where (repo · path) and which (sha/PR/lesson) it came from. */
  type AreaEvent = {
    key: string;
    kind: "fix" | "revert" | "change" | "pull" | "broke" | "stable" | "signal";
    at: string;
    repository: string;
    where: string;
    title: string;
    actor: string;
    url?: string | undefined;
    note?: string | undefined;
  };

  const areaEvents = useMemo(() => {
    const events: AreaEvent[] = [];
    const seen = new Set<string>();
    const push = (event: AreaEvent) => {
      if (seen.has(event.key) || !event.at) return;
      seen.add(event.key);
      events.push(event);
    };
    const inArea = (repository: string, files: string[]) => {
      if (nodePathsList.length > 0) {
        return files.some((f) => pathInScope(f, nodePathsList));
      }
      return scope.repos.has(repository);
    };
    const classifyCommit = (message: string): AreaEvent["kind"] =>
      /revert/i.test(message) ? "revert" : /fix|bug|patch/i.test(message) ? "fix" : "change";

    const fromHistory = (repoName: string, history: RepositorySnapshot["history"]) => {
      if (!history) return;
      for (const c of history.commits ?? []) {
        if (!inArea(repoName, c.files ?? [])) continue;
        const matched = (c.files ?? []).filter((f) => pathInScope(f, nodePathsList));
        push({
          key: `area:commit:${repoName}:${c.sha}`,
          kind: classifyCommit(c.message),
          at: c.date,
          repository: repoName,
          where: matched.length ? matched.slice(0, 2).join(", ") : `${(c.files ?? []).length} file(s) in scope`,
          title: c.message,
          actor: c.author,
          url: c.url,
        });
      }
      for (const p of history.pullRequests ?? []) {
        if (!inArea(repoName, p.files ?? [])) continue;
        const matched = (p.files ?? []).filter((f) => pathInScope(f, nodePathsList));
        push({
          key: `area:pr:${repoName}:${p.number}`,
          kind: "pull",
          at: p.mergedAt ?? "",
          repository: repoName,
          where: matched.length ? matched.slice(0, 2).join(", ") : `${(p.files ?? []).length} file(s) in scope`,
          title: `#${p.number} ${p.title} (${p.state})`,
          actor: "",
          url: p.url,
        });
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (!repoName) continue;
      fromHistory(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) fromHistory(repoName, focusedSnapshot.history);
    }

    // Telemetry that landed on this area's paths (or scoped repos).
    const collapsedSignals = new Map<string, AreaEvent & { count: number }>();
    for (const signal of signals) {
      const repoName = signal.repository_full_name ?? "";
      if (!repoName) continue;
      const signalPaths = signal.path ? [signal.path] : [];
      if (!inArea(repoName, signalPaths)) continue;
      if (nodePathsList.length > 0 && !signal.path) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      const key = `area:signal:${repoName}:${signal.title}:${signal.severity}:${day}`;
      const existing = collapsedSignals.get(key);
      if (existing) {
        existing.count += 1;
        continue;
      }
      collapsedSignals.set(key, {
        key,
        kind: "signal",
        at: signal.occurred_at,
        repository: repoName,
        where: signal.path ?? repoName,
        title: signal.title,
        actor: signal.actor ?? signal.source,
        count: 1,
        note: signal.severity,
      });
    }
    for (const event of collapsedSignals.values()) {
      push({ ...event, title: event.count > 1 ? `${event.title} ×${event.count}` : event.title });
    }

    // Lessons recorded on this exact area, with their measured outcome.
    for (const lesson of allLessons) {
      const lessonPaths = lesson.path ? [lesson.path] : [];
      if (!inArea(lesson.repository, lessonPaths)) continue;
      if (nodePathsList.length > 0 && !lesson.path) continue;
      const explain = explainLesson(lesson);
      push({
        key: `area:lesson:${lesson.id}`,
        kind: lesson.breaks > 0 && lesson.misses > 0 ? "broke" : lesson.breaks === 0 && lesson.resolved >= 2 ? "stable" : "change",
        at: lesson.lastAt,
        repository: lesson.repository,
        where: lesson.path ?? lesson.repository,
        title: explain.what,
        actor: "",
        note: `${lesson.breaks}/${lesson.resolved} broke · caught ${lesson.caught} · missed ${lesson.misses} · confidence ${Math.round(lesson.confidence * 100)}% · first ${shortDate(lesson.firstAt)}`,
      });
    }

    events.sort((a, b) => b.at.localeCompare(a.at));
    return events;
  }, [snapshots, focusedSnapshot, signals, allLessons, nodePathsList, scope.repos]);

  const areaStats = useMemo(() => {
    const byKind = (k: AreaEvent["kind"]) => areaEvents.filter((e) => e.kind === k).length;
    const people = new Map<string, number>();
    for (const event of areaEvents) {
      if (event.actor) people.set(event.actor, (people.get(event.actor) ?? 0) + 1);
    }
    return {
      changes: areaEvents.filter((e) => e.kind === "change" || e.kind === "pull" || e.kind === "fix" || e.kind === "revert").length,
      fixes: byKind("fix"),
      reverts: byKind("revert"),
      lessons: areaEvents.filter((e) => e.kind === "broke" || e.kind === "stable").length,
      signals: byKind("signal"),
      people: [...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    };
  }, [areaEvents]);

  /* Broken-before / mismatch evidence derived locally (no /org):
     lessons that broke on a public contract path, and the same resource
     id carrying different kinds in different repos. */
  const brokenContractEvidence = useMemo(() => {
    const brokenLessons = allLessons.filter(
      (lesson) =>
        lesson.breaks > 0 &&
        lesson.path &&
        relevantContracts.some(
          (c) => c.path && (pathInScope(lesson.path!, [c.path]) || pathInScope(c.path, [lesson.path!])),
        ),
    );
    const kindsByResource = new Map<string, { kinds: Set<string>; repos: Set<string> }>();
    for (const fact of repoFacts) {
      if (!fact.hasAnalysis) continue;
      for (const resource of fact.resources) {
        const entry = kindsByResource.get(resource.id) ?? { kinds: new Set<string>(), repos: new Set<string>() };
        entry.kinds.add(resource.kind || "resource");
        entry.repos.add(fact.fullName);
        kindsByResource.set(resource.id, entry);
      }
    }
    const kindMismatches = [...kindsByResource.entries()]
      .filter(([, v]) => v.kinds.size > 1 && v.repos.size > 1)
      .map(([id, v]) => ({ id, kinds: [...v.kinds], repos: [...v.repos] }));
    return { brokenLessons, kindMismatches };
  }, [allLessons, relevantContracts, repoFacts]);

  /* Same internal module path present in multiple repos — derived
     coupling worth verifying (vendored copy vs intentional sharing). */
  const duplicatedInternalPaths = useMemo(() => {
    const byPath = new Map<string, Set<string>>();
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo || !scope.repos.has(repo)) continue;
      for (const file of snapshot.analysis?.files ?? []) {
        const repos = byPath.get(file.path) ?? new Set<string>();
        repos.add(repo);
        byPath.set(file.path, repos);
      }
    }
    return [...byPath.entries()]
      .filter(([, repos]) => repos.size >= 2)
      .map(([path, repos]) => ({ path, repos: [...repos].sort() }))
      .sort((a, b) => b.repos.length - a.repos.length || a.path.localeCompare(b.path))
      .slice(0, 20);
  }, [snapshots, scope.repos]);

  /* Days where warning/error telemetry fired in >=2 repos at once. */
  const breakTogetherDays = useMemo(() => {
    const byDay = new Map<string, { repos: Set<string>; count: number }>();
    for (const signal of signals) {
      if (signal.severity !== "warning" && signal.severity !== "error" && signal.severity !== "critical") continue;
      if (!signal.repository_full_name) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      if (!day) continue;
      const entry = byDay.get(day) ?? { repos: new Set<string>(), count: 0 };
      entry.repos.add(signal.repository_full_name);
      entry.count += 1;
      byDay.set(day, entry);
    }
    return [...byDay.entries()]
      .filter(([, v]) => v.repos.size >= 2)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 4)
      .map(([day, v]) => ({ day, repos: [...v.repos].sort(), count: v.count }));
  }, [signals]);

  /* Shared decisions relevant to this scope (payload repo/path when the
     ledger recorded them; workspace decisions always apply). */
  const relevantDecisions = useMemo(() => {
    return decisions
      .filter((d) => {
        const payload = record(d.payload);
        const repo = text(payload["repository"]) || text(payload["repositoryFullName"]);
        const path = text(payload["path"]);
        if (repo && !scope.repos.has(repo)) return false;
        if (path && nodePathsList.length > 0 && !pathInScope(path, nodePathsList)) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 8);
  }, [decisions, scope.repos, nodePathsList]);

  const agentBrief = useMemo(() => {
    if (!node) return "";
    const lines = [
      `Napier cross-repo brief — ${workspaceName}`,
      `Scope: ${scope.label} (${[...scope.repos].join(", ")})`,
      `Node: ${node.label} (${node.kind})`,
      analyzedFacts.length
        ? `Analyzed repos: ${analyzedFacts.map((f) => f.fullName).join(", ")}`
        : "Analyzed repos: none yet",
      "",
      "Repo links (contracts — verify consumers before changing shape):",
      ...(contractPairs.length
        ? contractPairs.slice(0, 8).map(
            (pair) =>
              `- ${pair.owner} → ${pair.consumer}: ${pair.contracts.map((c) => `${c.kind} “${c.name}”`).join(", ")}`,
          )
        : ["- No proven cross-repo contracts in current analyses."]),
      "",
      "Rust-engine cross-repo blast radius:",
      ...(rustImpact
        ? rustImpact.byRepo
            .filter((r) => r.crossRepo)
            .slice(0, 8)
            .map((r) => `- ${r.repository}: ${r.count} impacted file(s)`)
        : ["- Not computed (needs analyzed repos with imports)."]),
      "",
      "Shared rules (from cross-repo lessons — do not repeat these breaks):",
      ...(crossRepoLessons.length
        ? crossRepoLessons.slice(0, 6).map((l) => `- [${l.kind}] ${explainLesson(l).what} ${explainLesson(l).handled}`)
        : ["- No proven cross-repo lessons yet. The per-path lesson list lives in Consequence Memory."]),
    ];
    return lines.join("\n");
  }, [node, workspaceName, scope, analyzedFacts, contractPairs, rustImpact, crossRepoLessons]);

  if (!node) return null;

  const filteredTimeline = timeline.filter((item) =>
    historyFilter === "all"
      ? true
      : historyFilter === "commits"
        ? item.kind !== "signal"
        : item.kind === "signal",
  );

  const summaryStrip = (items: Array<[string, string]>) => (
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border/60 pb-3 text-xs text-muted-foreground">
      {items.map(([label, value]) => (
        <span key={label}>
          <span className="text-foreground font-semibold">{value}</span> {label}
        </span>
      ))}
    </div>
  );

  const renderCode = () => (
    <div className="space-y-6">
      {summaryStrip([
        ["public contracts", String(relevantContracts.length)],
        ["repo links", String(contractPairs.length)],
        ["analyzed repos", `${analyzedFacts.length}/${repositories.length}`],
      ])}
      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">REPO LINKS — WHO CONSUMES WHOM</p>
        {contractPairs.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {contractPairs.slice(0, 12).map((pair) => {
              const expanded = expandedPairs.has(pair.key);
              const kinds = [...new Set(pair.contracts.map((c) => c.kind))];
              const shown = expanded ? pair.contracts : pair.contracts.slice(0, 3);
              return (
                <div key={pair.key} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-medium">{repoShort(pair.owner)}</span>
                    <span className="text-primary">→</span>
                    <span className="text-sm font-medium">{repoShort(pair.consumer)}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {pair.contracts.length} contract{pair.contracts.length === 1 ? "" : "s"} · {kinds.join(" · ")}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    {pair.owner} → {pair.consumer}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {shown.map((c) => (
                      <a
                        key={c.id}
                        href={c.path ? githubUrl(c.owner, c.path) : undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-full border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
                        title={`${c.kind} · ${c.path}`}
                      >
                        {c.kind}: {c.name}
                      </a>
                    ))}
                  </div>
                  {pair.contracts.length > 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPairs((prev) => {
                          const next = new Set(prev);
                          if (next.has(pair.key)) next.delete(pair.key);
                          else next.add(pair.key);
                          return next;
                        })
                      }
                      className="mt-1.5 text-[11px] font-medium text-primary hover:underline"
                    >
                      {expanded ? "Show less" : `+${pair.contracts.length - 3} more`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No proven cross-repo contracts in the current analyses for this scope. A contract
            appears here only when another repo’s analysis proves it imports this repo’s export,
            service, resource or env var.{" "}
            {unanalyzedFacts.length > 0
              ? `${unanalyzedFacts.length} of ${repositories.length} repos have no analysis snapshot yet — analyze them to light up links.`
              : "All scoped repos are analyzed; the exports simply have no external consumers recorded."}
          </p>
        )}
      </section>

      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">MISMATCH / BROKEN-BEFORE EVIDENCE</p>
        {brokenContractEvidence.brokenLessons.length || brokenContractEvidence.kindMismatches.length ? (
          <div className="mt-2 space-y-2">
            {brokenContractEvidence.brokenLessons.slice(0, 6).map((lesson) => (
              <p key={lesson.id} className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-rose-400">Broke before</span> — {lesson.repository} ·{" "}
                <span className="font-mono">{lesson.path}</span>: {lesson.breaks} of {lesson.resolved} checked changes
                broke (guard caught {lesson.caught}, missed {lesson.misses}).
              </p>
            ))}
            {brokenContractEvidence.kindMismatches.slice(0, 4).map((mismatch) => (
              <p key={mismatch.id} className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-amber-400">Shape mismatch</span> — resource{" "}
                <span className="font-mono">{mismatch.id}</span> is a {mismatch.kinds.join(" in one repo, ")} in{" "}
                {mismatch.kinds.length} shapes across {mismatch.repos.map(repoShort).join(", ")}.
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No broken-contract lesson and no resource shape mismatch found in the current analyses
            for this scope. Derived only — a silent mismatch with no recorded outcome would not
            appear here.
          </p>
        )}
      </section>

      {pairSurfaces.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">SHARED SURFACES BY REPO PAIR</p>
          <div className="mt-3 divide-y divide-border/60">
            {pairSurfaces.slice(0, 8).map((pair) => (
              <div key={`${pair.a}↔${pair.b}`} className="py-2.5 first:pt-0 last:pb-0">
                <p className="text-sm">
                  <span className="font-medium">{repoShort(pair.a)}</span>{" "}
                  <span className="text-muted-foreground">↔</span>{" "}
                  <span className="font-medium">{repoShort(pair.b)}</span>{" "}
                  <span className="text-[11px] text-muted-foreground">
                    {pair.services.length} services · {pair.resources.length} tables/resources · {pair.envs.length} env vars
                  </span>
                </p>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                  {[...pair.services.slice(0, 4), ...pair.resources.slice(0, 4), ...pair.envs.slice(0, 4)].join(" · ")}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  const renderArchitecture = () => (
    <div className="space-y-6">
      {summaryStrip([
        ["analyzed repos", `${analyzedFacts.length}/${repositories.length}`],
        ["repo links", String(contractPairs.length)],
        ["shared-surface pairs", String(pairSurfaces.length)],
      ])}
      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">TOPOLOGY — ANALYZED REPOS</p>
        {analyzedFacts.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {analyzedFacts.map((fact) => {
              const provides = contractPairs.filter((p) => p.owner === fact.fullName);
              const consumes = contractPairs.filter((p) => p.consumer === fact.fullName);
              return (
                <div key={fact.fullName} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-medium">{fact.fullName}</span>
                    <span className="text-[11px] text-muted-foreground">
                      @{fact.contributor} · {unitOfRepo(fact.fullName)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {fact.fileCount} files · {fact.internalEdges} internal edges
                    {fact.snapshotAt ? ` · snapshot ${shortDate(fact.snapshotAt)}` : ""}
                    {fact.unresolvedImports > 0 ? ` · ${fact.unresolvedImports} unresolved imports` : ""}
                  </p>
                  {(provides.length > 0 || consumes.length > 0) && (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {provides.length > 0 && (
                        <>Provides to {provides.map((p) => repoShort(p.consumer)).join(", ")}. </>
                      )}
                      {consumes.length > 0 && <>Consumes from {consumes.map((p) => repoShort(p.owner)).join(", ")}.</>}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No repository in this workspace has a compiler analysis snapshot yet, so there is no
            topology to draw. Connect/analyze a repo and its links appear here.
          </p>
        )}
        {unanalyzedFacts.length > 0 && (
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            Not yet analyzed: {unanalyzedFacts.length} repo{unanalyzedFacts.length === 1 ? "" : "s"} —{" "}
            {unanalyzedFacts.map((f) => repoShort(f.fullName)).join(", ")}. Their links are unknown,
            not empty.
          </p>
        )}
      </section>

      {pairSurfaces.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">COUPLING TO WATCH</p>
          <div className="mt-3 space-y-2">
            {pairSurfaces.slice(0, 5).map((pair) => (
              <p key={`${pair.a}↔${pair.b}`} className="text-xs leading-relaxed text-muted-foreground">
                <span className="text-foreground font-medium">
                  {repoShort(pair.a)} ↔ {repoShort(pair.b)}
                </span>{" "}
                share {pair.total} surface{pair.total === 1 ? "" : "s"} — a change on one side has
                that many ways to reach the other.
              </p>
            ))}
          </div>
        </section>
      )}

      {duplicatedInternalPaths.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">SAME INTERNAL MODULE IN MULTIPLE REPOS</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Derived from analyzed file paths — verify each is intentional sharing, not a copied
            module drifting apart:
          </p>
          <div className="mt-2 space-y-1.5">
            {duplicatedInternalPaths.slice(0, 8).map((entry) => (
              <p key={entry.path} className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-mono text-foreground">{entry.path}</span> — in{" "}
                {entry.repos.map(repoShort).join(", ")}
              </p>
            ))}
          </div>
        </section>
      )}

      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">TEAMS</p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {[...new Set(analyzedFacts.map((f) => unitOfRepo(f.fullName)))].join(" · ") || "—"}
          {analyzedFacts.length > 0
            ? ` — owners derived from each repo's contributor and team membership.`
            : " Teams appear once repos are analyzed and linked."}
        </p>
      </section>
    </div>
  );

  const renderImpact = () => {
    const crossRepo = rustImpact?.byRepo.filter((r) => r.crossRepo) ?? [];
    const withinScope = rustImpact?.byRepo.filter((r) => !r.crossRepo) ?? [];
    return (
      <div className="space-y-6">
        {summaryStrip([
          ["impacted files (Rust)", rustLoading ? "…" : String(rustImpact?.total ?? 0)],
          ["other repos hit", String(crossRepo.length)],
          ["contracts in path", String(relevantContracts.length)],
        ])}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {rustLoading ? (
            <span className="inline-flex items-center gap-1.5">
              <LoaderCircle className="size-3.5 animate-spin" /> Rust engine tracing dependents across repos…
            </span>
          ) : rustImpact ? (
            rustImpact.ok ? (
              <>Computed by the <strong className="text-foreground">Rust/WASM engine</strong> over {rustGraph.paths.length} files and {rustGraph.edges.length} proven import/contract edges (depth 8).</>
            ) : (
              <>Rust engine unavailable ({rustImpact.limitations[0] ?? "unknown reason"}) — TypeScript fallback below is <strong className="text-foreground">not authoritative</strong>.</>
            )
          ) : (
            "Rust impact needs analyzed repos with internal imports — none in scope yet."
          )}
        </p>

        {nodeSignal?.score !== undefined && (
          <p className="text-xs text-muted-foreground">
            Live health (phase-2): <strong className="text-foreground">{nodeSignal.score}/100</strong>
            {nodeSignal.label ? ` · ${nodeSignal.label}` : ""}
            {nodeSignal.accuracy !== undefined && nodeSignal.accuracy !== null ? ` · risk accuracy ${nodeSignal.accuracy}%` : ""}
          </p>
        )}

        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">OTHER REPOSITORIES AFFECTED FIRST</p>
          {rustLoading ? (
            <p className="mt-2 text-xs text-muted-foreground">Tracing…</p>
          ) : crossRepo.length ? (
            <div className="mt-3 divide-y divide-border/60">
              {crossRepo.slice(0, 12).map((entry) => (
                <div key={entry.repository} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-medium">{entry.repository}</span>
                    <span className="text-[11px] text-muted-foreground">
                      @{repoFacts.find((f) => f.fullName === entry.repository)?.contributor} ·{" "}
                      {unitOfRepo(entry.repository)}
                    </span>
                    <span className="ml-auto text-xs font-semibold text-rose-400">
                      {entry.count} impacted file{entry.count === 1 ? "" : "s"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    e.g. {entry.examples.join(" · ")}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              The Rust trace found no dependents outside the seeded repos — either the scope is
              genuinely self-contained, or the consuming repos have no analysis snapshot yet
              ({unanalyzedFacts.length} unanalyzed). Unknown is not the same as safe.
            </p>
          )}
        </section>

        {withinScope.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">INSIDE THE SEEDED REPOS</p>
            <div className="mt-2 space-y-1">
              {withinScope.slice(0, 6).map((entry) => (
                <p key={entry.repository} className="text-xs text-muted-foreground">
                  <span className="text-foreground font-medium">{entry.repository}</span> · {entry.count} impacted file
                  {entry.count === 1 ? "" : "s"}
                </p>
              ))}
            </div>
          </section>
        )}

        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">CONTRACTS ON THE PATH</p>
          {relevantContracts.length ? (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {relevantContracts.slice(0, 8).map((c) => `${c.kind} “${c.name}” (${c.owner})`).join(" · ")}
              {relevantContracts.length > 8 ? ` · +${relevantContracts.length - 8} more in Code Analysis` : ""}
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No public contract sits on this path in the current analyses.</p>
          )}
        </section>
      </div>
    );
  };

  const renderHistory = () => {
    // Fallback when stored per-repo history has no file attribution:
    // the real analyzed files in scope — clicking one loads its live
    // legacy snapshots from GitHub via the evidence read.
    const fallbackFiles: Array<{ key: string; repository: string; path: string }> = [];
    if (!legacyFiles.files.length) {
      const seenFallback = new Set<string>();
      for (const snapshot of snapshots) {
        const repoName = snapshot.repository?.full_name ?? "";
        if (!repoName || !scope.repos.has(repoName)) continue;
        for (const file of snapshot.analysis?.files ?? []) {
          if (nodePathsList.length > 0 && !pathInScope(file.path, nodePathsList)) continue;
          const key = `${repoName}::${file.path}`;
          if (seenFallback.has(key)) continue;
          seenFallback.add(key);
          fallbackFiles.push({ key, repository: repoName, path: file.path });
          if (fallbackFiles.length >= 24) break;
        }
        if (fallbackFiles.length >= 24) break;
      }
    }
    const selectedLegacy =
      legacyFiles.files.find((f) => f.key === selectedLegacyKey) ??
      (() => {
        const fb = fallbackFiles.find((f) => f.key === selectedLegacyKey);
        return fb
          ? {
              key: fb.key,
              repository: fb.repository,
              path: fb.path,
              firstAt: "",
              lastAt: "",
              changes: 0,
              fixes: 0,
              reverts: 0,
              authors: [] as string[],
              lastMessage: "",
            }
          : null;
      })();
    const legacyVersions = legacyEvidence?.legacyVersions ?? [];
    const selectedVersion = legacyVersions.find((v) => v.sha === legacySha) ?? legacyVersions[0];
    const legacyContent = selectedVersion?.content ?? legacyEvidence?.content ?? "";
    const legacyLineCount = legacyContent ? legacyContent.split("\n").length : 0;
    const shownContentLines = legacyContent ? legacyContent.split("\n").slice(0, 80) : [];
    return (
      <div className="space-y-6">
        {summaryStrip([
          ["legacy files", String(legacyFiles.files.length)],
          ["snapshots (changes)", String(legacyFiles.totals.snapshots)],
          ["fix signals", String(legacyFiles.totals.fixes)],
          ["revert signals", String(legacyFiles.totals.reverts)],
        ])}

        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">LEGACY CODE VAULT — OLDEST & MOST-TOUCHED FILES</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Ranked from real GitHub history across {scope.label}
            {nodePathsList.length > 0 ? `, filtered to this node's ${nodePathsList.length} path(s)` : ""}.
            Open a file to load its actual legacy snapshots from GitHub.
          </p>
          {legacyFiles.files.length ? (
            <div className="mt-3 divide-y divide-border/60">
              {legacyFiles.files.slice(0, 24).map((file) => {
                const critical = file.fixes + file.reverts >= 2 || file.changes >= 5;
                const selected = selectedLegacyKey === file.key;
                return (
                  <button
                    key={file.key}
                    type="button"
                    onClick={() => {
                      setSelectedLegacyKey(selected ? null : file.key);
                      setLegacySha(null);
                    }}
                    className={cn(
                      "block w-full py-2.5 text-left first:pt-0 last:pb-0",
                      selected ? "text-primary" : "hover:text-primary",
                    )}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <a
                        href={githubUrl(file.repository, file.path)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="break-all font-mono text-xs font-medium hover:underline"
                        title="Open this exact file on GitHub"
                      >
                        {file.path}
                      </a>
                      <span
                        className={cn(
                          "shrink-0 rounded border px-1.5 py-0.5 text-[10px]",
                          critical
                            ? "border-rose-400/40 text-rose-300"
                            : "border-border text-muted-foreground",
                        )}
                      >
                        {critical ? "Critical" : "Archived"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {file.repository} · origin {file.firstAt ? file.firstAt.slice(0, 4) : "—"} · {file.changes} change
                      {file.changes === 1 ? "" : "s"}
                      {file.fixes > 0 ? ` · ${file.fixes} fix` : ""}
                      {file.reverts > 0 ? ` · ${file.reverts} revert` : ""} · last {shortDate(file.lastAt)}
                    </p>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{file.lastMessage}</p>
                  </button>
                );
              })}
            </div>
          ) : fallbackFiles.length ? (
            <div className="mt-3 divide-y divide-border/60">
              {fallbackFiles.map((file) => (
                <div key={file.key} className="flex items-start gap-2 py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLegacyKey(selectedLegacyKey === file.key ? null : file.key);
                      setLegacySha(null);
                    }}
                    className={cn(
                      "min-w-0 flex-1 text-left",
                      selectedLegacyKey === file.key ? "text-primary" : "hover:text-primary",
                    )}
                  >
                    <span className="break-all font-mono text-xs font-medium">{file.path}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {file.repository} · open to load live legacy snapshots from GitHub
                    </span>
                  </button>
                  <a
                    href={githubUrl(file.repository, file.path)}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 p-1 text-muted-foreground hover:text-primary"
                    title="Open this exact file on GitHub"
                  >
                    <ArrowUpRight className="size-3.5" />
                  </a>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              No legacy files to show for this scope yet — no analyzed files are loaded for these
              repos. Analyze a repository and its real files appear here.
            </p>
          )}
          {legacyFiles.files.length > 24 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              …and {legacyFiles.files.length - 24} more legacy files below the top 24.
            </p>
          )}
        </section>

        {selectedLegacy && (
          <section className="border-t border-border pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-mono font-semibold text-primary">LEGACY SNAPSHOT</p>
                <a
                  href={githubUrl(selectedLegacy.repository, selectedLegacy.path)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 flex items-center gap-1 font-mono text-xs font-medium hover:text-primary"
                >
                  <span className="break-all">
                    {selectedLegacy.repository} · {selectedLegacy.path}
                  </span>
                  <ArrowUpRight className="size-3.5 shrink-0" />
                </a>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Origin {selectedLegacy.firstAt ? selectedLegacy.firstAt.slice(0, 10) : "—"} ·{" "}
                  {selectedLegacy.changes} recorded change{selectedLegacy.changes === 1 ? "" : "s"} ·{" "}
                  {selectedLegacy.authors.length ? `by ${selectedLegacy.authors.join(", ")}` : "author unknown"} · last{" "}
                  {shortDate(selectedLegacy.lastAt)}
                  {legacyEvidence ? ` · snapshot ${legacyVersions.length} version(s)` : ""}
                  {legacyLineCount > 0 ? ` · ${legacyLineCount} lines` : ""}
                </p>
              </div>
            </div>

            {legacyLoading ? (
              <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                <LoaderCircle className="size-3.5 animate-spin" /> Loading legacy snapshots from GitHub…
              </p>
            ) : legacyError ? (
              <p className="mt-3 text-xs leading-relaxed text-rose-400">
                Legacy snapshot unavailable: {legacyError} The vault ranking above still comes from
                loaded GitHub history.
              </p>
            ) : legacyEvidence ? (
              <div className="mt-3 space-y-3">
                {legacyContent ? (
                  <pre className="bg-surface-2 max-h-[26rem] overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                    {shownContentLines.join("\n")}
                    {legacyLineCount > shownContentLines.length
                      ? `\n… (+${legacyLineCount - shownContentLines.length} more lines — open on GitHub for the full file)`
                      : ""}
                  </pre>
                ) : (
                  <p className="text-xs text-muted-foreground">No file content was returned for this path.</p>
                )}
                {legacyVersions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {legacyVersions.slice(0, 8).map((version) => (
                      <button
                        key={version.sha}
                        type="button"
                        onClick={() => setLegacySha(version.sha)}
                        className={cn(
                          "rounded-lg border px-2.5 py-1.5 text-left font-mono text-[10px]",
                          selectedVersion?.sha === version.sha
                            ? "border-primary bg-primary/15 text-primary"
                            : "border-border text-muted-foreground hover:border-primary/50",
                        )}
                        title={version.message}
                      >
                        {version.sha.slice(0, 8)} · {shortDate(version.date)}
                      </button>
                    ))}
                  </div>
                )}
                {(legacyEvidence.coChange?.length ?? 0) > 0 && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Changed together with:{" "}
                    {legacyEvidence.coChange.slice(0, 5).map((c) => `${c.path} ×${c.count}`).join(" · ")}
                  </p>
                )}
                {(legacyEvidence.blindSpots?.length ?? 0) > 0 && (
                  <p className="text-xs leading-relaxed text-amber-400">
                    Parser blind spots for this file: {legacyEvidence.blindSpots.slice(0, 3).join(" · ")}
                  </p>
                )}
              </div>
            ) : null}
          </section>
        )}

        <section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] font-mono font-semibold text-primary">COMBINED TIMELINE — ALL REPOS</p>
            <div className="flex gap-1">
              {(
                [
                  ["all", "All"],
                  ["commits", "Commits · PRs"],
                  ["telemetry", "Telemetry"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setHistoryFilter(value)}
                  aria-pressed={historyFilter === value}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                    historyFilter === value
                      ? "border-foreground bg-foreground text-background font-medium"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Identical telemetry on the same day is collapsed into one counted row.
          </p>
          {filteredTimeline.length ? (
            <div className="mt-3 divide-y divide-border/60">
              {filteredTimeline.slice(0, 40).map((item) => {
                const body = (
                  <>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-mono text-[10px] text-primary uppercase">
                        {item.kind === "signal" ? "telemetry" : item.kind}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{repoShort(item.repository)}</span>
                      {item.severity && (
                        <span className={cn("text-[11px]", item.severity === "info" ? "text-muted-foreground" : "text-rose-400")}>
                          {item.severity}
                        </span>
                      )}
                      {(item.count ?? 1) > 1 && (
                        <span className="rounded border border-border px-1 font-mono text-[10px] text-muted-foreground">
                          ×{item.count}
                        </span>
                      )}
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                        {shortDate(item.at)}
                        {item.actor ? ` · ${item.actor.startsWith("@") ? item.actor : `@${item.actor.replace(/^@/, "")}`}` : ""}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm leading-snug">{item.title}</p>
                  </>
                );
                return (
                  <div key={item.key} className="py-2.5 first:pt-0 last:pb-0">
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noreferrer" className="block hover:text-primary">
                        {body}
                      </a>
                    ) : (
                      body
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Nothing recorded for this filter in scope. Commits/PRs come from each repo's GitHub
              history snapshot; telemetry streams in live.
            </p>
          )}
          {filteredTimeline.length > 40 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              …and {filteredTimeline.length - 40} more events — narrowed by the filters above.
            </p>
          )}
        </section>

        {sameDayChanges.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">REPOS CHANGING TOGETHER</p>
            <div className="mt-2 space-y-1.5">
              {sameDayChanges.map((entry) => (
                <p key={entry.day} className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-mono text-foreground">{entry.day}</span> —{" "}
                  {entry.repos.map(repoShort).join(", ")} changed on the same day.
                </p>
              ))}
            </div>
          </section>
        )}

        {breakTogetherDays.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">BREAKING TOGETHER — WARNING/ERROR TELEMETRY DAYS</p>
            <div className="mt-2 space-y-1.5">
              {breakTogetherDays.map((entry) => (
                <p key={entry.day} className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-mono text-foreground">{entry.day}</span> — {entry.count} warning/error signals
                  across {entry.repos.map(repoShort).join(", ")} on the same day.
                </p>
              ))}
            </div>
          </section>
        )}

        {crossRepoTelemetry.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">SAME TELEMETRY FIRING IN MULTIPLE REPOS</p>
            <div className="mt-2 space-y-1.5">
              {crossRepoTelemetry.map((entry) => (
                <p key={entry.title} className="text-xs leading-relaxed text-muted-foreground">
                  <span className="text-foreground font-medium">{entry.title}</span> · {entry.count}× across{" "}
                  {[...entry.repos].map(repoShort).join(", ")} · last {shortDate(entry.lastAt)}
                </p>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  };

  const renderMemory = () => (
    <div className="space-y-6">
      {summaryStrip([
        ["changes in this area", String(areaStats.changes)],
        ["fixes", String(areaStats.fixes)],
        ["reverts", String(areaStats.reverts)],
        ["lessons on record", String(areaStats.lessons)],
        ["telemetry", String(areaStats.signals)],
      ])}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Everything actually done in <span className="text-foreground font-medium">{node.label}</span>
        {nodePathsList.length > 0
          ? <> — filtered to its real paths: <span className="font-mono text-[11px]">{nodePathsList.slice(0, 3).join(", ")}{nodePathsList.length > 3 ? ` +${nodePathsList.length - 3} more` : ""}</span></>
          : <> — this node spans <span className="font-mono text-[11px]">{scope.label}</span>, so events from those repos are shown</>}
        . Each row says where (repo · path) and which (commit/PR/lesson) it came from.
      </p>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] font-mono font-semibold text-primary">DONE IN THIS AREA — REAL EVENTS</p>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(agentBrief);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                setCopied(false);
              }
            }}
            className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy for Cursor / Claude Code"}
          </button>
        </div>
        {areaEvents.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {areaEvents.slice(0, 40).map((event) => {
              const kindLabel =
                event.kind === "fix"
                  ? "fix"
                  : event.kind === "revert"
                    ? "revert"
                    : event.kind === "pull"
                      ? "pull request"
                      : event.kind === "signal"
                        ? `telemetry${event.note ? ` · ${event.note}` : ""}`
                        : event.kind === "broke"
                          ? "broke here"
                          : event.kind === "stable"
                            ? "stable here"
                            : "change";
              const kindTone =
                event.kind === "fix"
                  ? "text-emerald-500"
                  : event.kind === "revert" || event.kind === "broke"
                    ? "text-rose-400"
                    : event.kind === "stable"
                      ? "text-emerald-500"
                      : "text-primary";
              const body = (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className={cn("font-mono text-[10px] font-semibold uppercase", kindTone)}>{kindLabel}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {event.repository} · <span className="font-mono">{event.where}</span>
                    </span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {shortDate(event.at)}
                      {event.actor ? ` · ${event.actor.startsWith("@") ? event.actor : `@${event.actor.replace(/^@/, "")}`}` : ""}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm leading-snug">{event.title}</p>
                  {event.note && event.kind !== "signal" && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{event.note}</p>
                  )}
                </>
              );
              return (
                <div key={event.key} className="py-2.5 first:pt-0 last:pb-0">
                  {event.url ? (
                    <a href={event.url} target="_blank" rel="noreferrer" className="block hover:text-primary">
                      {body}
                    </a>
                  ) : (
                    body
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Nothing recorded yet for this exact area in the loaded GitHub history, telemetry or
            consequence ledger. Once a commit, PR or outcome touches these paths, it appears here
            with its repo and path. {analyzedFacts.length === 0 ? "No scoped repo has an analysis snapshot yet." : ""}
          </p>
        )}
        {areaEvents.length > 40 && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            …and {areaEvents.length - 40} more earlier events in this area.
          </p>
        )}
      </section>

      {areaStats.people.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">WHO DID THE WORK HERE</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {areaStats.people
              .map(([actor, count]) => `${actor.startsWith("@") ? actor : `@${actor.replace(/^@/, "")}`} ×${count}`)
              .join(" · ")}
          </p>
        </section>
      )}

      {relevantDecisions.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">SHARED TEAM DECISIONS</p>
          <div className="mt-2 divide-y divide-border/60">
            {relevantDecisions.map((decision) => {
              const payload = record(decision.payload);
              const repo = text(payload["repository"]) || text(payload["repositoryFullName"]);
              const path = text(payload["path"]);
              return (
                <div key={decision.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[11px] font-medium text-primary">{decision.event_type}</span>
                    <span className="text-[11px] text-muted-foreground">
                      @{decision.actor_github_login}
                      {repo ? ` · ${repo}` : ""}
                      {path ? ` · ${path}` : ""}
                    </span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{shortDate(decision.created_at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm leading-snug">{decision.subject}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {crossRepoLessons.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">ALSO RELEVANT ACROSS REPOS — PAST FAILURES & RULES</p>
          <div className="mt-2 space-y-3">
            {crossRepoLessons.slice(0, 6).map((lesson) => (
              <div key={lesson.id}>
                <p className="text-xs leading-relaxed">
                  <span className="font-medium text-primary">[{lesson.kind}]</span> {explainLesson(lesson).what}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{explainLesson(lesson).handled}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {lesson.repository}
                  {lesson.path ? ` · ${lesson.path}` : ""} · {lesson.breaks}/{lesson.resolved} broke · confidence{" "}
                  {Math.round(lesson.confidence * 100)}%
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  const content =
    tab === "code"
      ? renderCode()
      : tab === "architecture"
        ? renderArchitecture()
        : tab === "impact"
          ? renderImpact()
          : tab === "history"
            ? renderHistory()
            : renderMemory();

  const activeTab = TABS.find((t) => t.id === tab)!;

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="border-border bg-card h-[92vh] w-[min(1480px,calc(100vw-1rem))] max-w-[min(1480px,calc(100vw-1rem))] gap-0 overflow-hidden p-0 [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">
          {node.label} · {activeTab.label.replace(/^\d\. /, "")} (cross-repo)
        </DialogTitle>
        <DialogDescription className="sr-only">
          Cross-repository contracts, topology, Rust-engine blast radius, combined history and
          shared cross-repo rules for {node.label} in {workspaceName}.
        </DialogDescription>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <aside className="w-full shrink-0 border-b border-border bg-surface p-3 sm:w-64 sm:border-b-0 sm:border-r sm:p-4">
            <div className="border-b border-border pb-4">
              <span className="text-[10px] font-mono tracking-normal text-primary">Team dossier · cross-repo</span>
              <h3 className="mt-1 truncate text-sm font-semibold">{node.label}</h3>
              <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground">{node.summary}</p>
              <p className="mt-2 text-[10px] text-muted-foreground">
                Scope: <span className="text-foreground">{scope.label}</span>
                {scope.repos.size > 1 ? ` (${scope.repos.size} repos)` : ""}
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {analyzedFacts.length} of {repositories.length} repos analyzed
                {rustImpact ? (rustImpact.ok ? " · Rust engine ready" : " · Rust unavailable") : ""}
                {nodeSignal?.score !== undefined && (
                  <span className="block">Live health {nodeSignal.score}/100{nodeSignal.label ? ` · ${nodeSignal.label}` : ""}</span>
                )}
              </p>
            </div>
            <nav className="flex gap-1 overflow-x-auto pt-3 sm:block sm:space-y-1">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-medium sm:w-full",
                    tab === id
                      ? "border border-primary/30 bg-primary/20 text-primary"
                      : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </nav>
            <p className="mt-3 hidden text-[10px] leading-relaxed text-muted-foreground sm:block">
              Different data from Issues (per-issue depth) and Consequence Memory (per-path
              lessons) — this panel only connects repos to each other.
            </p>
          </aside>

          <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto bg-background/50 p-4 sm:p-6 lg:p-8">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">{activeTab.label.replace(/^\d\. /, "")}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {activeTab.question} · {workspaceName} · {scope.label}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dossier"
                className="text-muted-foreground hover:text-foreground hover:bg-surface-2 rounded-lg p-2 transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>
            {content}
          </main>
        </div>
      </DialogContent>
    </Dialog>
  );
}

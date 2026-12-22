import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ArrowLeft, GitBranch, Layers3, LoaderCircle } from "lucide-react";
import { GraphCanvas, type NodeSignal } from "@/components/graph/GraphCanvas";
import { nodePaths } from "@/lib/node-evidence";
import { pathMatches } from "@/lib/part-health";
import { calibrationForPaths } from "@/lib/calibrated-risk";
import type { Phase2Snapshot } from "@/lib/phase2";
import { TreePanel } from "@/components/graph/TreePanel";
import { DependencyRibbon } from "@/components/graph/DependencyRibbon";
import { buildDependencyModel } from "@/lib/dependency-model";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { TeamNodeInspector } from "@/components/graph/TeamNodeInspector";
import { childrenOf, type GraphNode, type NodeKind } from "@/lib/graph-data";
import { buildRepositoryGraph, type RepositorySnapshot } from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";
import type { TeamPerspective } from "@/lib/team-perspectives";
import { useLiveRefresh } from "@/lib/use-live-refresh";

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
type View = "repo" | "system";
type WorkspaceContextRow = {
  repository_full_name: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  context: unknown;
};

const emptyBlast = { services: 0, modules: 0, files: 0, teams: 0, level: "Low" as const };
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown) {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown) {
  return typeof value === "string" ? value : "";
}
/** Display label that flags stale nykest-* duplicates of napier-* repos. */
function displayRepoLabel(full: string, allFulls: string[]): string {
  const short = full.split("/")[1] ?? full;
  const base = (s: string) =>
    s
      .toLowerCase()
      .replace(/^(nykest-|napier-|nykest-|nyks-)/i, "")
      .replace(/intellegence/g, "intelligence");
  const b = base(short);
  const dup = allFulls.some((o) => o !== full && base(o.split("/")[1] ?? o) === b);
  return dup && /^nykest-/i.test(short) ? `${short} (old)` : short;
}

function featureLabel(path: string) {
  const route = path.split("src/routes/")[1];
  if (route) return `Route · ${route.replace(/\.(tsx?|jsx?)$/, "").replace(/\./g, " / ")}`;
  const component = path.split("src/components/")[1];
  if (component) return `UI · ${component.replace(/\.(tsx?|jsx?)$/, "")}`;
  const parts = path.split("/").filter(Boolean);
  return `Code · ${parts.slice(-2).join(" / ")}`;
}

/** Company-graph area of an analyzed file, from its real path/role only. */
function classifyArea(path: string, role: string): "backend" | "frontend" | "infra" | null {
  const p = path.toLowerCase();
  const base = p.split("/").pop() ?? p;
  if (
    p.includes("/.github/workflows/") ||
    p.startsWith(".github/workflows/") ||
    p.startsWith("infra/") ||
    p.includes("/infra/") ||
    p.startsWith("terraform/") ||
    p.startsWith("k8s/") ||
    p.startsWith("deploy/") ||
    p.startsWith("scripts/") ||
    base === "dockerfile" ||
    base.startsWith("docker-compose") ||
    base === "wrangler.toml" ||
    base === "vercel.json" ||
    base === "netlify.toml" ||
    base.endsWith(".tf") ||
    base.endsWith(".tfvars")
  )
    return "infra";
  if (
    role === "component" ||
    role === "page" ||
    role === "style" ||
    p.includes("/components/") ||
    p.startsWith("components/") ||
    p.endsWith(".css") ||
    p.endsWith(".scss") ||
    (p.startsWith("src/routes/") && !p.includes("/api/") && p.endsWith(".tsx"))
  )
    return "frontend";
  if (
    role === "route" ||
    role === "api" ||
    p.includes("/api/") ||
    p.startsWith("src/lib/") ||
    p.includes("/server/") ||
    p.startsWith("server/") ||
    p.startsWith("functions/")
  )
    return "backend";
  return null;
}

function findPath(root: GraphNode, id: string): GraphNode[] | null {
  if (root.id === id) return [];
  for (const child of childrenOf(root)) {
    const nested = findPath(child, id);
    if (nested) return [child, ...nested];
  }
  return null;
}

export function TeamWorkspaceGraph({
  workspaceId,
  workspaceName,
  repositories,
  members = [],
  signals = [],
  perspective,
  phase2 = null,
}: {
  workspaceId: string;
  workspaceName: string;
  repositories: WorkspaceRepo[];
  members?: WorkspaceMember[];
  signals?: WorkspaceSignalLite[];
  perspective: TeamPerspective;
  phase2?: Phase2Snapshot | null;
}) {
  const [view, setView] = useState<View>(perspective.graphView);
  const [focusedRepo, setFocusedRepo] = useState<string | null>(null);
  const [detailRoot, setDetailRoot] = useState<GraphNode | null>(null);
  const [path, setPath] = useState<GraphNode[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [inspected, setInspected] = useState<GraphNode | null>(null);
  const [depNode, setDepNode] = useState<GraphNode | null>(null);
  const [analyzingRepo, setAnalyzingRepo] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState("");
  const [staleRepo, setStaleRepo] = useState<string | null>(null);
  const [analyzedRepos, setAnalyzedRepos] = useState<Set<string>>(new Set());
  const [listMode, setListMode] = useState(false);
  const [graphZoom, setGraphZoom] = useState(1);
  const graphScrollRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  const suppressClickRef = useRef(false);
  const fitGraph = useCallback(() => {
    setGraphZoom(1);
    requestAnimationFrame(() => graphScrollRef.current?.scrollTo({ left: 0, top: 0 }));
  }, []);
  // Keyboard reset: "0" fits the graph again (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "0" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      )
        return;
      fitGraph();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fitGraph]);
  const onPanDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (graphZoom <= 1 || e.button !== 0) return;
    panRef.current = {
      x: e.clientX,
      y: e.clientY,
      left: graphScrollRef.current?.scrollLeft ?? 0,
      top: graphScrollRef.current?.scrollTop ?? 0,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
  };
  const onPanMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const el = graphScrollRef.current;
    if (!pan || !el) return;
    const dx = e.clientX - pan.x;
    const dy = e.clientY - pan.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) pan.moved = true;
    if (pan.moved) {
      el.scrollLeft = pan.left - dx;
      el.scrollTop = pan.top - dy;
    }
  };
  const endPan = () => {
    if (panRef.current?.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 50);
    }
    panRef.current = null;
  };
  const [inspectedTab, setInspectedTab] = useState<
    "code" | "architecture" | "impact" | "history" | "memory" | undefined
  >(undefined);
  const [focusedSnapshot, setFocusedSnapshot] = useState<RepositorySnapshot | null>(null);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState("");
  const [contextRows, setContextRows] = useState<WorkspaceContextRow[]>([]);
  const [contextSyncedAt, setContextSyncedAt] = useState<Date | null>(null);
  const [focusedRepoSyncedAt, setFocusedRepoSyncedAt] = useState<Date | null>(null);
  const focusedRepoSigRef = useRef("");
  const [error, setError] = useState("");

  useEffect(() => {
    setView(perspective.graphView);
    setFocusedRepo(null);
    setDetailRoot(null);
    setPath([]);
    setSelectedId(undefined);
    setInspected(null);
    setFocusedSnapshot(null);
    setError("");
  }, [perspective.id, perspective.graphView]);

  const repositorySignature = repositories
    .map((repo) => repo.repository_full_name)
    .sort()
    .join("\n");

  const loadContext = useCallback(
    async (silent = false) => {
      if (!repositorySignature) return;
      if (!silent) setContextLoading(true);
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/context`,
          { cache: "no-store" },
        );
        const data = (await readJsonSafe(response)) as {
          repositories?: WorkspaceContextRow[];
          error?: string;
        } | null;
        if (!data)
          throw new Error(
            "Workspace data failed to load — the server returned an error page instead of data. Please try again.",
          );
        if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
        setContextRows(data.repositories ?? []);
        setContextError("");
        setContextSyncedAt(new Date());
      } catch (cause) {
        // Silent ticks never wipe good rows or flash a new error.
        if (!silent)
          setContextError(
            cause instanceof Error ? cause.message : "Could not load workspace features.",
          );
      } finally {
        if (!silent) setContextLoading(false);
      }
    },
    [repositorySignature, workspaceId],
  );

  useEffect(() => {
    setContextRows([]);
    setContextError("");
    setContextSyncedAt(null);
    if (!repositorySignature) {
      setContextLoading(false);
      return;
    }
    void loadContext(false);
  }, [loadContext, repositorySignature]);

  // Living graph: silently re-read the workspace context every 60s so a
  // repo analyzed or changed elsewhere appears here without a reload.
  // Drill path/selection are untouched — only the underlying rows update.
  useLiveRefresh(() => void loadContext(true), 60_000);

  // Living focused repo: if a repo is drilled open, silently re-read its
  // snapshot every 60s so a re-analysis elsewhere updates the open graph
  // without resetting the drill path/selection.
  const loadFocusedSnapshot = useCallback(
    async (silent = false) => {
      const fullName = focusedRepo;
      if (!fullName) return;
      if (!silent) setLoadingRepo(true);
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/snapshot?repository=${encodeURIComponent(fullName)}`,
          { cache: "no-store" },
        );
        const data = (await readJsonSafe(response)) as {
          snapshot?: RepositorySnapshot;
          error?: string;
        } | null;
        if (!data)
          throw new Error(
            "Repository data failed to load — the server returned an error page instead of data. Please try again.",
          );
        if (!response.ok || !data.snapshot)
          throw new Error(apiErrorMessage(data, response.status));
        const snapshot = data.snapshot;
        const sig = JSON.stringify(snapshot.analysis?.files?.map((f: any) => [f.path, f.role]) ?? []);
        if (silent && sig === focusedRepoSigRef.current) return;
        focusedRepoSigRef.current = sig;
        const root =
          view === "repo" ? buildRepositoryGraph(snapshot) : buildSystemGraph(fullName, snapshot);
        if (!root)
          throw new Error(
            "This repository needs a fresh analysis before its System view is available.",
          );
        setDetailRoot(root);
        setFocusedSnapshot(snapshot);
        setFocusedRepoSyncedAt(new Date());
      } catch (cause) {
        if (!silent) {
          const message = cause instanceof Error ? cause.message : "";
          if (/not available|no completed analysis|fresh analysis/i.test(message)) {
            setStaleRepo(fullName);
            drillToRepo(fullName);
            setError("");
          } else {
            setError(message || "Could not load this repository.");
          }
        }
      } finally {
        if (!silent) setLoadingRepo(false);
      }
    },
    [focusedRepo, view, workspaceId],
  );

  useEffect(() => {
    if (focusedRepo) void loadFocusedSnapshot(false);
  }, [focusedRepo, loadFocusedSnapshot]);

  useLiveRefresh(() => void loadFocusedSnapshot(true), 60_000);

  const portfolioRoot = useMemo<GraphNode>(() => {
    const contexts = new Map(contextRows.map((row) => [row.repository_full_name, row]));
    const allRepoFulls = repositories.map((repo) => repo.repository_full_name);
    const filesByRepo = new Map<string, { path: string; role: string }[]>();
    for (const row of contextRows) {
      const files = list(record(record(row.context)["analysis"])["files"])
        .map((item) => ({ path: text(record(item)["path"]), role: text(record(item)["role"]) }))
        .filter((file) => file.path);
      filesByRepo.set(row.repository_full_name, files);
    }
    const allPaths = [...filesByRepo.values()].flatMap((files) => files.map((f) => f.path));
    // Shared service/resource maps first, so repo nodes below get real
    // connection counts (dependents) and service counts for their cards.
    const serviceRepos = new Map<string, { label: string; repos: Set<string> }>();
    const resourceRepos = new Map<string, { label: string; repos: Set<string> }>();
    const servicesByRepo = new Map<string, Set<string>>();
    for (const row of contextRows) {
      const analysis = record(record(row.context)["analysis"]);
      for (const item of list(analysis["services"])) {
        const service = record(item);
        const key = text(service["id"]) || text(service["name"]);
        if (!key) continue;
        const entry = serviceRepos.get(key) ?? {
          label: text(service["name"]) || key,
          repos: new Set<string>(),
        };
        entry.repos.add(row.repository_full_name);
        serviceRepos.set(key, entry);
        const own = servicesByRepo.get(row.repository_full_name) ?? new Set<string>();
        own.add(text(service["name"]) || key);
        servicesByRepo.set(row.repository_full_name, own);
      }
      for (const item of list(analysis["resources"])) {
        const resource = record(item);
        const name = text(resource["name"]) || text(resource["id"]);
        const service = text(resource["service"]);
        const kind = text(resource["kind"]) || text(resource["type"]);
        if (!name || !service || !kind) continue;
        const key = `${service}:${kind}:${name}`;
        const entry = resourceRepos.get(key) ?? {
          label: `${service} · ${name}`,
          repos: new Set<string>(),
        };
        entry.repos.add(row.repository_full_name);
        resourceRepos.set(key, entry);
      }
    }
    const connectedByRepo = new Map<string, Set<string>>();
    for (const entry of [...serviceRepos.values(), ...resourceRepos.values()]) {
      for (const repo of entry.repos) {
        const connected = connectedByRepo.get(repo) ?? new Set<string>();
        for (const other of entry.repos) if (other !== repo) connected.add(other);
        connectedByRepo.set(repo, connected);
      }
    }
    const makeRepoNode = (repo: WorkspaceRepo): GraphNode => {
      const row = contexts.get(repo.repository_full_name);
      const context = record(row?.context);
      const analysis = record(context["analysis"]);
      const paths = list(analysis["files"])
        .map((item) => text(record(item)["path"]))
        .filter(Boolean);
      const features = new Map<string, string[]>();
      for (const path of paths) {
        const label = featureLabel(path);
        features.set(label, [...(features.get(label) ?? []), path]);
      }
      const featureNodes: GraphNode[] = [...features.entries()]
        .slice(0, 24)
        .map(([label, featurePaths]) => ({
          id: `workspace:${workspaceId}:feature:${encodeURIComponent(repo.repository_full_name.toLowerCase())}:${encodeURIComponent(label.toLowerCase())}`,
          kind: "capability",
          label,
          summary: `${featurePaths.length} analyzed file${featurePaths.length === 1 ? "" : "s"}: ${featurePaths.slice(0, 5).join(", ")}`,
          owners: [`@${repo.contributor_github_login}`],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, files: featurePaths.length },
          repo: repo.repository_full_name,
          expandable: false,
        }));
      const connected = connectedByRepo.get(repo.repository_full_name) ?? new Set<string>();
      return {
        id: `workspace:${workspaceId}:repo:${encodeURIComponent(repo.repository_full_name.toLowerCase())}`,
        kind: "service",
        label: displayRepoLabel(repo.repository_full_name, allRepoFulls),
        summary: `${features.size} analyzed code areas · shared by @${repo.contributor_github_login}${row ? ` · snapshot ${new Date(row.snapshot_created_at).toLocaleDateString()}` : " · analysis unavailable"}`,
        owners: [`@${repo.contributor_github_login}`],
        dependencies: [],
        dependents: [...connected],
        blast: {
          ...emptyBlast,
          modules: featureNodes.length,
          files: paths.length,
          services: servicesByRepo.get(repo.repository_full_name)?.size ?? 0,
          level: connected.size >= 3 ? "High" : connected.size >= 2 ? "Moderate" : "Low",
        },
        repo: repo.repository_full_name,
        expandable: true,
        ...(paths.length > 0
          ? { analysisRef: { type: "repository" as const, key: repo.repository_full_name, paths } }
          : {}),
        children: featureNodes,
      };
    };
    const sortedRepos = repositories
      .slice()
      .sort((a, b) => a.repository_full_name.localeCompare(b.repository_full_name));
    const toSignalNode = (signal: WorkspaceSignalLite): GraphNode => ({
      id: `workspace:${workspaceId}:signal:${encodeURIComponent(signal.id)}`,
      kind: "capability",
      label: signal.title.slice(0, 46) || signal.source,
      summary: `${signal.source}${signal.repository_full_name ? ` · ${signal.repository_full_name}` : ""}${signal.actor ? ` · @${signal.actor}` : ""} · ${signal.summary.slice(0, 90)}`,
      owners: signal.actor ? [`@${signal.actor}`] : [],
      dependencies: [],
      dependents: [],
      blast: { ...emptyBlast, files: 1 },
      ...(signal.repository_full_name ? { repo: signal.repository_full_name } : {}),
      expandable: false,
    });
    const withSignals = (node: GraphNode): GraphNode => {
      const matching = signals
        .filter((signal) => signal.repository_full_name === node.repo)
        .slice(0, 4)
        .map(toSignalNode);
      if (!matching.length) return node;
      return { ...node, children: [...childrenOf(node), ...matching] };
    };
    const repoNodes = sortedRepos.map(makeRepoNode).map(withSignals);
    const totalFeatureCount = repoNodes.reduce((total, node) => total + childrenOf(node).length, 0);
    const linkedRepoNodes = (repoNames: string[], groupId: string) =>
      repoNames
        .map((name) => {
          const repo = repositories.find((item) => item.repository_full_name === name);
          return repo
            ? {
                ...makeRepoNode(repo),
                id: `${groupId}:repo:${encodeURIComponent(name.toLowerCase())}`,
              }
            : null;
        })
        .filter((node): node is GraphNode => Boolean(node));
    const sharedServices = [...serviceRepos.entries()]
      .filter(([, value]) => value.repos.size > 1)
      .map(([key, value]) => {
        const id = `workspace:${workspaceId}:shared-service:${encodeURIComponent(key.toLowerCase())}`;
        return {
          id,
          kind: "service" as const,
          label: value.label,
          summary: `Analyzed in ${value.repos.size} shared repositories.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: value.repos.size },
          expandable: true,
          children: linkedRepoNodes([...value.repos], id),
        };
      });
    // Company Graph areas, all derived from the analyzed files above:
    // Features (aggregated feature groups across repos), Services (shared
    // services below), Backend / Frontend / Infra (repos by classified area).
    // Empty areas are omitted — nothing here is invented.
    const featuresId = `workspace:${workspaceId}:features`;
    const featureGroups = new Map<string, { files: string[]; repos: Set<string> }>();
    for (const [full, files] of filesByRepo) {
      for (const file of files) {
        const label = featureLabel(file.path);
        const group = featureGroups.get(label) ?? { files: [], repos: new Set<string>() };
        group.files.push(file.path);
        group.repos.add(full);
        featureGroups.set(label, group);
      }
    }
    const featureChildren: GraphNode[] = [...featureGroups.entries()]
      .sort((a, b) => b[1].files.length - a[1].files.length)
      .slice(0, 24)
      .map(([label, group]) => {
        const id = `${featuresId}:feature:${encodeURIComponent(label.toLowerCase())}`;
        return {
          id,
          kind: "capability" as const,
          label,
          summary: `${group.files.length} analyzed files across ${group.repos.size} repositories`,
          owners: [],
          dependencies: [],
          dependents: [...group.repos],
          blast: { ...emptyBlast, files: group.files.length, services: group.repos.size },
          expandable: true,
          analysisRef: { type: "repository" as const, key: id, paths: group.files },
          children: linkedRepoNodes([...group.repos], id),
        };
      });
    const featuresGroup: GraphNode | null = featureChildren.length
      ? {
          id: featuresId,
          kind: "domain",
          label: "Features",
          summary: `${featureChildren.length} feature areas across the company's analyzed repositories.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: featureChildren.length, files: allPaths.length },
          expandable: true,
          ...(allPaths.length > 0
            ? { analysisRef: { type: "repository" as const, key: featuresId, paths: allPaths } }
            : {}),
          children: featureChildren,
        }
      : null;
    const areaChildren = (bucketId: string, byRepo: Map<string, string[]>): GraphNode[] =>
      [...byRepo.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([full, paths]) => {
          const repo = repositories.find((item) => item.repository_full_name === full);
          if (!repo) return [];
          const node = makeRepoNode(repo);
          return [
            {
              ...node,
              id: `${bucketId}:repo:${encodeURIComponent(full.toLowerCase())}`,
              blast: { ...node.blast, files: paths.length },
              analysisRef: { type: "repository" as const, key: full, paths },
            },
          ];
        });
    const areaGroups = (["backend", "frontend", "infra"] as const).map((area) => {
      const byRepo = new Map<string, string[]>();
      for (const [full, files] of filesByRepo) {
        const paths = files
          .filter((f) => classifyArea(f.path, f.role) === area)
          .map((f) => f.path);
        if (paths.length) byRepo.set(full, paths);
      }
      if (!byRepo.size) return null;
      const id = `workspace:${workspaceId}:${area}`;
      const paths = [...byRepo.values()].flat();
      const label = area === "infra" ? "Infra" : area === "backend" ? "Backend" : "Frontend";
      return {
        id,
        kind: "domain" as const,
        label,
        summary: `${byRepo.size} repositories · ${paths.length} analyzed ${area} files.`,
        owners: [],
        dependencies: [],
        dependents: [],
        blast: { ...emptyBlast, services: byRepo.size, files: paths.length },
        expandable: true,
        analysisRef: { type: "repository" as const, key: id, paths },
        children: areaChildren(id, byRepo),
      } satisfies GraphNode;
    });
    const [backendGroup, frontendGroup, infraGroup] = areaGroups;
    const serviceGroup: GraphNode | null = sharedServices.length
      ? {
          id: `workspace:${workspaceId}:shared-services`,
          kind: "domain",
          label: "Services",
          summary: `${sharedServices.length} services detected in more than one repository.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: sharedServices.length },
          expandable: true,
          ...(allPaths.length > 0
            ? { analysisRef: { type: "repository" as const, key: `workspace:${workspaceId}:shared-services`, paths: allPaths } }
            : {}),
          children: sharedServices,
        }
      : null;
    const systemChildren = [
      featuresGroup,
      serviceGroup,
      backendGroup,
      frontendGroup,
      infraGroup,
    ].filter((node): node is GraphNode => Boolean(node));
    return {
      id: `workspace:${workspaceId}`,
      kind: "org",
      label: view === "system" ? `${workspaceName} system` : workspaceName,
      summary:
        view === "system"
          ? `${repositories.length} repositories · ${members.length} people · ${contextRows.length} analyzed snapshots · ${sharedServices.length} shared services.`
          : `${repositories.length} repositories · ${members.length} people.`,
      owners: [],
      dependencies: [],
      dependents: [],
      blast: {
        ...emptyBlast,
        services: repositories.length,
        teams: members.length,
        modules: totalFeatureCount,
      },
      expandable: true,
      // Repo view: the repositories themselves around the company center —
      // company in the middle, its repos around it (like single-repo:
      // org center, domains around it). System view: the five categories.
      ...(allPaths.length > 0
        ? { analysisRef: { type: "repository" as const, key: workspaceId, paths: allPaths } }
        : {}),
      children: view === "system" ? [...systemChildren] : [...repoNodes],
    };
  }, [contextRows, repositories, members, signals, view, workspaceId, workspaceName]);

  const graphRoot = detailRoot ?? portfolioRoot;
  const center = path.at(-1) ?? graphRoot;
  const nodes = childrenOf(center);

  const { allNodes, parentOf } = useMemo(() => {
    const allNodes = new Map<string, GraphNode>();
    const parentOf = new Map<string, string>();
    const walk = (n: GraphNode, parentId?: string) => {
      allNodes.set(n.id, n);
      if (parentId) parentOf.set(n.id, parentId);
      for (const child of childrenOf(n)) walk(child, n.id);
    };
    walk(graphRoot);
    return { allNodes, parentOf };
  }, [graphRoot]);

  // Compact list rows: one per repository (deduped across tree views).
  const repoListRows = useMemo(() => {
    const byRepo = new Map<string, GraphNode>();
    for (const n of allNodes.values()) {
      if (n.kind === "service" && n.repo && !byRepo.has(n.repo)) byRepo.set(n.repo, n);
    }
    return [...byRepo.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [allNodes]);

  const depModel = useMemo(
    () =>
      depNode
        ? buildDependencyModel(depNode, {
            contextRows,
            snapshotAnalysis: focusedSnapshot?.analysis,
            snapshotRepo: focusedRepo ?? focusedSnapshot?.repository?.full_name ?? null,
            allNodes,
            parentOf,
            allRepoFulls: repositories.map((r) => r.repository_full_name),
          })
        : null,
    [depNode, contextRows, focusedSnapshot, focusedRepo, allNodes, parentOf, repositories],
  );

  const centerRepoFull =
    !detailRoot && center.kind === "service" ? center.repo : undefined;
  const centerLink = centerRepoFull
    ? repositories.find((item) => item.repository_full_name === centerRepoFull)
    : undefined;
  const centerAnalyzed = centerRepoFull
    ? (!!centerLink?.ingestion_id || analyzedRepos.has(centerRepoFull)) &&
      staleRepo !== centerRepoFull
    : false;
  const showAnalyzeBar = !!centerRepoFull && !centerAnalyzed;

  const nodeSignals = useMemo(() => {
    const map: Record<string, NodeSignal> = {};
    for (const candidate of [graphRoot, ...nodes]) {
      const paths = nodePaths(candidate);
      const matches =
        phase2?.health.filter((part) =>
          paths.some((pathValue) => pathMatches(pathValue, part.path)),
        ) ?? [];
      const weakest = matches.reduce(
        (low: (typeof matches)[number] | null, part) =>
          !low || part.score < low.score ? part : low,
        null,
      );
      const calibration = calibrationForPaths(phase2?.risk ?? null, paths);
      if (!weakest && !calibration) continue;
      map[candidate.id] = {
        ...(weakest ? { score: weakest.score, label: weakest.label } : {}),
        ...(calibration
          ? { accuracy: calibration.accuracy, calibration: calibration.calibration }
          : {}),
      };
    }
    return map;
  }, [phase2, graphRoot, nodes]);
  const childKind = (nodes[0]?.kind ?? "module") as NodeKind;
  const openIds = new Set([graphRoot.id, ...path.map((node) => node.id)]);

  function changeView(next: View) {
    setView(next);
    setFocusedRepo(null);
    setDetailRoot(null);
    setPath([]);
    setSelectedId(undefined);
    setInspected(null);
    setDepNode(null);
    setStaleRepo(null);
    setAnalyzeError("");
    setError("");
  }

  function drillToRepo(fullName: string) {
    setAnalyzeError("");
    const target = [...allNodes.values()].find(
      (n) => n.repo === fullName && n.kind === "service",
    );
    if (!target) return;
    const nextPath = findPath(graphRoot, target.id);
    if (nextPath) {
      setPath(nextPath);
      setSelectedId(target.id);
    }
  }

  async function analyzeRepo(fullName: string) {
    const [owner, repoName] = fullName.split("/");
    if (!owner || !repoName) return;
    setAnalyzingRepo(fullName);
    setAnalyzeError("");
    setError("");
    try {
      const response = await fetch("/api/integrations/github/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ owner, repo: repoName }),
      });
      const data = (await readJsonSafe(response)) as (RepositorySnapshot & {
        ingestionId?: string;
        error?: string;
      }) | null;
      if (!data)
        throw new Error(
          "Analysis failed — the server returned an error page instead of data. Please try again.",
        );
      if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
      const payload = data;
      const root =
        view === "repo" ? buildRepositoryGraph(payload) : buildSystemGraph(fullName, payload);
      if (!root) throw new Error("Analysis finished but no graph could be built from it.");
      setAnalyzedRepos((prev) => new Set(prev).add(fullName));
      setStaleRepo((cur) => (cur === fullName ? null : cur));
      setFocusedRepo(fullName);
      setDetailRoot(root);
      setPath([]);
      setSelectedId(root.id);
      setInspected(null);
      setFocusedSnapshot(payload);
      // Persist the workspace link so this analysis survives a reload.
      if (payload.ingestionId) {
        try {
          const linkRes = await fetch(
            `/api/team/workspaces/${encodeURIComponent(workspaceId)}/repositories`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ repository: fullName, ingestionId: payload.ingestionId }),
            },
          );
          const linkData = (await readJsonSafe(linkRes)) as { error?: string } | null;
          if (!linkRes.ok)
            setError(
              `Analysis is open, but saving it to the workspace failed: ${apiErrorMessage(linkData, linkRes.status)}`,
            );
        } catch {
          setError("Analysis is open, but saving it to the workspace failed. Refresh to retry.");
        }
      }
    } catch (error) {
      setAnalyzeError(error instanceof Error ? error.message : "Analysis failed.");
    } finally {
      setAnalyzingRepo(null);
    }
  }

  async function openRepository(fullName: string) {
    const repo = repositories.find((item) => item.repository_full_name === fullName);
    const analyzed = !!repo?.ingestion_id || analyzedRepos.has(fullName);
    if (!repo || !analyzed) {
      // No saved analysis: become the center (live signals around the repo)
      // and offer analyze-on-demand instead of a dead-end error.
      drillToRepo(fullName);
      return;
    }
    setLoadingRepo(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/snapshot?repository=${encodeURIComponent(fullName)}`,
        { cache: "no-store" },
      );
      const data = (await readJsonSafe(response)) as {
        snapshot?: RepositorySnapshot;
        error?: string;
      } | null;
      if (!data)
        throw new Error(
          "Repository data failed to load — the server returned an error page instead of data. Please try again.",
        );
      if (!response.ok || !data.snapshot)
        throw new Error(apiErrorMessage(data, response.status));
      const snapshot = data.snapshot;
      const root =
        view === "repo" ? buildRepositoryGraph(snapshot) : buildSystemGraph(fullName, snapshot);
      if (!root)
        throw new Error(
          "This repository needs a fresh analysis before its System view is available.",
        );
      setFocusedRepo(fullName);
      setDetailRoot(root);
      setPath([]);
      setSelectedId(root.id);
      setInspected(null);
      setFocusedSnapshot(snapshot);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      if (/not available|no completed analysis|fresh analysis/i.test(message)) {
        // Linked analysis went stale: drill to the repo and offer re-analyze.
        setStaleRepo(fullName);
        drillToRepo(fullName);
        setError("");
      } else {
        setError(message || "Could not load this repository.");
      }
    } finally {
      setLoadingRepo(false);
    }
  }

  function selectNode(node: GraphNode) {
    if (!detailRoot && node.repo) {
      const link = repositories.find((item) => item.repository_full_name === node.repo);
      const analyzed = !!link?.ingestion_id || analyzedRepos.has(node.repo);
      if (analyzed && staleRepo !== node.repo) {
        void openRepository(node.repo);
        return;
      }
      // Unanalyzed or stale: become the center — real signals around the
      // repo, with the analyze bar offering the fix. Never a dead end.
      const nextPath = findPath(graphRoot, node.id);
      if (nextPath) {
        setPath(nextPath);
        setSelectedId(node.id);
      }
      return;
    }
    const nextPath = findPath(graphRoot, node.id);
    if (nextPath) {
      setPath(nextPath);
      setSelectedId(node.id);
    }
  }

  function backToWorkspace() {
    setFocusedRepo(null);
    setDetailRoot(null);
    setPath([]);
    setSelectedId(undefined);
    setInspected(null);
    setDepNode(null);
    setStaleRepo(null);
    setAnalyzeError("");
    setFocusedSnapshot(null);
    setError("");
  }

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex flex-nowrap items-center justify-between gap-3 overflow-hidden px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-primary shrink-0">
            {view === "repo" ? <GitBranch className="size-4" /> : <Layers3 className="size-4" />}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-foreground">
              {focusedRepo ?? (view === "system" ? "Company graph" : "Shared repo")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {focusedRepo
                ? `${view === "repo" ? "Repository" : "System"} map · back to all repositories`
                : `${perspective.name} · ${view === "system" ? "Features, services, backend, frontend and infra across every repository" : "Every shared repository around the company"}`}
            </p>
          </div>
        </div>
        {!focusedRepo && (
          <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Graph view">
            <button
              type="button"
              aria-pressed={view === "system"}
              onClick={() => changeView("system")}
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-[background-color,color,box-shadow] duration-150 ${view === "system" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
            >
              Company Graph
            </button>
            <button
              type="button"
              aria-pressed={view === "repo"}
              onClick={() => changeView("repo")}
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-[background-color,color,box-shadow] duration-150 ${view === "repo" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
            >
              Shared Repo
            </button>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1.5">
          {repositories.length > 6 && !focusedRepo && (
            <button
              type="button"
              aria-pressed={listMode}
              onClick={() => setListMode((v) => !v)}
              className={`min-h-8 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-colors ${listMode ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground ring-border hover:text-foreground"}`}
            >
              List
            </button>
          )}
          <button
            type="button"
            aria-label="Zoom out"
            disabled={graphZoom <= 1}
            onClick={() => setGraphZoom((z) => Math.max(1, +(z / 1.4).toFixed(2)))}
            className="text-muted-foreground hover:text-foreground ring-border min-h-8 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-colors disabled:opacity-40"
          >
            −
          </button>
          {graphZoom > 1 && (
            <span className="text-muted-foreground min-w-10 text-center font-mono text-[11px]">
              {Math.round(graphZoom * 100)}%
            </span>
          )}
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setGraphZoom((z) => Math.min(2.6, +(z * 1.4).toFixed(2)))}
            className="text-muted-foreground hover:text-foreground ring-border min-h-8 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-colors"
          >
            +
          </button>
          <button
            type="button"
            onClick={fitGraph}
            className="text-muted-foreground hover:text-foreground ring-border min-h-8 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-colors"
          >
            Fit to View
          </button>
        </div>
      </header>
      {!focusedRepo && path.length > 0 && (
        <nav
          aria-label="Graph path"
          className="flex items-center gap-1.5 overflow-x-auto border-b border-border px-4 py-2 text-xs whitespace-nowrap"
        >
          <button type="button" onClick={() => setPath([])} className="text-primary hover:underline">
            {workspaceName}
          </button>
          {path.map((node, i) => (
            <span key={node.id} className="flex items-center gap-1.5">
              <span className="text-muted-foreground">›</span>
              <button
                type="button"
                onClick={() => setPath(path.slice(0, i + 1))}
                className={
                  i === path.length - 1
                    ? "font-semibold text-foreground"
                    : "text-primary hover:underline"
                }
              >
                {node.label}
              </button>
            </span>
          ))}
        </nav>
      )}
      {focusedRepo && (
        <div className="flex items-center gap-2 border-b border-border bg-background/50 px-4 py-2 text-xs sm:px-5">
          {focusedRepoSyncedAt && (
            <span className="flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
              <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
              Live — auto-refreshes every 60s · synced{" "}
              {focusedRepoSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <button
            onClick={backToWorkspace}
            className="inline-flex items-center gap-1.5 text-primary hover:underline"
          >
            <ArrowLeft className="size-3.5" /> All repositories
          </button>
          <span className="text-muted-foreground">/ {focusedRepo}</span>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="border-b border-destructive/20 bg-destructive/5 px-5 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {loadingRepo && (
        <div className="flex items-center gap-2 border-b border-border px-5 py-3 text-xs text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> Opening repository graph…
        </div>
      )}
      {view === "system" && contextLoading && !focusedRepo && (
        <div className="flex items-center gap-2 border-b border-border px-5 py-2.5 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" /> Loading shared repository features…
        </div>
      )}
      {view === "system" && contextError && !focusedRepo && (
        <p role="status" className="border-b border-border px-5 py-2 text-xs text-muted-foreground">
          Feature summary unavailable. Repository drill-down is still available.
        </p>
      )}
      {view === "system" && !contextLoading && !focusedRepo && contextSyncedAt && (
        <p
          className="border-b border-border px-5 py-1.5 text-[11px] text-emerald-300/90"
          aria-live="polite"
        >
          <span className="mr-1.5 inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
          Live — auto-refreshes every 60s · synced{" "}
          {contextSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </p>
      )}
      {repositories.length === 0 ? (
        <div className="grid min-h-60 place-items-center px-6 text-center text-sm text-muted-foreground">
          Add repositories to this workspace to see its graph.
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[256px_minmax(0,1fr)]">
          <TreePanel
            root={graphRoot}
            activeId={center.id}
            openIds={openIds}
            onSelect={selectNode}
          />
          <div className="relative h-full min-h-0 min-w-0">
            {listMode && !detailRoot ? (
              <div className="h-full min-h-0 overflow-y-auto p-4">
                <div className="mx-auto max-w-3xl space-y-2">
                  {repoListRows.map((n) => {
                    const files = n.analysisRef?.paths.length ?? n.blast.files;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setListMode(false);
                          if (n.repo) void openRepository(n.repo);
                        }}
                        className="hover:border-primary/50 flex w-full items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-left transition-colors"
                      >
                        <span className="max-w-[220px] truncate text-sm font-semibold">{n.label}</span>
                        <span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[11px]">
                          {n.repo}
                        </span>
                        <span className="text-muted-foreground shrink-0 font-mono text-[11px]">
                          {files > 0
                            ? `${files} files · ${n.dependents.length} importers · ${n.blast.level} impact`
                            : "Not analyzed yet"}
                        </span>
                      </button>
                    );
                  })}
                  {!repoListRows.length && (
                    <p className="text-muted-foreground px-3 py-6 text-sm">No repositories in analyzed data.</p>
                  )}
                </div>
              </div>
            ) : nodes.length ? (
              // Scrollable pan/zoom stage around the same GraphCanvas:
              // zooming enlarges the frame so the stage scrolls and drags;
              // Fit to View (or pressing 0) resets to the fitted view.
              // The team graph IS the single-repo graph: same GraphCanvas,
              // same center-swap behavior. Portfolio center = the company,
              // children around it = its repositories (repo view) or the
              // five system categories (system view); clicking a repository
              // opens its full single-repo map, clicking anything else makes
              // it the center with its children around it.
              <div
                ref={graphScrollRef}
                className="h-full w-full overflow-auto"
                style={graphZoom > 1 ? { cursor: "grab" } : undefined}
                onPointerDown={onPanDown}
                onPointerMove={onPanMove}
                onPointerUp={endPan}
                onClickCapture={(e) => {
                  if (suppressClickRef.current) {
                    e.preventDefault();
                    e.stopPropagation();
                    suppressClickRef.current = false;
                  }
                }}
              >
                <div
                  className="relative"
                  style={{ width: `${graphZoom * 100}%`, height: `${graphZoom * 100}%` }}
                >
                  <GraphCanvas
                    center={center}
                    nodes={nodes}
                    childKind={childKind}
                    onSelect={selectNode}
                    onInspect={(node) => {
                      setInspectedTab(undefined);
                      setInspected(node);
                    }}
                    onDependencies={(node) => setDepNode(node)}
                    compactCards
                    selectedId={selectedId}
                    technical={false}
                    nodeSignals={nodeSignals}
                  />
                </div>
              </div>
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-muted-foreground">
                {focusedRepo
                  ? "No graph details are available at this level."
                  : "Open Repositories to browse the full company system."}
              </div>
            )}
            {showAnalyzeBar && centerRepoFull && (
              <div
                className="border-border bg-surface/95 absolute left-1/2 z-20 -translate-x-1/2 rounded-2xl border p-4 shadow-2xl"
                style={{ top: 12, width: "min(540px, calc(100% - 2rem))" }}
              >
                <p className="text-sm font-semibold">
                  {center.label} —{" "}
                  {staleRepo === centerRepoFull ? "analysis needs refresh" : "not analyzed yet"}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {centerRepoFull} · {center.owners.join(", ") || "workspace repository"}
                  {nodes.length > 0
                    ? ` · ${nodes.length} live signal${nodes.length === 1 ? "" : "s"} shown around it`
                    : " · no live signals yet"}
                </p>
                <button
                  type="button"
                  disabled={analyzingRepo === centerRepoFull}
                  onClick={() => void analyzeRepo(centerRepoFull)}
                  className="bg-primary text-primary-foreground mt-3 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {analyzingRepo === centerRepoFull
                    ? "Analyzing… this can take a minute"
                    : staleRepo === centerRepoFull
                      ? "Re-analyze repository"
                      : "Analyze repository"}
                </button>
                {analyzeError && analyzingRepo !== centerRepoFull && (
                  <p className="text-destructive mt-2 text-xs">{analyzeError}</p>
                )}
              </div>
            )}
            <TeamNodeInspector
              node={inspected}
              open={inspected !== null}
              initialTab={inspectedTab}
              onClose={() => {
                setInspected(null);
                setInspectedTab(undefined);
              }}
              workspaceId={workspaceId}
              workspaceName={workspaceName}
              repositories={repositories}
              members={members}
              signals={signals}
              contextRows={contextRows}
              phase2={phase2}
              focusedSnapshot={focusedSnapshot}
              nodeSignal={inspected ? nodeSignals[inspected.id] : undefined}
            />
          </div>
        </div>
      )}
      {/* (^) dependency ribbon: full-section view, like the reference focus view */}
      {depNode && depModel && (
        <DependencyRibbon
          model={depModel}
          onClose={() => setDepNode(null)}
          onOpenRepo={(full) => {
            setDepNode(null);
            void openRepository(full);
          }}
        />
      )}
    </section>
  );
}



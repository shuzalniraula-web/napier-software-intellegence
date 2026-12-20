import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, GitBranch, Layers3, LoaderCircle } from "lucide-react";
import { GraphCanvas, type NodeSignal } from "@/components/graph/GraphCanvas";
import { nodePaths } from "@/lib/node-evidence";
import { pathMatches } from "@/lib/part-health";
import { calibrationForPaths } from "@/lib/calibrated-risk";
import type { Phase2Snapshot } from "@/lib/phase2";
import { TreePanel } from "@/components/graph/TreePanel";
import { TeamNodeInspector } from "@/components/graph/TeamNodeInspector";
import { childrenOf, type GraphNode, type NodeKind } from "@/lib/graph-data";
import { buildRepositoryGraph, type RepositorySnapshot } from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";
import type { TeamPerspective } from "@/lib/team-perspectives";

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
  const [inspectedTab, setInspectedTab] = useState<
    "code" | "architecture" | "impact" | "history" | "memory" | undefined
  >(undefined);
  const [focusedSnapshot, setFocusedSnapshot] = useState<RepositorySnapshot | null>(null);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState("");
  const [contextRows, setContextRows] = useState<WorkspaceContextRow[]>([]);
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

  useEffect(() => {
    let live = true;
    setContextRows([]);
    setContextError("");
    if (!repositorySignature) {
      setContextLoading(false);
      return;
    }
    setContextLoading(true);
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/context`)
      .then(async (response) => {
        const data = (await response.json()) as {
          repositories?: WorkspaceContextRow[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? "Could not load workspace features.");
        if (live) setContextRows(data.repositories ?? []);
      })
      .catch((cause) => {
        if (live)
          setContextError(
            cause instanceof Error ? cause.message : "Could not load workspace features.",
          );
      })
      .finally(() => {
        if (live) setContextLoading(false);
      });
    return () => {
      live = false;
    };
  }, [repositorySignature, workspaceId]);

  const portfolioRoot = useMemo<GraphNode>(() => {
    const contexts = new Map(contextRows.map((row) => [row.repository_full_name, row]));
    const allRepoFulls = repositories.map((repo) => repo.repository_full_name);
    const allPaths = contextRows.flatMap((row) =>
      list(record(record(row.context)["analysis"])["files"])
        .map((item) => text(record(item)["path"]))
        .filter(Boolean),
    );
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
    const signalNodes = signals.slice(0, 24).map(toSignalNode);
    const signalGroup: GraphNode | null = signalNodes.length
      ? {
          id: `workspace:${workspaceId}:signals`,
          kind: "domain",
          label: "Live signals",
          summary: `${signals.length} signal${signals.length === 1 ? "" : "s"} across the workspace.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: signals.length },
          expandable: true,
          ...(allPaths.length > 0
            ? { analysisRef: { type: "repository" as const, key: `workspace:${workspaceId}:signals`, paths: allPaths } }
            : {}),
          children: signalNodes,
        }
      : null;
    const totalFeatureCount = repoNodes.reduce((total, node) => total + childrenOf(node).length, 0);
    const memberNodes: GraphNode[] = members.map((member) => {
      const owned = repositories.filter(
        (repo) => repo.contributor_github_user_id === member.github_user_id,
      );
      return {
        id: `workspace:${workspaceId}:member:${encodeURIComponent(member.github_user_id)}`,
        kind: "capability",
        label: `@${member.github_login}`,
        summary: `${member.role.replace(/_/g, " ")}${member.team_name ? ` · ${member.team_name}` : ""}${member.technical_lead ? " · technical lead" : ""} · ${owned.length} connected ${owned.length === 1 ? "repository" : "repositories"}`,
        owners: [`@${member.github_login}`],
        dependencies: owned.map((repo) => repo.repository_full_name),
        dependents: [],
        blast: { ...emptyBlast, services: owned.length, teams: member.team_name ? 1 : 0 },
        ...(owned[0] ? { repo: owned[0].repository_full_name } : {}),
        expandable: false,
      };
    });
    const peopleGroup: GraphNode | null = memberNodes.length
      ? {
          id: `workspace:${workspaceId}:people`,
          kind: "domain",
          label: "People",
          summary: `${memberNodes.length} member${memberNodes.length === 1 ? "" : "s"} connecting their work into this system.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, teams: memberNodes.length },
          expandable: true,
          ...(allPaths.length > 0
            ? { analysisRef: { type: "repository" as const, key: `workspace:${workspaceId}:people`, paths: allPaths } }
            : {}),
          children: memberNodes,
        }
      : null;
    const grouping = new Map<string, WorkspaceRepo[]>();
    for (const repo of repositories) {
      const key = repo.repository_full_name.split("/")[0] || "GitHub";
      grouping.set(key, [...(grouping.get(key) ?? []), repo]);
    }
    const ownerGroups: GraphNode[] = [...grouping.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([groupName, groupRepos]) => ({
        id: `workspace:${workspaceId}:group:${encodeURIComponent(groupName.toLowerCase())}`,
        kind: "domain",
        label: groupName,
        summary: `${groupRepos.length} shared ${groupRepos.length === 1 ? "repository" : "repositories"}`,
        owners: [`@${groupName}`],
        dependencies: [],
        dependents: [],
        blast: { ...emptyBlast, services: groupRepos.length },
        expandable: true,
        children: groupRepos
          .slice()
          .sort((a, b) => a.repository_full_name.localeCompare(b.repository_full_name))
          .map((repo) => withSignals(makeRepoNode(repo))),
      }));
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
    const sharedResources = [...resourceRepos.entries()]
      .filter(([, value]) => value.repos.size > 1)
      .map(([key, value]) => {
        const id = `workspace:${workspaceId}:shared-resource:${encodeURIComponent(key.toLowerCase())}`;
        return {
          id,
          kind: "capability" as const,
          label: value.label,
          summary: `The same analyzed ${key.split(":")[1]} resource appears in ${value.repos.size} shared repositories.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: value.repos.size },
          expandable: true,
          children: linkedRepoNodes([...value.repos], id),
        };
      });
    const componentsId = `workspace:${workspaceId}:components`;
    const components: GraphNode = {
      id: componentsId,
      kind: "domain",
      label: "Repositories",
      summary: `${repositories.length} repositories with analyzed code areas; open any repository for its full map.`,
      owners: [],
      dependencies: [],
      dependents: [],
      blast: { ...emptyBlast, services: repositories.length },
      expandable: true,
      ...(allPaths.length > 0
        ? { analysisRef: { type: "repository" as const, key: componentsId, paths: allPaths } }
        : {}),
      children: ownerGroups,
    };
    const serviceGroup: GraphNode | null = sharedServices.length
      ? {
          id: `workspace:${workspaceId}:shared-services`,
          kind: "domain",
          label: "Shared services",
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
    const resourceGroup: GraphNode | null = sharedResources.length
      ? {
          id: `workspace:${workspaceId}:shared-resources`,
          kind: "domain",
          label: "Shared data",
          summary: `${sharedResources.length} service-and-resource pairs detected in more than one repository.`,
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { ...emptyBlast, services: sharedResources.length },
          expandable: true,
          ...(allPaths.length > 0
            ? { analysisRef: { type: "repository" as const, key: `workspace:${workspaceId}:shared-resources`, paths: allPaths } }
            : {}),
          children: sharedResources,
        }
      : null;
    const systemChildren = [
      components,
      serviceGroup,
      resourceGroup,
      peopleGroup,
      signalGroup,
    ].filter((node): node is GraphNode => Boolean(node));
    return {
      id: `workspace:${workspaceId}`,
      kind: "org",
      label: view === "system" ? `${workspaceName} system` : workspaceName,
      summary:
        view === "system"
          ? `${repositories.length} repositories · ${members.length} people · ${contextRows.length} analyzed snapshots · ${sharedServices.length + sharedResources.length} evidence-backed shared connections.`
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
    setError("");
  }

  async function openRepository(fullName: string) {
    const repo = repositories.find((item) => item.repository_full_name === fullName);
    if (!repo?.ingestion_id) {
      setError("This repository does not have a saved analysis yet.");
      return;
    }
    setLoadingRepo(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/snapshot?repository=${encodeURIComponent(fullName)}`,
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load this repository.");
      const snapshot = data.snapshot as RepositorySnapshot;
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
      setError(cause instanceof Error ? cause.message : "Could not load this repository.");
    } finally {
      setLoadingRepo(false);
    }
  }

  function selectNode(node: GraphNode) {
    if (!detailRoot && node.repo) {
      void openRepository(node.repo);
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
    setFocusedSnapshot(null);
    setError("");
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex flex-nowrap items-center justify-between gap-3 overflow-hidden px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-primary shrink-0">
            {view === "repo" ? <GitBranch className="size-4" /> : <Layers3 className="size-4" />}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-foreground">
              {focusedRepo ?? (view === "system" ? "Workspace system" : "Repository graph")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {focusedRepo
                ? `${view === "repo" ? "Repository" : "System"} map · back to all repositories`
                : `${perspective.name} · ${view === "system" ? "Company-wide view of repositories, code areas and shared connections" : "Browse shared repositories by GitHub owner"}`}
            </p>
          </div>
        </div>
        {!focusedRepo && (
          <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Graph view">
            <button
              type="button"
              aria-pressed={view === "repo"}
              onClick={() => changeView("repo")}
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-[background-color,color,box-shadow] duration-150 ${view === "repo" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
            >
              Ownership Ring
            </button>
            <button
              type="button"
              aria-pressed={view === "system"}
              onClick={() => changeView("system")}
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap ring-1 transition-[background-color,color,box-shadow] duration-150 ${view === "system" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
            >
              Cross-Repo Matrix
            </button>
          </div>
        )}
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
          <div className="relative min-w-0">
            {nodes.length ? (
              // The team graph IS the single-repo graph: same GraphCanvas,
              // same center-swap behavior. Portfolio center = the company,
              // children around it = its repositories (repo view) or the
              // five system categories (system view); clicking a repository
              // opens its full single-repo map, clicking anything else makes
              // it the center with its children around it.
              <GraphCanvas
                center={center}
                nodes={nodes}
                childKind={childKind}
                onSelect={selectNode}
                onInspect={(node) => {
                  setInspectedTab(undefined);
                  setInspected(node);
                }}
                onDependencies={(node) => {
                  setInspectedTab("impact");
                  setInspected(node);
                }}
                selectedId={selectedId}
                technical={false}
                nodeSignals={nodeSignals}
              />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-muted-foreground">
                {focusedRepo
                  ? "No graph details are available at this level."
                  : "Open Repositories to browse the full company system."}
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
    </section>
  );
}


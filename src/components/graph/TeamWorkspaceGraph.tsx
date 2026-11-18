import { useMemo, useState } from "react";
import { ArrowLeft, GitBranch, Layers3, LoaderCircle } from "lucide-react";
import { GraphCanvas } from "@/components/graph/GraphCanvas";
import { TreePanel } from "@/components/graph/TreePanel";
import { childrenOf, type GraphNode, type NodeKind } from "@/lib/graph-data";
import { buildRepositoryGraph, type RepositorySnapshot } from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";

type WorkspaceRepo = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
  added_at: string;
  updated_at: string;
};
type View = "repo" | "system";

const emptyBlast = { services: 0, modules: 0, files: 0, teams: 0, level: "Low" as const };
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
}: {
  workspaceId: string;
  workspaceName: string;
  repositories: WorkspaceRepo[];
}) {
  const [view, setView] = useState<View>("repo");
  const [focusedRepo, setFocusedRepo] = useState<string | null>(null);
  const [detailRoot, setDetailRoot] = useState<GraphNode | null>(null);
  const [path, setPath] = useState<GraphNode[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [inspected, setInspected] = useState<GraphNode | null>(null);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [error, setError] = useState("");

  const portfolioRoot = useMemo<GraphNode>(() => {
    const repoNodes: GraphNode[] = repositories
      .slice()
      .sort((a, b) => a.repository_full_name.localeCompare(b.repository_full_name))
      .map((repo) => ({
        id: `workspace:${workspaceId}:repo:${encodeURIComponent(repo.repository_full_name.toLowerCase())}`,
        kind: "service",
        label: repo.repository_full_name,
        summary: `${repo.ingestion_id ? "Open repository map" : "Analysis unavailable"} · shared by @${repo.contributor_github_login}`,
        owners: [`@${repo.contributor_github_login}`],
        dependencies: [],
        dependents: [],
        blast: { ...emptyBlast },
        repo: repo.repository_full_name,
        expandable: true,
      }));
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
          .map((repo) => ({
            id: `workspace:${workspaceId}:repo:${encodeURIComponent(repo.repository_full_name.toLowerCase())}`,
            kind: "service" as const,
            label: repo.repository_full_name,
            summary: `${repo.ingestion_id ? "Open graph" : "Analysis unavailable"} · shared by @${repo.contributor_github_login}`,
            owners: [`@${repo.contributor_github_login}`],
            dependencies: [],
            dependents: [],
            blast: { ...emptyBlast },
            repo: repo.repository_full_name,
            expandable: true,
          })),
      }));
    return {
      id: `workspace:${workspaceId}`,
      kind: "org",
      label: view === "system" ? `${workspaceName} system` : workspaceName,
      summary:
        view === "system"
          ? `${repositories.length} shared repositories shown together as components of this workspace.`
          : `${repositories.length} shared ${repositories.length === 1 ? "repository" : "repositories"} grouped by GitHub owner.`,
      owners: [],
      dependencies: [],
      dependents: [],
      blast: { ...emptyBlast, services: repositories.length },
      expandable: true,
      children: view === "system" ? repoNodes : ownerGroups,
    };
  }, [repositories, view, workspaceId, workspaceName]);

  const graphRoot = detailRoot ?? portfolioRoot;
  const center = path.at(-1) ?? graphRoot;
  const nodes = childrenOf(center);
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
    setError("");
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card/60">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            {view === "repo" ? <GitBranch className="size-4" /> : <Layers3 className="size-4" />}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-foreground">
              {focusedRepo ?? (view === "system" ? "Workspace system" : "Repository graph")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {focusedRepo
                ? `${view === "repo" ? "Repository" : "System"} map · back to all repositories`
                : view === "system"
                  ? "All shared repositories in one system view"
                  : "Browse shared repositories by GitHub owner"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
          <button
            onClick={() => changeView("repo")}
            className={`rounded-md px-3 py-1.5 text-xs ${view === "repo" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            Repo view
          </button>
          <button
            onClick={() => changeView("system")}
            className={`rounded-md px-3 py-1.5 text-xs ${view === "system" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            System view
          </button>
        </div>
      </header>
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
      {repositories.length === 0 ? (
        <div className="grid min-h-60 place-items-center px-6 text-center text-sm text-muted-foreground">
          Add repositories to this workspace to see its graph.
        </div>
      ) : (
        <div className="grid h-[min(70vh,720px)] min-h-[480px] grid-cols-1 md:grid-cols-[224px_minmax(0,1fr)]">
          <TreePanel
            root={graphRoot}
            activeId={center.id}
            openIds={openIds}
            onSelect={selectNode}
          />
          <div className="relative min-w-0">
            {nodes.length ? (
              <GraphCanvas
                center={center}
                nodes={nodes}
                childKind={childKind}
                onSelect={selectNode}
                onInspect={setInspected}
                selectedId={selectedId}
                technical={false}
              />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-muted-foreground">
                {focusedRepo
                  ? "No graph details are available at this level."
                  : "Expand a GitHub owner or teammate in the tree to browse repositories."}
              </div>
            )}
            {inspected && (
              <aside className="absolute bottom-4 right-4 z-10 w-[min(320px,calc(100%-2rem))] rounded-xl border border-border bg-background/95 p-4 shadow-xl backdrop-blur">
                <div className="mb-2 flex items-start justify-between gap-3">
                  <h3 className="text-sm font-semibold">{inspected.label}</h3>
                  <button
                    onClick={() => setInspected(null)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                    aria-label="Close details"
                  >
                    Close
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{inspected.summary}</p>
              </aside>
            )}
          </div>
        </div>
      )}
      <footer className="border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground sm:px-5">
        Each repository opens its own code-level map. Cross-repository dependencies are not inferred
        from repository names or team membership.
      </footer>
    </section>
  );
}

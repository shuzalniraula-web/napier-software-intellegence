import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { GraphCanvas } from "@/components/graph/GraphCanvas";
import { MentorPanel } from "@/components/graph/MentorPanel";
import { NodeInspector } from "@/components/graph/NodeInspector";
import { BeforeYouAct } from "@/components/graph/BeforeYouAct";
import { ConnectAiTools } from "@/components/graph/ConnectAiTools";
import { ConnectorsPanel } from "@/components/graph/ConnectorsPanel";
import { OnboardingTour } from "@/components/graph/OnboardingTour";
import { TreePanel } from "@/components/graph/TreePanel";
import { WorkspaceSidebar, type GraphWorkspaceSection } from "@/components/graph/WorkspaceSidebar";
import { canView, useRole } from "@/lib/access";
import { childKindLabel, childrenOf, getOrg, kindLabel, type GraphNode } from "@/lib/graph-data";
import {
  buildRepositoryGraph,
  traceRepositoryProblems,
  type RepositorySnapshot,
} from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";
import { X } from "lucide-react";

type IngestionSnapshot = {
  repository_full_name: string;
  created_at: string;
  payload: RepositorySnapshot;
};

type GraphView = "repo" | "system";

export const Route = createFileRoute("/graph")({
  head: () => ({
    meta: [
      { title: "Software Graph & Navigator — Nykst" },
      {
        name: "description",
        content:
          "Navigate your organization's software graph: drill from core domains into capabilities, services, modules and individual files, with dependencies and blast radius.",
      },
      { property: "og:title", content: "Software Graph & Navigator — Nykst" },
      {
        property: "og:description",
        content: "Drill from core domains down to a single file, one click at a time.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: GraphPage,
});

function GraphPage() {
  const [orgSlug, setOrgSlug] = useState("acme");
  const [provider, setProvider] = useState("github");
  const [workspaceSection, setWorkspaceSection] = useState<GraphWorkspaceSection>("graph");
  const [graphView, setGraphView] = useState<GraphView>("repo");
  const [pathIds, setPathIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [dossier, setDossier] = useState<GraphNode | null>(null);
  const [systemPathIds, setSystemPathIds] = useState<string[]>([]);
  const [systemSelected, setSystemSelected] = useState<GraphNode | null>(null);
  const [systemDossier, setSystemDossier] = useState<GraphNode | null>(null);
  const [snapshot, setSnapshot] = useState<IngestionSnapshot | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [beforeYouActOpen, setBeforeYouActOpen] = useState(false);
  const [softModal, setSoftModal] = useState<"premium" | null>(null);
  const [aiToolsOpen, setAiToolsOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [connectorMessage, setConnectorMessage] = useState<string | null>(null);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);

  const activePathIds = graphView === "system" ? systemPathIds : pathIds;
  const setActivePathIds = graphView === "system" ? setSystemPathIds : setPathIds;
  const activeSelected = graphView === "system" ? systemSelected : selected;
  const setActiveSelected = graphView === "system" ? setSystemSelected : setSelected;
  const activeDossier = graphView === "system" ? systemDossier : dossier;
  const setActiveDossier = graphView === "system" ? setSystemDossier : setDossier;

  const reanalyze = async () => {
    const [owner, repo] = (snapshot?.repository_full_name ?? "").split("/");
    if (!owner || !repo) return;
    setReanalyzing(true);
    setReanalyzeError(null);
    try {
      const response = await fetch("/api/integrations/github/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ owner, repo }),
      });
      const payload = (await response.json()) as { error?: string } & RepositorySnapshot;
      if (!response.ok) throw new Error(payload.error ?? "Analysis failed.");
      const { ingestionId: _id, ...rest } = payload as RepositorySnapshot & {
        ingestionId?: string;
      };
      setSnapshot({
        repository_full_name: snapshot!.repository_full_name,
        created_at: new Date().toISOString(),
        payload: rest,
      });
      setPathIds([]);
      setSelected(null);
      setSystemPathIds([]);
      setSystemSelected(null);
      setDossier(null);
      setSystemDossier(null);
    } catch (error) {
      setReanalyzeError(error instanceof Error ? error.message : "Analysis failed.");
    } finally {
      setReanalyzing(false);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const returned = params.get("connector");
    if (returned) {
      setConnectorMessage(
        returned.endsWith("-failed")
          ? `Connecting ${returned.startsWith("slack") ? "Slack" : "Jira"} failed: ${params.get("reason") ?? "unknown error"}`
          : `${returned === "slack" ? "Slack" : "Jira"} connected.`,
      );
      setConnectorsOpen(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    const isDemo = params.get("demo") === "1";
    setDemoMode(isDemo);
    if (isDemo) {
      setOrgSlug("acme");
      setProvider("demo");
      setSnapshot(null);
      return;
    }

    let active = true;
    const stored = localStorage.getItem("nykst.org");
    const p = localStorage.getItem("nykst.provider");
    if (stored) setOrgSlug(stored);
    if (p) setProvider(p);
    fetch("/api/integrations/github/latest")
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json()) as { ingestion?: IngestionSnapshot | null };
        return payload.ingestion ?? null;
      })
      .then((ingestion) => active && setSnapshot(ingestion))
      .catch(() => active && setSnapshot(null));

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const state = window.history.state as {
        nykstView?: GraphView;
        nykstPath?: string[];
        nykstSystemPath?: string[];
      } | null;
      setGraphView(state?.nykstView === "system" ? "system" : "repo");
      setPathIds(Array.isArray(state?.nykstPath) ? state.nykstPath : []);
      setSystemPathIds(Array.isArray(state?.nykstSystemPath) ? state.nykstSystemPath : []);
      setSelected(null);
      setSystemSelected(null);
      setDossier(null);
      setSystemDossier(null);
    };
    window.history.replaceState(
      { nykstView: "repo", nykstPath: [], nykstSystemPath: [] },
      "",
      window.location.href,
    );
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const repoRoot = useMemo(
    () => (snapshot ? buildRepositoryGraph(snapshot.payload) : getOrg(orgSlug)),
    [orgSlug, snapshot],
  );
  const systemRoot = useMemo(
    () => (snapshot ? buildSystemGraph(snapshot.repository_full_name, snapshot.payload) : null),
    [snapshot],
  );
  const systemAvailable = systemRoot !== null;
  const root = graphView === "system" && systemRoot ? systemRoot : repoRoot;
  const problems = useMemo(
    () => (snapshot ? traceRepositoryProblems(snapshot.payload) : []),
    [snapshot],
  );

  const path = useMemo(() => {
    const out: GraphNode[] = [root];
    for (const id of activePathIds) {
      const parent = out[out.length - 1]!;
      const next = childrenOf(parent).find((c) => c.id === id);
      if (!next) break;
      out.push(next);
    }
    return out;
  }, [root, activePathIds]);

  const role = useRole();
  const center = path[path.length - 1]!;
  const allChildren = useMemo(() => childrenOf(center), [center]);
  const centerChildren = useMemo(
    () => allChildren.filter((n) => canView(role, n)),
    [allChildren, role],
  );
  const openIds = useMemo(() => new Set(path.map((n) => n.id)), [path]);

  const drill = (node: GraphNode) => {
    const pushGraphState = (nextPath: string[]) =>
      window.history.pushState(
        {
          nykstView: graphView,
          nykstPath: graphView === "repo" ? nextPath : pathIds,
          nykstSystemPath: graphView === "system" ? nextPath : systemPathIds,
        },
        "",
        window.location.href,
      );
    if (node.expandable) {
      const nextPath = [...activePathIds, node.id];
      pushGraphState(nextPath);
      setActivePathIds(nextPath);
      setActiveSelected(null);
    } else {
      setActiveSelected(node);
    }
  };

  const jumpTo = (node: GraphNode) => {
    const chain: string[] = [];
    let cursor: GraphNode = root;
    while (cursor.id !== node.id) {
      const next = childrenOf(cursor).find((c) => node.id.startsWith(c.id));
      if (!next) break;
      chain.push(next.id);
      cursor = next;
    }
    if (node.expandable) {
      window.history.pushState(
        {
          nykstView: graphView,
          nykstPath: graphView === "repo" ? chain : pathIds,
          nykstSystemPath: graphView === "system" ? chain : systemPathIds,
        },
        "",
        window.location.href,
      );
      setActivePathIds(chain);
      setActiveSelected(null);
    } else {
      const nextPath = chain.slice(0, -1);
      window.history.pushState(
        {
          nykstView: graphView,
          nykstPath: graphView === "repo" ? nextPath : pathIds,
          nykstSystemPath: graphView === "system" ? nextPath : systemPathIds,
        },
        "",
        window.location.href,
      );
      setActivePathIds(nextPath);
      setActiveSelected(node);
    }
  };

  const childKind = (centerChildren[0]?.kind ?? "file") as GraphNode["kind"];
  const inspected = activeSelected ?? center;
  const systemUnavailableReason = !snapshot
    ? "Connect GitHub to create a code-derived System view."
    : "Re-analyze this repository to create a compiler-backed System view.";
  const selectView = (nextView: GraphView) => {
    if (nextView === graphView || (nextView === "system" && !systemAvailable)) return;
    window.history.pushState(
      { nykstView: nextView, nykstPath: pathIds, nykstSystemPath: systemPathIds },
      "",
      window.location.href,
    );
    setGraphView(nextView);
  };
  const centerCaption =
    graphView === "system"
      ? center.kind === "org"
        ? "GitHub-derived system map"
        : center.kind === "domain"
          ? "Code-derived area"
          : center.kind === "capability"
            ? "Subfeature"
            : kindLabel[center.kind]
      : demoMode
        ? "Demo thesis system map"
        : kindLabel[center.kind];
  const childCollectionLabel =
    graphView === "system"
      ? center.kind === "org"
        ? "System areas"
        : center.kind === "domain"
          ? "Subfeatures"
          : center.analysisRef
            ? "Contents"
            : childKindLabel[center.kind]
      : center.analysisRef
        ? "Contents"
        : childKindLabel[center.kind];

  return (
    <div className="flex min-h-screen flex-col bg-background md:flex-row">
      <WorkspaceSidebar
        active={workspaceSection}
        onSelect={setWorkspaceSection}
        {...(snapshot ? { repository: snapshot.repository_full_name } : {})}
      />
      <main className="bg-background flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:h-screen">
        {workspaceSection === "graph" ? (
          <header className="border-border grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:px-5 sm:py-3">
            <div className="col-start-1 row-start-1 flex items-center gap-2.5">
              <span className="text-sm font-semibold">Graph</span>
            </div>

            <div className="col-span-2 row-start-2 flex justify-center sm:col-span-1 sm:col-start-2 sm:row-start-1">
              <div
                className="border-border bg-surface inline-flex items-center rounded-xl border p-1"
                role="group"
                aria-label="Graph view"
              >
                <button
                  type="button"
                  aria-pressed={graphView === "repo"}
                  onClick={() => selectView("repo")}
                  className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors ${graphView === "repo" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                >
                  Repo view
                </button>
                <button
                  type="button"
                  aria-pressed={graphView === "system"}
                  onClick={() => selectView("system")}
                  disabled={!systemAvailable}
                  title={
                    systemAvailable
                      ? "View route and import-derived system areas"
                      : systemUnavailableReason
                  }
                  className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${graphView === "system" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                >
                  System view
                </button>
              </div>
            </div>

            <nav className="col-span-2 row-start-3 flex w-full min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 text-sm sm:col-span-3 sm:row-start-2 sm:gap-2.5">
              {path.map((node, i) => (
                <span key={node.id} className="flex shrink-0 items-center gap-1.5">
                  {i > 0 && <span className="text-muted-foreground/60 px-1 text-xs">/</span>}
                  <button
                    onClick={() => {
                      const nextPath = activePathIds.slice(0, i);
                      window.history.pushState(
                        {
                          nykstView: graphView,
                          nykstPath: graphView === "repo" ? nextPath : pathIds,
                          nykstSystemPath: graphView === "system" ? nextPath : systemPathIds,
                        },
                        "",
                        window.location.href,
                      );
                      setActivePathIds(nextPath);
                      setActiveSelected(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      i === path.length - 1
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {node.label}
                  </button>
                </span>
              ))}
            </nav>

            <div className="col-start-2 row-start-1 flex min-w-0 max-w-full items-center justify-self-end gap-2 overflow-x-auto sm:col-start-3 sm:gap-3">
              <button
                onClick={() => setBeforeYouActOpen(true)}
                className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors"
              >
                Before You Act <span aria-hidden="true">→</span>
              </button>
              {snapshot && (
                <button
                  onClick={() => setConnectorsOpen(true)}
                  className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  Connectors
                </button>
              )}
              {snapshot && (
                <button
                  onClick={() => setAiToolsOpen(true)}
                  className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  Connect AI tools
                </button>
              )}
              <button
                onClick={() => setSoftModal("premium")}
                className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors"
              >
                Premium
              </button>
              <span className="text-muted-foreground hidden max-w-[240px] truncate font-mono text-xs lg:inline">
                {snapshot ? snapshot.repository_full_name : `${orgSlug} · ${provider}`}
              </span>
            </div>
          </header>
        ) : (
          <header className="border-border flex shrink-0 items-center justify-between gap-4 border-b px-5 py-4 sm:px-7">
            <div className="min-w-0">
              <p className="text-muted-foreground text-[11px]">
                {snapshot?.repository_full_name ?? "Your workspace"}
              </p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight">
                {workspaceSection === "issues"
                  ? "Issues"
                  : workspaceSection === "cowork"
                    ? "Co Work"
                    : "Virtual Coding"}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => setWorkspaceSection("graph")}
              className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border px-3 py-2 text-xs font-medium transition-colors"
            >
              Back to Graph
            </button>
          </header>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-visible md:flex-row md:overflow-hidden">
          {workspaceSection === "graph" && (
            <>
              <TreePanel
                root={root}
                openIds={openIds}
                activeId={inspected.id}
                onSelect={jumpTo}
                visible={(n) => canView(role, n)}
              />

              <section className="flex min-h-[calc(100vh-150px)] min-w-0 flex-1 flex-col overflow-y-auto p-3 sm:p-5 md:min-h-0">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <span className="text-primary text-[10px] tracking-[0.28em] uppercase font-mono">
                      {centerCaption}
                    </span>
                    <h1 className="text-2xl font-bold tracking-tight mt-0.5">{center.label}</h1>
                  </div>
                </div>

                {center.summary && (
                  <p className="text-muted-foreground mt-1.5 max-w-2xl text-[12px] leading-relaxed">
                    {center.summary}
                  </p>
                )}

                {graphView === "system" && path.length === 1 && snapshot?.payload.analysis && (
                  <p className="text-muted-foreground mt-2 max-w-3xl text-[11px] leading-relaxed">
                    Source ref {snapshot.payload.analysis.ref.slice(0, 8)} · areas come from actual
                    route/API files, internal imports, detected services and data resources. This is
                    a repository code map, not runtime or cross-repository topology.
                  </p>
                )}

                {center.metrics && (
                  <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                    {center.metrics.map((m) => (
                      <div key={m.label} className="flex items-baseline gap-1.5">
                        <span className="text-sm font-semibold">{m.value}</span>
                        <span className="text-muted-foreground text-[10px] tracking-wide uppercase">
                          {m.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {!snapshot && (
                  <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-[12px]">
                    <p className="font-semibold text-amber-400">Sample data</p>
                    <p className="text-muted-foreground mt-1">
                      This is a generated example organization, not a real system. Connect GitHub
                      from the{" "}
                      <Link to="/" className="text-primary underline">
                        dashboard
                      </Link>{" "}
                      to map your own repository.
                    </p>
                  </div>
                )}

                {snapshot && (
                  <div className="border-primary/25 bg-primary/5 mt-4 rounded-xl border px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-primary text-[10px] font-mono tracking-[0.2em] uppercase">
                          Live repository intelligence
                        </p>
                        <p className="mt-1 text-sm font-semibold">
                          {snapshot.repository_full_name}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground font-mono text-[10px]">
                          analyzed {new Date(snapshot.created_at).toLocaleString()}
                        </span>
                        <button
                          onClick={reanalyze}
                          disabled={reanalyzing}
                          className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 rounded-lg border px-3 py-1 text-[11px] font-semibold disabled:opacity-60"
                        >
                          {reanalyzing ? "Analyzing…" : "Re-analyze"}
                        </button>
                      </div>
                    </div>
                    {reanalyzeError && (
                      <p className="mt-2 text-[11px] text-red-400">{reanalyzeError}</p>
                    )}
                    {snapshot.payload.analysis ? (
                      <p className="text-muted-foreground mt-2 text-[11px]">
                        Parsed{" "}
                        {snapshot.payload.analysis.stats.analyzedFiles.toLocaleString("en-US")}{" "}
                        source files with the TypeScript compiler ·{" "}
                        {snapshot.payload.analysis.stats.internalEdges.toLocaleString("en-US")}{" "}
                        import edges · {snapshot.payload.analysis.services.length} external services
                        · {snapshot.payload.analysis.resources.length} data resources
                        {snapshot.payload.analysis.stats.unresolvedImports
                          ? ` · ${snapshot.payload.analysis.stats.unresolvedImports} unresolved imports`
                          : ""}
                      </p>
                    ) : (
                      <p className="mt-2 text-[11px] text-amber-400">
                        This snapshot predates the code analysis engine — the map below only
                        reflects folder names. Re-analyze to get real dependencies and impact.
                      </p>
                    )}
                    <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                      <span>{snapshot.payload.files?.length ?? 0} files</span>
                      <span>{snapshot.payload.commits?.length ?? 0} commits</span>
                      <span>{snapshot.payload.branches?.length ?? 0} branches</span>
                      <span>{snapshot.payload.pull_requests?.length ?? 0} pull requests</span>
                      <span>{snapshot.payload.issues?.length ?? 0} issues</span>
                      <span>{snapshot.payload.contributors?.length ?? 0} contributors</span>
                    </div>
                    {problems.length > 0 && (
                      <div className="border-border/70 mt-3 border-t pt-3">
                        <p className="text-primary text-[10px] font-mono tracking-[0.2em] uppercase">
                          Traceable code problems
                        </p>
                        <div className="mt-2 space-y-1.5">
                          {problems.slice(0, 5).map((problem) => (
                            <div
                              key={problem.id}
                              className="flex items-start justify-between gap-3 text-[11px]"
                            >
                              <span className="min-w-0 truncate">{problem.title}</span>
                              <span className="text-muted-foreground shrink-0 font-mono">
                                {problem.likelyFiles.length} related files
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="relative mt-5 min-h-[390px] flex-1 sm:min-h-[520px]">
                  <GraphCanvas
                    key={`${center.id}-${role.id}`}
                    center={center}
                    nodes={centerChildren}
                    childKind={childKind}
                    onSelect={drill}
                    onInspect={setActiveDossier}
                    selectedId={activeSelected?.id}
                    technical={true}
                  />
                </div>

                <div className="mt-4 flex flex-col items-start gap-2 border-t border-border pt-4 text-xs text-muted-foreground font-mono sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    {demoMode ? "Nykst Demo · " : "Software Navigator · "}
                    {childCollectionLabel} ({centerChildren.length})
                  </span>
                  <span>Choose a node or tree item to drill deeper</span>
                </div>
              </section>
            </>
          )}

          <MentorPanel
            node={inspected}
            role={role}
            related={
              inspected.expandable ? childrenOf(inspected).filter((n) => canView(role, n)) : []
            }
            onOpen={drill}
            expanded={workspaceSection !== "graph"}
            activeWorkspaceTab={
              workspaceSection === "cowork"
                ? "ask"
                : workspaceSection === "virtual-code"
                  ? "code"
                  : "brief"
            }
            {...(snapshot ? { repositoryProblems: problems } : {})}
            {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
          />
        </div>

        <OnboardingTour />

        <NodeInspector
          node={activeDossier}
          open={activeDossier !== null}
          onClose={() => setActiveDossier(null)}
          {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
        />
        <ConnectAiTools open={aiToolsOpen} onClose={() => setAiToolsOpen(false)} />
        <ConnectorsPanel
          open={connectorsOpen}
          message={connectorMessage}
          onClose={() => setConnectorsOpen(false)}
        />
        <BeforeYouAct
          node={inspected}
          snapshot={snapshot?.payload ?? null}
          open={beforeYouActOpen}
          onClose={() => setBeforeYouActOpen(false)}
        />
        {softModal && (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
            role="presentation"
            onClick={() => setSoftModal(null)}
          >
            <section
              className="border-border bg-card w-full max-w-md rounded-2xl border p-6 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="graph-soft-modal-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-primary text-[10px] font-mono uppercase tracking-[0.24em]">
                    Nykst access
                  </p>
                  <h2 id="graph-soft-modal-title" className="mt-1 text-lg font-semibold">
                    Premium workspace
                  </h2>
                </div>
                <button
                  onClick={() => setSoftModal(null)}
                  className="text-muted-foreground hover:text-foreground rounded-lg p-1"
                  aria-label="Close"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-muted-foreground mt-4 text-sm leading-relaxed">
                Premium access adds deeper repository history, broader system context, and
                team-ready workflows. You can keep exploring the graph without signing in.
              </p>
              <button
                onClick={() => setSoftModal(null)}
                className="border-border bg-surface hover:bg-surface-2 mt-5 rounded-lg border px-4 py-2 text-xs font-semibold"
              >
                Keep exploring
              </button>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

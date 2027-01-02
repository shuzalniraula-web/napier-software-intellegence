import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { GraphCanvas, type NodeSignal } from "@/components/graph/GraphCanvas";
import { DependencyRibbon } from "@/components/graph/DependencyRibbon";
import { buildDependencyModel } from "@/lib/dependency-model";
import { BrandMark } from "@/components/BrandMark";
import { AnimatePresence, motion } from "motion/react";
import { MentorPanel } from "@/components/graph/MentorPanel";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { NodeInspector } from "@/components/graph/NodeInspector";
import { BeforeYouAct } from "@/components/graph/BeforeYouAct";
import { ConnectorsPanel } from "@/components/graph/ConnectorsPanel";
import { ConnectAgentModal } from "@/components/mcp/ConnectAgent";
import { OnboardingTour } from "@/components/graph/OnboardingTour";
import { ApiSettingsListener } from "@/components/graph/ApiSettings";
import { FirstRunGuide } from "@/components/graph/FirstRunGuide";
import { useCoreAiMemory } from "@/lib/core-ai-memory";
import { rankIssues } from "@/lib/issue-priority";
import type { TelemetrySnapshot } from "@/lib/observability";
import { TreePanel } from "@/components/graph/TreePanel";
import { UploadModal } from "@/components/graph/UploadModal";
import { WorkspaceUpload } from "@/components/team/WorkspaceUpload";
import { WorkspaceRail, WorkspaceRailMobile } from "@/components/graph/WorkspaceRail";
import { RepositoryScorecard } from "@/components/graph/RepositoryScorecard";
import { canView, useRole } from "@/lib/access";
import { childKindLabel, childrenOf, getOrg, kindLabel, type GraphNode } from "@/lib/graph-data";
import { focusedChildren, FOCUSED_CANVAS_LIMIT } from "@/lib/focused-graph";
import {
  buildRepositoryGraph,
  traceRepositoryProblems,
  type RepositorySnapshot,
} from "@/lib/repository-graph";
import { buildSystemGraph } from "@/lib/system-graph";
import { teamContextBrief, toTeamSnapshots, type TeamInfo } from "@/lib/team-context";
import { perspectiveForRole, type TeamPerspectiveId } from "@/lib/team-perspectives";
import { trackOnce } from "@/lib/analytics";
import {
  ChevronDown,
  CircleAlert,
  Code2,
  CheckCircle2,
  Github,
  Gauge,
  Upload,
  X,
  Database,
  UsersRound,
  Bot,
} from "lucide-react";
import { nodePaths } from "@/lib/node-evidence";
import { pathMatches, type PartHealth } from "@/lib/part-health";
import { calibrationForPaths } from "@/lib/calibrated-risk";
import type { Phase2Snapshot } from "@/lib/phase2";
import { liveStateFromSnapshot } from "@/lib/single-repo-live-state";
import { useLiveRefresh } from "@/lib/use-live-refresh";

type IngestionSnapshot = {
  repository_full_name: string;
  created_at: string;
  payload: RepositorySnapshot;
};

type GraphView = "repo" | "system";
type WorkspaceMode = "overview" | "issues" | "cowork" | "buildspace" | "scorecard";

export const Route = createFileRoute("/graph")({
  head: () => ({
    meta: [
      { title: "Software Graph & Navigator — Napier" },
      {
        name: "description",
        content:
          "Navigate your organization's software graph: drill from core domains into capabilities, services, modules and individual files, with dependencies and blast radius.",
      },
      { property: "og:title", content: "Software Graph & Navigator — Napier" },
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
  const navigate = useNavigate();
  const location = useLocation();
  const [orgSlug, setOrgSlug] = useState("acme");
  const [provider, setProvider] = useState("github");
  const [graphView, setGraphView] = useState<GraphView>("repo");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() => {
    // Deep links (e.g. /graph?mode=scorecard from the explorer pages) win.
    try {
      const modeParam = new URLSearchParams(window.location.search).get("mode");
      if (
        modeParam === "overview" ||
        modeParam === "issues" ||
        modeParam === "cowork" ||
        modeParam === "buildspace" ||
        modeParam === "scorecard"
      )
        return modeParam;
    } catch {
      // No URL access — fall through to the handoff check below.
    }
    // One-shot handoff (e.g. "Use free" on the landing page): open straight
    // in Buildspace where the chosen free model is already preselected.
    try {
      if (sessionStorage.getItem("napier.open-buildspace")) {
        sessionStorage.removeItem("napier.open-buildspace");
        return "buildspace";
      }
    } catch {
      // Storage unavailable — default overview.
    }
    return "overview";
  });
  const [pathIds, setPathIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [dossier, setDossier] = useState<GraphNode | null>(null);
  const [systemPathIds, setSystemPathIds] = useState<string[]>([]);
  const [systemSelected, setSystemSelected] = useState<GraphNode | null>(null);
  const [systemDossier, setSystemDossier] = useState<GraphNode | null>(null);
  const [snapshot, setSnapshot] = useState<IngestionSnapshot | null>(null);
  const [depNode, setDepNode] = useState<GraphNode | null>(null);
  const [depIssueMeta, setDepIssueMeta] = useState<{
    nodeId: string;
    title: string;
    number: string;
    state: string;
    reason: string;
    anchors: number;
    url?: string;
  } | null>(null);
  const [teams, setTeams] = useState<TeamInfo[]>([]);
  const [phase2, setPhase2] = useState<Phase2Snapshot | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [snapshotLoading, setSnapshotLoading] = useState(true);
  // A wait longer than eight seconds is not a load, it is a dead end.
  const [mainLoadingSlow, setMainLoadingSlow] = useState(false);
  // Opening stage text only ("Reading your repository" â†’ "Building your
  // graph"): the calm overlay shows no percentages or elapsed counters.
  const [openingStage, setOpeningStage] = useState(0);
  const [beforeYouActOpen, setBeforeYouActOpen] = useState(false);
  // Two ways to start with an agent: check the consequence (hero, default)
  // or hand over a task. The same modal carries both, switchable inside.
  const [beforeYouActMode, setBeforeYouActMode] = useState<"check" | "task">("check");
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [connectAgentOpen, setConnectAgentOpen] = useState(false);
  const [connectorMessage, setConnectorMessage] = useState<string | null>(null);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const [intelOpen, setIntelOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  // The stored analysis exists but the GitHub token is missing or was rejected:
  // say so plainly and offer the reconnect, instead of pretending nothing is here.
  const [connectionUnavailable, setConnectionUnavailable] = useState(false);

  const activePathIds = graphView === "system" ? systemPathIds : pathIds;
  const setActivePathIds = graphView === "system" ? setSystemPathIds : setPathIds;
  const activeSelected = graphView === "system" ? systemSelected : selected;
  const setActiveSelected = graphView === "system" ? setSystemSelected : setSelected;
  const activeDossier = graphView === "system" ? systemDossier : dossier;
  const setActiveDossier = graphView === "system" ? setSystemDossier : setDossier;
  const teamSnapshots = useMemo(
    () => toTeamSnapshots(teams, snapshot?.repository_full_name ?? ""),
    [teams, snapshot?.repository_full_name],
  );
  const teamBrief = useMemo(
    () => teamContextBrief(teams, snapshot?.repository_full_name ?? ""),
    [teams, snapshot?.repository_full_name],
  );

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
      const raw = await readJsonSafe(response);
      if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
      if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
      const payload = raw as { error?: string } & RepositorySnapshot;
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
    // navigate({search:{demo:"1"}}) serializes string params JSON-style, so
    // the URL arrives as ?demo=%221%22 — accept both spellings or the demo
    // button silently never activates (direct ?demo=1 links send "1").
    const demoRaw = params.get("demo");
    const isDemo = demoRaw === "1" || demoRaw === '"1"';
    setDemoMode(isDemo);
    setSnapshotLoading(false);
    if (isDemo) {
      setOrgSlug("acme");
      setProvider("demo");
      setSnapshot(null);
      setConnectionUnavailable(false);
      return;
    }

    let active = true;
    setSnapshotLoading(true);
    setOpeningStage(1);
    setMainLoadingSlow(false);
    const slowTimer = window.setTimeout(() => {
      if (active) setMainLoadingSlow(true);
    }, 8_000);
    // localStorage itself can throw (locked-down/embed contexts); a storage
    // failure must degrade to defaults, never crash the page effect.
    const readStorage = (key: string): string | null => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    const stored = readStorage("nykst.org");
    const p = readStorage("nykst.provider");
    if (stored) setOrgSlug(stored);
    if (p) setProvider(p);
    fetch("/api/integrations/github/latest")
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json()) as {
          ingestion?: IngestionSnapshot | null;
          connectionProblem?: { code?: string } | null;
        };
        // The stored analysis is exposed even without a valid connection;
        // connectionProblem tells the client the GitHub connection is still
        // not available.
        if (payload.connectionProblem) {
          if (active) setConnectionUnavailable(true);
        } else if (active) {
          setConnectionUnavailable(false);
        }
        return payload.ingestion ?? null;
      })
      .then((ingestion) => {
        if (!active) return;
        setOpeningStage(2);
        setSnapshot(ingestion);
        setOpeningStage(3);
        setSnapshotLoading(false);
        trackOnce(`repo-${ingestion?.repository_full_name ?? "none"}`, "repo_loaded", {
          hasSnapshot: Boolean(ingestion),
        });
      })
      .catch(() => {
        if (active) {
          setSnapshot(null);
          setOpeningStage(3);
          setSnapshotLoading(false);
        }
      });

    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
    // Re-run when the search string changes: "Try demo" navigates within
    // the same route (?demo=…), which must activate demo mode without a
    // remount — a mount-only effect silently ignores that click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const [graphSyncedAt, setGraphSyncedAt] = useState<Date | null>(null);

  // Latest stored snapshot, silently: swaps the page snapshot only when a
  // newer ingestion for the SAME repo exists (re-analysis elsewhere), so
  // drill path/selection survive — never a surprise repo switch.
  const loadLatestSnapshot = useCallback(
    async (silent = false) => {
      if (demoMode) return;
      try {
        const response = await fetch("/api/integrations/github/latest", { cache: "no-store" });
        if (!response.ok) return;
        const payload = (await response.json()) as {
          ingestion?: IngestionSnapshot | null;
          connectionProblem?: { code?: string } | null;
        };
        if (payload.connectionProblem) setConnectionUnavailable(true);
        else setConnectionUnavailable(false);
        const ingestion = payload.ingestion ?? null;
        if (!ingestion) return;
        setGraphSyncedAt(new Date());
        setSnapshot((prev) => {
          if (!prev) return silent ? prev : ingestion;
          if (ingestion.repository_full_name !== prev.repository_full_name) return prev;
          return ingestion.created_at !== prev.created_at ? ingestion : prev;
        });
      } catch {
        // Fail soft: the current snapshot stays.
      }
    },
    [demoMode],
  );

  // Dual context: when this repository belongs to a team, load the team's
  // shared context so agents and Virtual Coding can reason beyond this repo.
  const loadTeams = useCallback(
    async (silent = false) => {
      const repository = snapshot?.repository_full_name;
      if (!repository || demoMode) {
        if (!silent) setTeams([]);
        return;
      }
      try {
        const response = await fetch(
          `/api/team/context-for-repo?repository=${encodeURIComponent(repository)}`,
          { cache: "no-store" },
        );
        const data = response.ok
          ? ((await response.json()) as { teams?: TeamInfo[] })
          : null;
        if (!data) {
          if (!silent) setTeams([]);
          return;
        }
        const next = data.teams ?? [];
        setTeams((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      } catch {
        if (!silent) setTeams([]);
      }
    },
    [snapshot?.repository_full_name, demoMode],
  );

  useEffect(() => {
    void loadTeams(false);
  }, [loadTeams]);

  // Phase 2 completion: live health and calibrated risk from the workspace.
  const loadPhase2 = useCallback(
    async (silent = false) => {
      if (demoMode) {
        setPhase2(null);
        return;
      }
      const workspaceId = teams[0]?.workspaceId;
      const repository = snapshot?.repository_full_name;
      try {
        // Workspace phase2 is repo-scoped when a repo is open; personal
        // users without a team workspace get their own per-repo ledger
        // from /api/scorecard/ledger (same Phase2Snapshot shape).
        const url = workspaceId
          ? `/api/team/workspaces/${encodeURIComponent(workspaceId)}/phase2${repository ? `?repo=${encodeURIComponent(repository)}` : ""}`
          : repository
            ? `/api/scorecard/ledger?repo=${encodeURIComponent(repository)}`
            : null;
        if (!url) {
          if (!silent) setPhase2(null);
          return;
        }
        const response = await fetch(url, { cache: "no-store" });
        const data = response.ok ? ((await response.json()) as Phase2Snapshot) : null;
        if (data) setPhase2(data);
        else if (!silent) setPhase2(null);
      } catch {
        if (!silent) setPhase2(null);
      }
    },
    [teams, demoMode, snapshot?.repository_full_name],
  );

  useEffect(() => {
    void loadPhase2(false);
  }, [loadPhase2]);

  // Living single-repo graph: every 60s silently re-read the latest
  // snapshot, team context and phase2 — so Open/Blast Risk/Silent Drift/
  // Ready & Blocked (fed by snapshot + live GitHub rows in MentorPanel)
  // reflect re-analyses and team changes without reopening the repo.
  useLiveRefresh(
    () => {
      void loadLatestSnapshot(true);
      void loadTeams(true);
      void loadPhase2(true);
    },
    60_000,
    !demoMode,
  );

  // Live watchdog (no GitHub App needed): every 30s ask GitHub itself —
  // via the connected token — whether the latest commit or any open PR's
  // CI state changed. Signature unchanged = one cheap check, page stays
  // still. Signature changed = reload snapshot + phase2 (Scorecard) so
  // the new commit / finished CI shows up within one tick, even when
  // nobody wrote a line of code in Napier in between.
  const [watch, setWatch] = useState<{
    checkedAt: Date;
    latestSha: string;
    latestMessage: string;
    openPulls: Array<{ number: number; title: string; ci: string }>;
  } | null>(null);
  // Unified monitoring snapshot (cron probes + webhook/sync events),
  // polled on the same 30s tick. Null until the first successful read —
  // the UI then shows honest "waiting" states, never invented numbers.
  const [mon, setMon] = useState<{
    githubLastEventAt: string | null;
    githubLastSyncAt: string | null;
    liveLastCheckedAt: string | null;
    targets: Array<{
      url: string;
      ok: boolean;
      status: number | null;
      latencyMs: number;
      error: string | null;
      checkedAt: string;
      openIncidentSince: string | null;
    }>;
    openIncidents: Array<{ url: string; since: string; lastError: string | null }>;
  } | null>(null);
  const [liveUrlInput, setLiveUrlInput] = useState("");
  const [registeringLiveUrl, setRegisteringLiveUrl] = useState(false);
  const watchSigRef = useRef<string | null>(null);
  const lastSeenShaRef = useRef<string | null>(null);
  const autoIngestingRef = useRef(false);
  const pollWatch = useCallback(async () => {
    const repository = snapshot?.repository_full_name;
    if (!repository || demoMode) return;
    try {
      const response = await fetch(
        `/api/self/live-watch?repo=${encodeURIComponent(repository)}`,
        { cache: "no-store" },
      );
      if (!response.ok) return;
      const data = (await response.json()) as {
        success?: boolean;
        signature?: string;
        latestCommit?: { sha?: string; message?: string };
        openPulls?: Array<{ number: number; title: string; ci: string }>;
      } | null;
      if (!data?.success || !data.signature) return;
      const latestSha = data.latestCommit?.sha ?? "";
      setWatch({
        checkedAt: new Date(),
        latestSha,
        latestMessage: data.latestCommit?.message ?? "",
        openPulls: data.openPulls ?? [],
      });
      // Unified monitoring snapshot on the same tick (cron writes every
      // 5 min server-side; this read is what makes those checks visible).
      try {
        const monRes = await fetch(
          `/api/monitoring/live?repo=${encodeURIComponent(repository)}`,
          { cache: "no-store" },
        );
        if (monRes.ok) {
          const monData = (await monRes.json()) as {
            success?: boolean;
            github?: { lastEventAt?: string | null; lastSyncAt?: string | null };
            liveHealth?: {
              lastCheckedAt?: string | null;
              targets?: Array<{
                url: string;
                ok: boolean;
                status: number | null;
                latencyMs: number;
                error: string | null;
                checkedAt: string;
                openIncidentSince: string | null;
              }>;
              openIncidents?: Array<{ url: string; since: string; lastError: string | null }>;
            };
          } | null;
          if (monData?.success) {
            setMon({
              githubLastEventAt: monData.github?.lastEventAt ?? null,
              githubLastSyncAt: monData.github?.lastSyncAt ?? null,
              liveLastCheckedAt: monData.liveHealth?.lastCheckedAt ?? null,
              targets: monData.liveHealth?.targets ?? [],
              openIncidents: monData.liveHealth?.openIncidents ?? [],
            });
          }
        }
      } catch {
        // Monitoring read is display-only; the watchdog check above stands.
      }
      setGraphSyncedAt(new Date());
      const previousSignature = watchSigRef.current;
      const previousSha = lastSeenShaRef.current;
      watchSigRef.current = data.signature;
      if (latestSha) lastSeenShaRef.current = latestSha;
      if (previousSignature !== null && previousSignature !== data.signature) {
        // A new commit means the stored snapshot is stale. Re-ingest so the
        // graph/scorecard reflect the actual repo, then reload. PR-only CI
        // changes just reload the existing snapshot/scorecard.
        const commitChanged = Boolean(latestSha && previousSha && latestSha !== previousSha);
        if (commitChanged && !autoIngestingRef.current) {
          autoIngestingRef.current = true;
          const [owner, repo] = repository.split("/");
          try {
            if (owner && repo) {
              const ingestRes = await fetch("/api/integrations/github/ingest", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ owner, repo }),
              });
              if (ingestRes.ok) {
                const raw = await readJsonSafe(ingestRes);
                const payload = raw as ({ ingestionId?: string } & RepositorySnapshot) | null;
                if (payload && payload.repository_full_name) {
                  const { ingestionId: _id, ...rest } = payload as RepositorySnapshot & { ingestionId?: string };
                  setSnapshot({
                    repository_full_name: payload.repository_full_name,
                    created_at: new Date().toISOString(),
                    payload: rest,
                  });
                  setPathIds([]);
                  setSelected(null);
                  setSystemPathIds([]);
                  setSystemSelected(null);
                  setDossier(null);
                  setSystemDossier(null);
                }
              }
            }
          } catch {
            // Fall back to reloading the latest stored snapshot below.
          } finally {
            autoIngestingRef.current = false;
          }
        }
        void loadLatestSnapshot(true);
        void loadTeams(true);
        void loadPhase2(true);
      }
    } catch {
      // Fail soft: the watchdog simply checks again next tick.
    }
  }, [snapshot?.repository_full_name, demoMode, loadLatestSnapshot, loadTeams, loadPhase2]);

  useEffect(() => {
    void pollWatch();
  }, [pollWatch]);

  useLiveRefresh(() => void pollWatch(), 30_000, !demoMode && Boolean(snapshot));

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
  const { allNodes: depAllNodes, parentOf: depParentOf } = useMemo(() => {
    const allNodes = new Map<string, GraphNode>();
    const parentOf = new Map<string, string>();
    const walk = (n: GraphNode, parentId?: string) => {
      allNodes.set(n.id, n);
      if (parentId) parentOf.set(n.id, parentId);
      for (const child of n.children ?? []) walk(child, n.id);
    };
    walk(root);
    return { allNodes, parentOf };
  }, [root]);
  const depModel = useMemo(() => {
    if (!depNode) return null;
    const model = buildDependencyModel(depNode, {
      snapshotAnalysis: snapshot?.payload?.analysis,
      snapshotRepo: snapshot?.repository_full_name ?? null,
      allNodes: depAllNodes,
      parentOf: depParentOf,
      allRepoFulls: snapshot ? [snapshot.repository_full_name] : [],
    });
    if (depIssueMeta && depNode.id === depIssueMeta.nodeId) {
      model.centerLabel = depIssueMeta.title;
      model.centerSub = `${snapshot?.repository_full_name ?? ""} · #${depIssueMeta.number} · ${depIssueMeta.state}`;
      model.scopeNote = `Anchored on ${depIssueMeta.anchors} file(s) — ${depIssueMeta.reason}. ${model.scopeNote}`;
    }
    return model;
  }, [depNode, depIssueMeta, snapshot, depAllNodes, depParentOf]);

  // Clicking an issue in MentorPanel opens its dependency ribbon right here
  // (no (^) button shown in Issues). Returns false without a real analysis
  // so the panel keeps its previous navigation behavior (e.g. demo mode).
  function openIssueDependencies(anchor: {
    title: string;
    number: string;
    state: string;
    repoFull: string;
    files: string[];
    url: string;
  }): boolean {
    const analysis = snapshot?.payload?.analysis;
    if (!snapshot || !analysis) return false;
    const analysisFiles = new Set(analysis.files.map((f) => f.path));
    const anchors = [
      ...new Set(
        anchor.files.map((p) => p.replace(/^\.\//, "")).filter((p) => analysisFiles.has(p)),
      ),
    ];
    const base = {
      id: `issue:${anchor.repoFull}#${anchor.number}`,
      summary: "",
      owners: [] as string[],
      dependencies: [] as string[],
      dependents: [] as string[],
      blast: { services: 0, modules: 0, files: anchors.length, teams: 0, level: "Low" as const },
      expandable: true,
    };
    const node = (
      anchors.length
        ? {
            ...base,
            label: anchor.title,
            kind: "module" as const,
            repo: anchor.repoFull,
            analysisRef: { type: "group" as const, key: anchor.repoFull, paths: anchors },
          }
        : {
            ...base,
            label: anchor.title,
            kind: "service" as const,
            repo: anchor.repoFull,
            analysisRef: { type: "repository" as const, key: anchor.repoFull, paths: [] as string[] },
          }
    ) as unknown as GraphNode;
    setDepIssueMeta({
      nodeId: node.id,
      title: anchor.title,
      number: anchor.number,
      state: anchor.state,
      reason: anchors.length
        ? "files this issue is linked to in the analysis"
        : "repository level — no file link in this issue",
      anchors: anchors.length,
      ...(anchor.url ? { url: anchor.url } : {}),
    });
    setDepNode(node);
    return true;
  }
  const problems = useMemo(
    () => (snapshot ? traceRepositoryProblems(snapshot.payload) : []),
    [snapshot],
  );
  const [repositoryOwner = "", repositoryName = ""] = (snapshot?.repository_full_name ?? "").split(
    "/",
  );
  const repoMemory = useCoreAiMemory(snapshot?.repository_full_name ?? "");
  // Live telemetry (OpenTelemetry â†’ ClickHouse): error-rate/latency findings
  // rank beside static-analysis problems in Issues. Unconfigured = no-op.
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  useEffect(() => {
    const repository = snapshot?.repository_full_name;
    if (!repository) return;
    let alive = true;
    fetch(`/api/observability/live?repo=${encodeURIComponent(repository)}`)
      .then((r) => r.json())
      .then((body) => {
        if (alive) setTelemetry(body as TelemetrySnapshot);
      })
      .catch(() => {
        if (alive) setTelemetry(null);
      });
    return () => {
      alive = false;
    };
  }, [snapshot?.repository_full_name]);
  const telemetryIssues = useMemo(() => {
    if (!telemetry?.configured || !telemetry.issues.length) return [];
    const services = snapshot?.payload.analysis?.services ?? [];
    return telemetry.issues.map((issue) => ({
      id: issue.id,
      title: issue.title,
      state: issue.state,
      likelyFiles:
        services.find((s) => s.name === issue.service)?.files.slice(0, 8) ?? issue.likelyFiles,
      evidence: issue.evidence,
      area: issue.area,
      severity: issue.severity,
      owner: issue.owner,
      ...(issue.lastSeen ? { createdAt: issue.lastSeen } : {}),
    }));
  }, [telemetry, snapshot]);

  // Relevance is silent: code problems simply appear in the order the user is
  // most likely to care about, based on questions they already asked.
  const orderedProblems = useMemo(
    () =>
      rankIssues(
        [...problems, ...telemetryIssues],
        repoMemory.items.map((item) => ({ question: item.question })),
      ),
    [problems, telemetryIssues, repoMemory.items],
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
  // Huge domains never flood the canvas: top-ranked real children render,
  // the overflow folds into honest per-folder group summaries.
  const focused = useMemo(
    () => focusedChildren(centerChildren, FOCUSED_CANVAS_LIMIT),
    [centerChildren],
  );
  const nodeSignals = useMemo(() => {
    const visible = [
      ...new Map(
        [root, ...allChildren, ...(center.children ?? []), ...(systemRoot?.children ?? [])].map(
          (item) => [item.id, item],
        ),
      ).values(),
    ];
    const map: Record<string, NodeSignal> = {};
    for (const candidate of visible) {
      const paths = nodePaths(candidate);
      const matches =
        phase2?.health.filter((part) =>
          paths.some((pathValue) => pathMatches(pathValue, part.path)),
        ) ?? [];
      const weakest = matches.reduce<PartHealth | null>(
        (low, part) => (!low || part.score < low.score ? part : low),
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
  }, [phase2, root, allChildren, center, systemRoot]);

  const dossierPaths = useMemo(
    () => (activeDossier ? nodePaths(activeDossier) : []),
    [activeDossier],
  );
  const dossierHealth =
    phase2?.health
      .filter((part) => dossierPaths.some((pathValue) => pathMatches(pathValue, part.path)))
      .sort((a, b) => a.score - b.score)[0] ?? null;
  const dossierCalibration = calibrationForPaths(phase2?.risk ?? null, dossierPaths);
  const dossierConsequence = useMemo(() => {
    const lessons = phase2?.consequence?.lessons ?? [];
    if (!lessons.length || !dossierPaths.length) return null;
    const scored = lessons
      .map((lesson) => {
        if (!lesson.path) return { lesson, rank: 1 };
        const hit = dossierPaths.find(
          (path) => path === lesson.path || path.startsWith(`${lesson.path!.replace(/\/+$/, "")}/`),
        );
        if (!hit) return null;
        return { lesson, rank: hit === lesson.path ? 3 : 2 };
      })
      .filter((item): item is { lesson: (typeof lessons)[number]; rank: number } => item !== null)
      .sort((a, b) => b.rank - a.rank || b.lesson.confidence - a.lesson.confidence);
    return scored[0]?.lesson ?? null;
  }, [phase2, dossierPaths]);

  // The graph shows its own value in-page, so the floating dock is hidden here.
  const singleRepoHealth = useMemo(() => {
    if (!snapshot) return null;
    if (activeDossier && dossierPaths.length)
      return liveStateFromSnapshot(snapshot.payload, dossierPaths);
    // No node open (e.g. the Scorecard tab): measure the whole repository
    // from its real top-level areas instead of showing nothing. File seeds
    // ride along so open issues naming a file also count as signals.
    // Snapshot-derived health must survive even when a team workspace's
    // phase2 record exists but carries no health for this repo — the
    // Scorecard falls back to this instead of showing nothing.
    // Legacy snapshots have no analysis.files; their tree paths live in
    // snapshot.files, and history files are a further real fallback.
    const payload = snapshot.payload;
    const analyzedPaths = (payload.analysis?.files ?? []).map((f) => f.path);
    const treePaths = (payload.files ?? [])
      .map((f) => f.path)
      .filter((p): p is string => Boolean(p));
    const historyPaths = [
      ...(payload.history?.commits ?? []).flatMap((c) => c.files ?? []),
      ...(payload.history?.pullRequests ?? []).flatMap((p) => p.files ?? []),
    ];
    const allPaths = [...new Set([...analyzedPaths, ...treePaths, ...historyPaths])];
    const topSeeds = [
      ...new Set([
        ...allPaths.map((p) => p.split("/")[0]).filter((s): s is string => Boolean(s)),
        ...allPaths,
      ]),
    ];
    return topSeeds.length ? liveStateFromSnapshot(payload, topSeeds) : null;
  }, [snapshot, activeDossier, dossierPaths]);

  const openIds = useMemo(() => new Set(path.map((n) => n.id)), [path]);

  const drill = (node: GraphNode) => {
    // Group summaries from the focused cap are not real nodes: clicking one
    // opens the System tree (which lists every child) instead of dead-ending.
    if (node.id.startsWith("__group__:")) {
      setActiveSelected(null);
      document.getElementById("system-tree-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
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

  // Click-to-code from the issue depth block: find the graph node that
  // stands for this file path and jump to it (files get selected, folders
  // open), returning to Overview so the code is actually visible. Paths
  // the current graph does not contain are a no-op.
  const jumpToPath = (path: string) => {
    const find = (candidate: GraphNode): GraphNode | null => {
      if (candidate.detail?.path === path || candidate.analysisRef?.paths.includes(path))
        return candidate;
      for (const child of childrenOf(candidate)) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    const hit = find(root);
    if (!hit) return;
    setWorkspaceMode("overview");
    jumpTo(hit);
  };

  const childKind = (centerChildren[0]?.kind ?? "file") as GraphNode["kind"];
  const inspected = activeSelected ?? center;
  const systemUnavailableReason = !snapshot
    ? "Map a repository to create a code-derived System view."
    : "Re-analyze this repository to create a compiler-backed System view.";
  const handleModeChange = (next: WorkspaceMode) => {
    setWorkspaceMode(next);
  };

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

  // Never paint the fallback demo graph while a real repository is loading —
  // that flash reads as a watermark and destroys trust on first connect. The
  // wait itself is the opening film: the pill animation (recolored to the
  // Napier duotone, its baked percentage and "LOADING" dissolved into the
  // glow) with the REAL stage progress and OPENING set live over it. A wait
  // must have an end: after eight seconds the screen says what is happening
  // and offers the next step.
  if (!demoMode && snapshotLoading)
    return (
      <main
        className="graph-shell flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center"
        style={{ backgroundColor: "#06070a" }}
        role="status"
        aria-label="Opening Napier"
      >
        {/* Calm opening: the mark breathing, one quiet status line that
            crossfades between the real stages. No percentages, no timers,
            no frozen film frames — nothing here can feel stuck. */}
        <BrandMark variant="loop" size={96} className="text-white" />
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={openingStage >= 2 ? "build" : "read"}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="text-muted-foreground text-[12px]"
          >
            {openingStage >= 2 ? "Building your graph" : "Reading your repository"}
          </motion.p>
        </AnimatePresence>
        {mainLoadingSlow && (
          <p className="text-muted-foreground/70 max-w-sm text-[11px] leading-relaxed">
            A large repository takes a moment, and a connection can still be pending. You can start
            on the{" "}
            <a href="/" className="text-primary underline underline-offset-4">
              dashboard
            </a>{" "}
            or look at a{" "}
            <a href="/graph?demo=1" className="text-primary underline underline-offset-4">
              demo company
            </a>{" "}
            while you wait.
          </p>
        )}
      </main>
    );

  const hasWorkspace = Boolean(snapshot || demoMode);
  const useCoolBg = hasWorkspace && ["overview", "issues", "cowork", "buildspace", "scorecard"].includes(workspaceMode);
  return (
    <main
      className={cn(
        "flex min-h-screen flex-col overflow-hidden lg:h-screen",
        useCoolBg ? "text-foreground" : "graph-shell bg-background",
      )}
      style={
        useCoolBg
          ? {
              background:
                "radial-gradient(ellipse 70% 50% at 50% -10%, rgba(99,102,241,0.28) 0%, rgba(30,27,75,0.0) 60%), radial-gradient(ellipse 50% 40% at 80% 20%, rgba(56,189,248,0.10) 0%, transparent 60%), linear-gradient(180deg, #0a0d1a 0%, #0b1020 45%, #080b14 100%)",
            }
          : undefined
      }
    >
      {/* The way back must always be reachable. Panels on this page open as overlays
          with a click-to-close backdrop, and that backdrop was swallowing the
          first click aimed at the close button — so leaving took two tries. The
          header now sits above every overlay. */}
      <header className={cn("relative z-[9999] flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 backdrop-blur-xl sm:px-5", useCoolBg ? "border-white/[0.06] bg-[#0a0d1a]/70" : "border-border bg-background/95")}>
        <div className="order-1 mr-auto flex items-center gap-2.5">
          {/* A router Link here let an open overlay's backdrop eat the first
              click, so leaving took two or three tries. A plain button that
              navigates once, on pointer down, above every overlay, always
              leaves on the first click. */}
          <button
            type="button"
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.button !== 0) return;
              try {
                localStorage.setItem("nykst.tour.done", "1");
              } catch {
                // The tour is decorative; storage is not required to navigate.
              }
              navigate({ to: "/welcome" });
            }}
            className="border-border bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground inline-flex size-8 items-center justify-center rounded-lg border transition-colors"
            aria-label="Back to welcome"
            title="Back to welcome"
          >
            <X className="size-4" />
          </button>
          {/* We use history.back() for a proper SPA navigation that doesn't restart the entrance animation */}
          <Link to="/" className="flex items-center gap-2.5">
            <span className="glow-ring bg-primary block size-2 rounded-full" />
            <span className="text-[13px] font-semibold tracking-normal">Napier</span>
          </Link>
          {snapshot?.payload ? (() => {
            const p: any = snapshot.payload as any;
            const sha = String(p?.analysis?.ref || p?.repository?.default_branch_commit_sha || "").slice(0, 7);
            const at = String(p?.analysis?.analyzed_at || p?.ingested_at || p?.repository?.pushed_at || "");
            let rel = "";
            if (at) {
              const ms = Date.now() - new Date(at).getTime();
              if (Number.isFinite(ms) && ms >= 0) {
                const m = Math.floor(ms / 60000);
                if (m < 1) rel = "just now";
                else if (m < 60) rel = `${m}m ago`;
                else {
                  const h = Math.floor(m / 60);
                  rel = h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
                }
              }
            }
            if (!sha && !rel) return null;
            return (
              <span className="text-muted-foreground hidden text-[10px] font-mono sm:inline" title={at ? `Indexed ${at}` : "Indexed snapshot"}>
                Indexed{sha ? ` at ${sha}` : ""}{rel ? ` · ${rel}` : ""}
              </span>
            );
          })() : null}
        </div>

        <div className="order-2 flex flex-wrap items-center justify-center gap-2">
          <div
            className="border-border bg-surface/90 inline-flex items-center gap-0.5 rounded-xl border p-1 shadow-sm backdrop-blur"
            role="group"
            aria-label="Graph source view"
          >
            <button
              type="button"
              aria-pressed={graphView === "repo"}
              onClick={() => selectView("repo")}
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold ring-1 ring-transparent transition-[background-color,color,box-shadow] duration-150 ${graphView === "repo" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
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
              className={`min-h-8 rounded-lg px-3 py-1.5 text-[11px] font-semibold ring-1 ring-transparent transition-[background-color,color,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${graphView === "system" ? "bg-primary/15 text-primary ring-primary/20" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
            >
              System view
            </button>
          </div>
        </div>

        <nav className="order-4 flex w-full min-w-0 items-center gap-1 overflow-x-auto text-xs sm:gap-2">
          <button
            type="button"
            onClick={() => setConnectAgentOpen(true)}
            className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold shadow-sm transition-colors"
            aria-label="Connect your agent"
            title="Connect Your Agent — Skill, CLI, or MCP"
          >
            <Bot className="size-3.5" />
            Connect agent
          </button>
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
                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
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

        <div className="order-3 flex min-w-0 flex-wrap items-center justify-end gap-2">
          {snapshot && (
            <button
              onClick={() => setConnectorsOpen(true)}
              className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
            >
              Connectors
            </button>
          )}
          {provider === "github" && !snapshot && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
            >
              <Upload className="size-3" /> Upload files
            </button>
          )}
          {provider === "github" && !snapshot && (
            <a
              href="/api/integrations/github/start"
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
            >
              <Github className="size-3" />
              Connect GitHub
            </a>
          )}
          {provider === "github" && !snapshot && (
            <Link
              to="/connect"
              className="border-border bg-surface text-foreground hover:bg-surface-2 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors"
              title="Alternative: connect with a personal access token instead of OAuth"
            >
              Use a token
            </Link>
          )}
          <span className="text-muted-foreground hidden max-w-[240px] shrink-0 truncate font-mono text-xs lg:inline">
            {snapshot ? snapshot.repository_full_name : `${orgSlug} · ${provider}`}
          </span>
        </div>
      </header>

      {/* Mobile workspace tabs — shown only on small screens. */}
      <div className={cn("md:hidden border-b px-3 py-2", useCoolBg ? "border-white/[0.06] bg-[#0a0d1a]/60" : "border-border bg-background/95")}>
        <WorkspaceRailMobile view={workspaceMode} onChange={handleModeChange} />
      </div>

        {connectionUnavailable && workspaceMode === "buildspace" && (
          <div
            role="alert"
            className="border-primary/25 bg-primary/5 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-[11px]"
          >
            <span className="text-muted-foreground">
              {snapshot
                ? `Your GitHub connection is not available — showing the saved analysis from ${snapshot.repository_full_name}. Reconnect to refresh it from live data.`
                : "Your GitHub connection is not available. Reconnect to load your saved repository analysis — nothing has been deleted."}
            </span>
            <a
              href="/api/integrations/github/start?step=authorize"
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold shadow-sm transition-colors"
            >
              <Github className="size-3" />
              Reconnect GitHub
            </a>
            <button
              type="button"
              onClick={() => setConnectionUnavailable(false)}
              aria-label="Dismiss connection notice"
              title="Dismiss"
              className="text-muted-foreground hover:text-foreground inline-flex min-h-7 shrink-0 items-center justify-center rounded-md px-2 py-1 transition-colors"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

      <div className="flex min-h-0 flex-1 flex-col overflow-visible md:flex-row md:overflow-hidden">
        <WorkspaceRail view={workspaceMode} onChange={handleModeChange} />

        {workspaceMode === "overview" && (
          <>
            {snapshot || demoMode ? (
              <>
                <div id="system-tree-panel">
                <TreePanel
                  root={root}
                  openIds={openIds}
                  activeId={inspected.id}
                  onSelect={jumpTo}
                  visible={(n) => canView(role, n)}
                />
                </div>

                <section
                  key={`${workspaceMode}-${center.id}`}
                  className="animate-page-in flex min-h-[calc(100vh-150px)] min-w-0 flex-1 flex-col overflow-y-auto p-0 sm:p-0 md:min-h-0"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <span className="text-primary text-[10px] tracking-normal font-mono">
                        {centerCaption}
                      </span>
                      <h1 className="text-2xl font-bold tracking-tight mt-0.5">{center.label}</h1>
                    </div>
                  </div>

                  {intelOpen &&
                    graphView === "system" &&
                    path.length === 1 &&
                    snapshot?.payload.analysis && (
                      <p className="text-muted-foreground mt-2 max-w-3xl text-[11px] leading-relaxed">
                        Source ref {snapshot.payload.analysis.ref.slice(0, 8)} · areas come from
                        actual route/API files, internal imports, detected services and data
                        resources. This is a repository code map, not runtime or cross-repository
                        topology.
                      </p>
                    )}

                  {intelOpen && center.metrics && (
                    <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                      {center.metrics.map((m) => (
                        <div key={m.label} className="flex items-baseline gap-1.5">
                          <span className="text-sm font-semibold">{m.value}</span>
                          <span className="text-muted-foreground text-[10px] tracking-wide">
                            {m.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {snapshot && !intelOpen && (
                    <button
                      type="button"
                      onClick={() => setIntelOpen(true)}
                      aria-expanded={false}
                      aria-label="Show repository intelligence"
                      title="Show repository intelligence"
                      className="border-primary/25 bg-primary/5 text-muted-foreground hover:border-primary/40 hover:text-foreground mt-2 flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors"
                    >
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                        <span className="text-foreground truncate text-xs font-semibold">
                          {repositoryOwner || snapshot.repository_full_name}
                        </span>
                        <span className="truncate font-mono text-[10px]">
                          analyzed {new Date(snapshot.created_at).toLocaleString()}
                        </span>
                      </span>
                      <ChevronDown className="size-3.5 shrink-0" />
                    </button>
                  )}

                  {snapshot && intelOpen && (
                    <div className="border-primary/25 bg-primary/5 mt-2 rounded-xl border px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-primary text-[10px] font-mono tracking-normal">
                            Organization
                          </p>
                          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <p className="truncate text-sm font-semibold">
                              {repositoryOwner || snapshot.repository_full_name}
                            </p>
                            {repositoryName && (
                              <span className="text-muted-foreground truncate font-mono text-[11px]">
                                {repositoryName}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-muted-foreground hidden font-mono text-[10px] sm:inline">
                            analyzed {new Date(snapshot.created_at).toLocaleString()}
                          </span>
                          <button
                            onClick={reanalyze}
                            disabled={reanalyzing}
                            className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 rounded-lg border px-3 py-1 text-[11px] font-semibold disabled:opacity-60"
                          >
                            {reanalyzing ? "Analyzing…" : "Re-analyze"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setIntelOpen(false)}
                            aria-expanded={intelOpen}
                            aria-label="Hide repository intelligence"
                            title="Hide repository details"
                            className="border-border bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground rounded-lg border p-1.5 transition-colors"
                          >
                            <ChevronDown className="size-3.5 rotate-180" />
                          </button>
                        </div>
                      </div>

                      {reanalyzeError && (
                        <p className="mt-2 text-[11px] text-red-400">{reanalyzeError}</p>
                      )}
                    </div>
                  )}

                  {intelOpen && (
                    <div className="animate-rise max-h-[30vh] overflow-y-auto">
                      {snapshot?.payload?.analysis ? (
                        <p className="text-muted-foreground mt-2 text-[11px]">
                          Parsed{" "}
                          {snapshot?.payload?.analysis?.stats?.analyzedFiles?.toLocaleString(
                            "en-US",
                          )}{" "}
                          source files with the TypeScript compiler ·{" "}
                          {snapshot?.payload?.analysis?.stats?.internalEdges?.toLocaleString(
                            "en-US",
                          )}{" "}
                          import edges · {snapshot?.payload?.analysis?.services?.length ?? 0}{" "}
                          external services · {snapshot?.payload?.analysis?.resources?.length ?? 0}{" "}
                          data resources
                          {snapshot?.payload?.analysis?.stats?.unresolvedImports
                            ? ` · ${snapshot?.payload?.analysis?.stats?.unresolvedImports} unresolved imports`
                            : ""}
                        </p>
                      ) : (
                        <p className="mt-2 text-[11px] text-amber-400">
                          This snapshot predates the code analysis engine — the map below only
                          reflects folder names. Re-analyze to get real dependencies and impact.
                        </p>
                      )}
                      <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                        <span>{snapshot?.payload?.files?.length ?? 0} files</span>
                        <span>{snapshot?.payload?.commits?.length ?? 0} commits</span>
                        <span>{snapshot?.payload?.branches?.length ?? 0} branches</span>
                        <span>{snapshot?.payload?.pull_requests?.length ?? 0} pull requests</span>
                        <span>{snapshot?.payload?.issues?.length ?? 0} issues</span>
                        <span>{snapshot?.payload?.contributors?.length ?? 0} contributors</span>
                      </div>
                      {/* Issue/PR titles are real GitHub data, but the "possible files" mapping is a
                        keyword-overlap guess — it once matched a compiled .exe to a docs PR.
                        Fabricated evidence is worse than no evidence, so this list is not shown. */}
                    </div>
                  )}

                  {snapshot && graphSyncedAt && (
                    <p
                      className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-300/90"
                      aria-live="polite"
                    >
                      <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                      Live watchdog — checks GitHub every 30s · last checked{" "}
                      {(watch?.checkedAt ?? graphSyncedAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                      {watch?.latestSha && (
                        <>
                          {" "}· latest commit{" "}
                          <span className="font-mono">{watch.latestSha.slice(0, 7)}</span>
                          {watch.latestMessage ? ` ${watch.latestMessage}` : ""}
                        </>
                      )}
                      {watch && watch.openPulls.length > 0 && (
                        <>
                          {" "}·{" "}
                          {watch.openPulls
                            .map((p) => `#${p.number} CI ${p.ci}`)
                            .join(" · ")}
                        </>
                      )}
                    </p>
                  )}

                  {snapshot && mon && (
                    <div className="text-muted-foreground mt-1.5 space-y-1 text-[11px]">
                      <p className="flex flex-wrap gap-x-4 gap-y-0.5">
                        <span>
                          GitHub events:{" "}
                          {mon.githubLastEventAt
                            ? `last ${new Date(mon.githubLastEventAt).toLocaleString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} UTC`
                            : "waiting for first GitHub event"}
                        </span>
                        <span>
                          GitHub sync:{" "}
                          {mon.githubLastSyncAt
                            ? `last ${new Date(mon.githubLastSyncAt).toLocaleString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} UTC`
                            : "waiting for first sync (every 5 min)"}
                        </span>
                      </p>
                      {mon.targets.length > 0 ? (
                        <p className="flex flex-wrap gap-x-4 gap-y-0.5">
                          {mon.targets.slice(0, 3).map((t) => (
                            <span
                              key={t.url}
                              className={t.ok ? "text-emerald-300/90" : "text-rose-300"}
                            >
                              Live health:{" "}
                              {(() => {
                                try {
                                  return new URL(t.url).host;
                                } catch {
                                  return t.url;
                                }
                              })()}{" "}
                              {t.ok ? `HTTP ${t.status ?? "?"} · ${t.latencyMs}ms` : `down${t.status ? ` (HTTP ${t.status})` : ""}${t.error ? ` — ${t.error}` : ""}`}{" "}
                              · checked{" "}
                              {new Date(t.checkedAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                                second: "2-digit",
                              })}{" "}
                              UTC
                              {t.openIncidentSince
                                ? ` · incident open since ${new Date(t.openIncidentSince).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                                : ""}
                            </span>
                          ))}
                        </p>
                      ) : (
                        <p>
                          Live health: waiting for first live check — register a live URL
                          below or set the repo homepage on GitHub.
                        </p>
                      )}
                      {mon.openIncidents.length > 0 && (
                        <p className="text-rose-300">
                          {mon.openIncidents.length} incident(s) open:{" "}
                          {mon.openIncidents
                            .map((i) => {
                              try {
                                return new URL(i.url).host;
                              } catch {
                                return i.url;
                              }
                            })
                            .join(", ")}
                        </p>
                      )}
                      {mon.targets.length === 0 && snapshot?.repository_full_name && (
                        <form
                          className="flex max-w-md items-center gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const url = liveUrlInput.trim();
                            const repository = snapshot.repository_full_name;
                            if (!url || registeringLiveUrl) return;
                            setRegisteringLiveUrl(true);
                            void fetch("/api/monitoring/live", {
                              method: "POST",
                              headers: { "content-type": "application/json" },
                              body: JSON.stringify({ repository, url }),
                            })
                              .then(() => {
                                setLiveUrlInput("");
                                void pollWatch();
                              })
                              .catch(() => undefined)
                              .finally(() => setRegisteringLiveUrl(false));
                          }}
                        >
                          <input
                            type="url"
                            value={liveUrlInput}
                            onChange={(e) => setLiveUrlInput(e.target.value)}
                            placeholder="https://your-live-app.example.com"
                            aria-label="Live URL to watch"
                            className="border-border bg-surface focus:border-primary/50 w-full rounded-lg border px-2.5 py-1 text-[11px] outline-none"
                          />
                          <button
                            type="submit"
                            disabled={registeringLiveUrl || !liveUrlInput.trim()}
                            className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 disabled:opacity-50"
                          >
                            {registeringLiveUrl ? "Watching…" : "Watch URL"}
                          </button>
                        </form>
                      )}
                    </div>
                  )}

                  <div className="relative w-full flex-1">
                    <GraphCanvas
                      key={`${center.id}-${role.id}`}
                      center={center}
                      nodes={focused.visible}
                      childKind={childKind}
                      onSelect={drill}
                      onInspect={setActiveDossier}
                      onDependencies={(node) => {
                        setDepIssueMeta(null);
                        setDepNode(node);
                      }}
                      selectedId={activeSelected?.id}
                      technical={true}
                      nodeSignals={nodeSignals}
                    />
                    {depNode && depModel && (
                      <DependencyRibbon
                        model={depModel}
                        onClose={() => {
                          setDepNode(null);
                          setDepIssueMeta(null);
                        }}
                        {...(depIssueMeta?.url
                          ? { fullIssueHref: depIssueMeta.url, fullIssueLabel: "Open full issue" }
                          : {})}
                      />
                    )}
                  </div>

                  <div className="mt-2 flex flex-col items-start gap-2 border-t border-border pt-2 text-[11px] text-muted-foreground font-mono sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      {demoMode ? "Napier Demo · " : "Software Navigator · "}
                      {childCollectionLabel} ({focused.total})
                      {focused.capped
                        ? ` · showing top ${FOCUSED_CANVAS_LIMIT} by impact, +${focused.groupedCount} grouped by folder`
                        : ""}
                    </span>
                    <span>Choose a node or tree item to drill deeper</span>
                  </div>
                </section>
              </>
            ) : (
              <section className="flex flex-col items-center justify-center gap-6 p-8 sm:p-12 max-w-2xl mx-auto">
                <div className="flex items-center justify-center w-full">
                  <div className="bg-primary/10 rounded-2xl p-4">
                    <Upload className="size-8 text-primary" />
                  </div>
                </div>
                <h1 className="text-3xl font-bold tracking-tight text-center text-foreground sm:text-4xl">
                  Bring your code to Napier
                </h1>
                <p className="text-muted-foreground text-center text-sm leading-relaxed max-w-md sm:text-base">
                  Analyze your codebase, see what connects to what, and get real impact analysis
                  before you change anything.
                </p>

                <div className="grid w-full gap-3 sm:grid-cols-3 sm:max-w-md sm:mx-auto">
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                  >
                    <Upload className="size-5 text-primary" />
                    <span className="font-semibold">Upload files</span>
                    <span className="text-[10px] text-muted-foreground">
                      Zip your code and analyze it directly
                    </span>
                  </button>
                  <a
                    href="/api/integrations/github/start"
                    className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                  >
                    <Github className="size-5 text-primary" />
                    <span className="font-semibold">Connect GitHub</span>
                    <span className="text-[10px] text-muted-foreground">
                      Map a repository from GitHub
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigate({ to: "/graph", search: { demo: "1" } });
                    }}
                    className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                  >
                    <CheckCircle2 className="size-5 text-primary" />
                    <span className="font-semibold">Try demo</span>
                    <span className="text-[10px] text-muted-foreground">
                      See Napier on a real codebase
                    </span>
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        {workspaceMode === "issues" && (snapshot || demoMode) && (
          <MentorPanel
            demoMode={demoMode}
            node={inspected}
            role={role}
            related={
              inspected.expandable ? childrenOf(inspected).filter((n) => canView(role, n)) : []
            }
            onOpen={drill}
            onJumpToPath={jumpToPath}
            onOpenIssueDependencies={openIssueDependencies}
            activeWorkspaceTab="brief"
            expanded={true}
            {...(snapshot ? { repositoryProblems: orderedProblems } : {})}
            {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
            {...(teamSnapshots.length ? { teamSnapshots } : {})}
            {...(teamBrief ? { teamBrief } : {})}
            {...(teams[0] ? { teamWorkspaceId: teams[0].workspaceId } : {})}
            {...(teams[0]
              ? { perspectiveId: perspectiveForRole(teams[0].role) as TeamPerspectiveId }
              : {})}
            {...(teams[0]?.repositories.length
              ? {
                  teamRepositoryNames: teams[0].repositories.map(
                    (repo) => repo.repository_full_name,
                  ),
                }
              : {})}
          />
        )}

        {workspaceMode === "cowork" && (snapshot || demoMode) && (
          <MentorPanel
            demoMode={demoMode}
            node={inspected}
            role={role}
            related={
              inspected.expandable ? childrenOf(inspected).filter((n) => canView(role, n)) : []
            }
            onOpen={drill}
            onJumpToPath={jumpToPath}
            activeWorkspaceTab="ask"
            onOpenBuildspace={() => handleModeChange("buildspace")}
            expanded={true}
            {...(snapshot ? { repositoryProblems: orderedProblems } : {})}
            {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
            {...(teamSnapshots.length ? { teamSnapshots } : {})}
            {...(teamBrief ? { teamBrief } : {})}
            {...(teams[0] ? { teamWorkspaceId: teams[0].workspaceId } : {})}
            {...(teams[0]
              ? { perspectiveId: perspectiveForRole(teams[0].role) as TeamPerspectiveId }
              : {})}
            {...(teams[0]?.repositories.length
              ? {
                  teamRepositoryNames: teams[0].repositories.map(
                    (repo) => repo.repository_full_name,
                  ),
                }
              : {})}
          />
        )}

        {workspaceMode === "buildspace" && (snapshot || demoMode) && (
          <MentorPanel
            demoMode={demoMode}
            node={inspected}
            role={role}
            related={
              inspected.expandable ? childrenOf(inspected).filter((n) => canView(role, n)) : []
            }
            onOpen={drill}
            onJumpToPath={jumpToPath}
            activeWorkspaceTab="code"
            expanded={true}
            {...(snapshot ? { repositoryProblems: orderedProblems } : {})}
            {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
            {...(teamSnapshots.length ? { teamSnapshots } : {})}
            {...(teamBrief ? { teamBrief } : {})}
            {...(teams[0] ? { teamWorkspaceId: teams[0].workspaceId } : {})}
            {...(teams[0]
              ? { perspectiveId: perspectiveForRole(teams[0].role) as TeamPerspectiveId }
              : {})}
            {...(teams[0]?.repositories.length
              ? {
                  teamRepositoryNames: teams[0].repositories.map(
                    (repo) => repo.repository_full_name,
                  ),
                }
              : {})}
          />
        )}

        {workspaceMode === "scorecard" && (snapshot || demoMode) && (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <RepositoryScorecard
              phase2={phase2}
              singleRepoHealth={singleRepoHealth}
              onBackfillDone={() => void loadPhase2(true)}
              {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
            />
          </div>
        )}

        {workspaceMode !== "overview" && !snapshot && !demoMode && (
          <section className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <h2 className="text-xl font-semibold tracking-tight">
              {workspaceMode === "buildspace"
                ? "Buildspace"
                : workspaceMode === "issues"
                  ? "Issues"
                  : workspaceMode === "scorecard"
                    ? "Scorecard"
                    : "Co Work"}
            </h2>
            <p className="text-muted-foreground max-w-sm text-sm leading-relaxed">
              Connect a repository in Overview first. These views run on the evidence your mapped
              code provides.
            </p>
            <button
              type="button"
              onClick={() => handleModeChange("overview")}
              className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-xs font-semibold"
            >
              Go to Overview
            </button>
          </section>
        )}
      </div>

      <OnboardingTour />
      <FirstRunGuide hasSnapshot={Boolean(snapshot)} />
      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />

      <NodeInspector
        node={activeDossier}
        open={activeDossier !== null}
        onClose={() => setActiveDossier(null)}
        {...(snapshot ? { repositorySnapshot: snapshot.payload } : {})}
        {...(dossierConsequence ? { consequence: dossierConsequence } : {})}
        mode={graphView === "system" ? "system" : "repo"}
      />
      <ConnectorsPanel
        open={connectorsOpen}
        message={connectorMessage}
        onClose={() => setConnectorsOpen(false)}
      />
      {connectAgentOpen && (
        <ConnectAgentModal
          endpoint={`${window.location.origin}/api/mcp`}
          onClose={() => setConnectAgentOpen(false)}
        />
      )}
      <BeforeYouAct
        node={inspected}
        snapshot={snapshot?.payload ?? null}
        open={beforeYouActOpen}
        onClose={() => setBeforeYouActOpen(false)}
        consequenceLessons={phase2?.consequence?.lessons ?? []}
        mode={beforeYouActMode}
        onModeChange={setBeforeYouActMode}
        onStartTask={(task) => {
          try {
            localStorage.setItem("napier.task-intent", task);
          } catch {
            // The task can still be typed in Co Work.
          }
          setBeforeYouActOpen(false);
          handleModeChange("cowork");
        }}
      />
    </main>
  );
}

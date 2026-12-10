import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { cn } from "@/lib/utils";
import {
  Code,
  Layers,
  GitBranch,
  History,
  Brain,
  Sparkles,
  X,
  Search,
  ShieldAlert,
  Archive,
  Clock3,
  Copy,
  ExternalLink,
} from "lucide-react";
import { ArchitecturePanel, ImpactPanel } from "./AnalysisPanels";
import { CoreAiRail } from "./CoreAiRail";
import type { CoreAiFileEvidence, CoreAiPillar } from "@/lib/core-ai";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import { useCoreAiMemory } from "@/lib/core-ai-memory";
import { buildBeforeYouActEnvelope } from "@/lib/before-you-act";
import { nodePaths, scopeSnapshotToNode } from "@/lib/node-evidence";
import { buildNodeMemory } from "@/lib/node-memory";
import {
  impactPathsWithRust,
  indexedImpactWithRust,
  rustLevelFor,
} from "@/lib/rust-engine";
import { levelFor } from "@/lib/analysis/impact";
import type { PartHealth } from "@/lib/part-health";
import type { CalibratedArea } from "@/lib/calibrated-risk";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

type TabId = "code" | "architecture" | "dependencies" | "history" | "memory";
type Props = {
  node: GraphNode | null;
  open: boolean;
  onClose: () => void;
  repositorySnapshot?: RepositorySnapshot;
  health?: PartHealth | null;
  calibration?: CalibratedArea | null;
  consequence?: ConsequenceLesson | null;
  learning?: {
    predictions: number;
    outcomes: number;
    resolved: number;
    caught: number;
    lastOutcomeAt: string | null;
  } | null;
};
type Evidence = CoreAiFileEvidence;

function text(record: Record<string, unknown>, key: string) {
  const item = record[key];
  return typeof item === "string" || typeof item === "number" ? String(item) : "";
}
function unavailable(message: string) {
  return (
    <p className="rounded-lg border border-dashed border-border p-4 text-xs leading-relaxed text-muted-foreground">
      {message}
    </p>
  );
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <span className="text-[11px] font-mono font-semibold tracking-normal text-primary">
        {title}
      </span>
      {children}
    </section>
  );
}
function lines(content: string, pattern: RegExp) {
  return content
    .split("\n")
    .map((line, index) => (pattern.test(line) ? `${index + 1}: ${line.trim()}` : ""))
    .filter(Boolean)
    .slice(0, 30);
}
function dependencyHops(snapshot: RepositorySnapshot, target: string) {
  const reverse = new Map<string, string[]>();
  for (const edge of snapshot.dependency_graph?.edges ?? []) {
    if (edge.kind !== "internal" || !edge.from || !edge.to) continue;
    reverse.set(edge.to, [...(reverse.get(edge.to) ?? []), edge.from]);
  }
  const seen = new Set([target]);
  const grouped: Array<{ hop: number; path: string; label: "EXTRACTED" | "INFERRED" }> = [];
  let frontier = [target];
  for (let hop = 1; hop <= 3; hop += 1) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const dependent of reverse.get(current) ?? []) {
        if (seen.has(dependent)) continue;
        seen.add(dependent);
        next.push(dependent);
        grouped.push({ hop, path: dependent, label: hop === 1 ? "EXTRACTED" : "INFERRED" });
      }
    }
    frontier = next;
  }
  return grouped;
}

export function NodeInspector({
  node,
  open,
  onClose,
  repositorySnapshot,
  health,
  calibration,
  consequence,
  learning,
}: Props) {
  const [tab, setTab] = useState<TabId>("code");
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [chainTarget, setChainTarget] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [legacySha, setLegacySha] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [liveProofOpen, setLiveProofOpen] = useState(false);
  const [aiPreferenceLoaded, setAiPreferenceLoaded] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"all" | "critical" | "archive">("all");
  const [historyFocus, setHistoryFocus] = useState<
    "all" | "commits" | "critical" | "fixes" | "reverts"
  >("all");
  const [historyMode, setHistoryMode] = useState<"xray" | "ceo">("xray");
  const [impactEngine, setImpactEngine] = useState<{
    count: number;
    engine: "rust" | "typescript";
    level: string;
    /** Non-empty only when Rust was unavailable and TypeScript answered instead. */
    limitations: string[];
  } | null>(null);
  const memory = useCoreAiMemory(node?.repo ?? repositorySnapshot?.repository?.full_name ?? "");
  const filePath = selectedPath ?? node?.detail?.path ?? node?.analysisRef?.paths?.[0] ?? "";
  const historyScopePaths = node?.analysisRef?.paths?.length
    ? node.analysisRef.paths
    : filePath
      ? [filePath]
      : [];
  const historyScopeLabel =
    node?.kind === "file"
      ? "file"
      : node?.kind === "module"
        ? "module"
        : node?.kind === "domain"
          ? "domain"
          : "repository area";
  const repoName = node?.repo ?? repositorySnapshot?.repository?.full_name ?? "";
  const [owner, repo] = repoName.split("/");
  const live = Boolean(repositorySnapshot && owner && repo);
  // All five pillars read a snapshot narrowed to this node's own analyzed
  // paths. Repository-wide facts are never presented as local to the node.
  const scopedSnapshot = useMemo(
    () => (repositorySnapshot && node ? scopeSnapshotToNode(repositorySnapshot, node) : null),
    [repositorySnapshot, node],
  );

  useEffect(() => {
    if (!open || !scopedSnapshot || !node) {
      setImpactEngine(null);
      return;
    }
    let active = true;
    const files = (scopedSnapshot.analysis?.files ?? []).slice(0, 2_000);
    const paths = files.map((file) => file.path).filter(Boolean);
    const index = new Map(paths.map((path, i) => [path, i]));
    const roles = files.map((file) =>
      file.role === "route" || file.role === "api" ? 1 : file.role === "test" ? 2 : 0,
    );
    const edges = (scopedSnapshot.dependency_graph?.edges ?? [])
      .filter((edge) => edge.kind === "internal" && edge.from && edge.to)
      .map((edge) => ({
        from: index.get(edge.from!),
        to: index.get(edge.to!),
        line: 0,
        typeOnly: false,
      }))
      .filter((edge): edge is { from: number; to: number; line: number; typeOnly: boolean } =>
        typeof edge.from === "number" && typeof edge.to === "number",
      )
      .slice(0, 10_000);
    const seeds = nodePaths(node)
      .map((path) => index.get(path))
      .filter((value): value is number => typeof value === "number");
    const levelNames = ["Low", "Moderate", "High", "Critical"];

    void (async () => {
      const indexed = await indexedImpactWithRust({ edges, roles, seeds, maxDepth: 12 });
      if (!active) return;
      if (indexed.impacts) {
        const runtime = indexed.impacts.filter((item) => !item.typeOnly && item.role !== 2).length;
        const entrypoints = [
          ...new Set([...seeds, ...indexed.impacts.map((item) => item.pathIndex)]),
        ].filter((i: number) => roles[i] === 1).length;
        const code = (await rustLevelFor(runtime, entrypoints, paths.length)) ?? 0;
        setImpactEngine({
          count: indexed.impacts.length,
          engine: "rust",
          level: levelNames[code] ?? "Low",
          limitations: indexed.limitations,
        });
        return;
      }
      // Rust was unavailable. The fallback is allowed here (a dossier should
      // still open), but the limitation is recorded and shown visibly below.
      const result = await impactPathsWithRust(
        paths,
        edges.map((edge) => ({ from: paths[edge.from]!, to: paths[edge.to]! })),
        nodePaths(node),
      );
      if (!active) return;
      const level = levelFor(result.paths.length, 0, paths.length);
      setImpactEngine({
        count: result.paths.length,
        engine: result.engine,
        level,
        limitations: [...indexed.limitations, ...result.limitations],
      });
    })();
    return () => {
      active = false;
    };
  }, [open, scopedSnapshot, node]);

  useEffect(() => {
    let preferred: boolean | null = null;
    try {
      const stored = localStorage.getItem("nykst.core-ai.rail.open");
      if (stored !== null) preferred = stored === "1";
    } catch {
      // Browser storage can be unavailable; the responsive default still works.
    }
    setAiOpen(preferred ?? window.matchMedia("(min-width: 1280px)").matches);
    setAiPreferenceLoaded(true);
  }, []);

  useEffect(() => {
    if (!aiPreferenceLoaded) return;
    try {
      localStorage.setItem("nykst.core-ai.rail.open", aiOpen ? "1" : "0");
    } catch {
      // The rail still works for this session when persistence is unavailable.
    }
  }, [aiOpen, aiPreferenceLoaded]);

  useEffect(() => {
    if (!open || !live || !filePath) {
      setEvidence(null);
      setLoadingEvidence(false);
      return;
    }
    const controller = new AbortController();
    setLoadingEvidence(true);
    setEvidence(null);
    setLegacySha(null);
    fetch(
      `/api/integrations/github/file-evidence?owner=${encodeURIComponent(owner!)}&repo=${encodeURIComponent(repo!)}&path=${encodeURIComponent(filePath)}&branch=${encodeURIComponent(repositorySnapshot?.analysis?.ref ?? repositorySnapshot?.repository?.default_branch ?? "main")}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const payload = (await response.json()) as { evidence?: Evidence; error?: string };
        if (!response.ok || !payload.evidence)
          throw new Error(payload.error ?? "Could not load GitHub file evidence.");
        if (!controller.signal.aborted) setEvidence(payload.evidence);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEvidence(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingEvidence(false);
      });
    return () => controller.abort();
  }, [
    open,
    live,
    filePath,
    owner,
    repo,
    repositorySnapshot?.analysis?.ref,
    repositorySnapshot?.repository?.default_branch,
  ]);

  // A new dossier starts from its own source truth, not the previous node's selected file or answer.
  useEffect(() => {
    setSelectedPath(null);
    setLegacySha(null);
    setChainTarget(null);
    setHistorySearch("");
    setHistoryFilter("all");
    setHistoryFocus("all");
    setHistoryMode("xray");
    if (open) setTab("code");
  }, [open, node?.id, repositorySnapshot?.analysis?.files]);

  const tabs = useMemo(
    () => [
      { id: "code" as const, label: "1. Code Analysis", icon: Code },
      { id: "architecture" as const, label: "2. Architecture", icon: Layers },
      { id: "dependencies" as const, label: "3. Impact", icon: GitBranch },
      { id: "history" as const, label: "4. History", icon: History },
      { id: "memory" as const, label: "5. Memory", icon: Brain },
    ],
    [],
  );

  if (!node) return null;

  const renderCode = () => {
    if (!repositorySnapshot)
      return unavailable(
        "Map a repository to replace this dossier with authenticated repository evidence.",
      );
    const content = evidence?.content ?? "";
    const packageFiles = (repositorySnapshot.files ?? []).filter(
      (file) =>
        /(^|\/)(package\.json|vite\.config\.|tsconfig\.json|Dockerfile|Makefile)/i.test(
          file.path ?? "",
        ) && isSafeCoworkSourcePath(file.path ?? ""),
    );
    return (
      <div className="space-y-4">
        <Card title="Preview">
          <p className="text-xs text-muted-foreground">
            {filePath || "Select a file node to preview its GitHub content."}
          </p>
          {loadingEvidence ? (
            unavailable("Loading the selected file from GitHub…")
          ) : content ? (
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-card p-3 text-[11px] font-mono">
              {content}
            </pre>
          ) : (
            unavailable("No file content was returned by GitHub.")
          )}
        </Card>
        {(node.analysisRef?.paths.length ?? 0) > 1 && (
          <Card title={`Files in this ${historyScopeLabel} (${node.analysisRef?.paths.length})`}>
            <div className="grid gap-1 text-xs font-mono">
              {node.analysisRef?.paths.slice(0, 40).map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() => setSelectedPath(path)}
                  className={cn(
                    "truncate rounded px-2 py-1 text-left transition-colors hover:bg-secondary",
                    path === filePath && "bg-primary/10 text-primary",
                  )}
                >
                  {path}
                </button>
              ))}
            </div>
          </Card>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Card title="Export">
            <p className="text-xs text-muted-foreground">
              SHA:{" "}
              <span className="font-mono text-foreground">{evidence?.sha ?? "Unavailable"}</span>
            </p>
            <a
              href={
                repositorySnapshot.repository?.html_url
                  ? `${repositorySnapshot.repository.html_url}/blob/${repositorySnapshot.repository.default_branch ?? "main"}/${filePath}`
                  : undefined
              }
              target="_blank"
              rel="noreferrer"
              className="text-xs text-primary underline"
            >
              Open exact file on GitHub
            </a>
          </Card>
          <Card title="Import">
            <div className="space-y-1 text-xs font-mono">
              {(evidence?.imports ?? []).slice(0, 20).map((item, index) => (
                <div key={`${item.target}-${index}`}>
                  L{item.line} · {item.target}{" "}
                  <span className={item.resolved ? "text-emerald-400" : "text-primary"}>
                    {item.resolved ? "RESOLVED" : "UNRESOLVED"}
                  </span>
                </div>
              ))}
              {!evidence?.imports.length && (
                <span className="text-muted-foreground">No imports extracted.</span>
              )}
            </div>
          </Card>
        </div>
        <Card title="Environment and services">
          <div className="flex flex-wrap gap-2 text-xs font-mono">
            {packageFiles.map((file) => (
              <button
                key={file.path}
                onClick={() => setSelectedPath(file.path ?? null)}
                className="rounded border border-border px-2 py-1 hover:border-primary"
              >
                {file.path}
              </button>
            ))}
          </div>
          {!packageFiles.length &&
            unavailable("No package or configuration files were included in the current tree.")}
        </Card>
        <Card title="Risk">
          <p className="text-xs leading-relaxed">
            Observed risk is limited to the retrieved evidence:{" "}
            {evidence?.blindSpots.length
              ? `${evidence.blindSpots.length} blind spot(s) were detected.`
              : "no blind spot was detected by the bounded parser."}{" "}
            This is not a runtime risk score.
          </p>
        </Card>
      </div>
    );
  };

  const analyzed = Boolean(repositorySnapshot?.analysis?.files);

  const renderArchitecture = () => {
    if (!repositorySnapshot)
      return unavailable("Architecture is unavailable until GitHub is connected.");
    if (analyzed)
      return (
        <ArchitecturePanel
          snapshot={scopedSnapshot ?? repositorySnapshot}
          onNavigate={(path) => {
            setSelectedPath(path);
            setTab("code");
          }}
        />
      );
    const architectureSnapshot = scopedSnapshot ?? repositorySnapshot;
    const files = architectureSnapshot.files ?? [];
    const folders = [
      ...new Set(files.map((file) => file.path?.split("/").slice(0, -1).join("/")).filter(Boolean)),
    ].slice(0, 80) as string[];
    const entries = files.filter((file) =>
      /(^|\/)(main|index|server|app)\.(tsx?|jsx?|py|go)$/.test(file.path ?? ""),
    );
    return (
      <div className="space-y-4">
        <Card title="Stack">
          <div className="grid grid-cols-2 gap-3 text-xs font-mono">
            <div>
              Language signals{" "}
              <strong>
                {[
                  ...new Set(files.map((file) => file.path?.split(".").pop()).filter(Boolean)),
                ].join(", ") || "Unavailable"}
              </strong>
            </div>
            <div>
              Build / validation{" "}
              <strong>
                {architectureSnapshot.validation_profile?.commands?.join(", ") || "Unavailable"}
              </strong>
            </div>
            <div>
              Package manager{" "}
              <strong>
                {architectureSnapshot.validation_profile?.package_manager ?? "Unavailable"}
              </strong>
            </div>
            <div>
              Key libraries{" "}
              <strong>
                {architectureSnapshot.validation_profile?.key_libraries?.join(", ") || "Unavailable"}
              </strong>
            </div>
            <div>
              Config files{" "}
              <strong>
                {
                  files.filter((file) => /config|\.env|Dockerfile|Makefile/i.test(file.path ?? ""))
                    .length
                }
              </strong>
            </div>
          </div>
        </Card>
        <Card title="Module map">
          <div className="space-y-1 text-xs">
            {folders.map((folder) => (
              <button
                key={folder}
                onClick={() => setSelectedPath(folder)}
                className="block w-full rounded px-2 py-1 text-left hover:bg-secondary"
              >
                <span className="font-mono">{folder}</span>{" "}
                <span className="text-muted-foreground">
                  · {files.filter((file) => file.path?.startsWith(`${folder}/`)).length} files
                </span>
              </button>
            ))}
            {!folders.length && unavailable("No folder map available.")}
          </div>
        </Card>
        <Card title="Entry points">
          <div className="flex flex-wrap gap-2 text-xs font-mono">
            {entries.map((file) => (
              <button
                key={file.path}
                onClick={() => setSelectedPath(file.path ?? null)}
                className="rounded border border-border px-2 py-1 hover:border-primary"
              >
                {file.path}
              </button>
            ))}
            {!entries.length && (
              <span className="text-muted-foreground">
                No conventional entry point was identified.
              </span>
            )}
          </div>
        </Card>
        <Card title="Dependency direction">
          <div className="space-y-1 text-xs font-mono">
            {(architectureSnapshot.dependency_graph?.edges ?? [])
              .filter((edge) => edge.kind === "internal")
              .slice(0, 80)
              .map((edge, index) => (
                <div key={`${edge.from}-${edge.to}-${index}`}>
                  {edge.from} → {edge.to}
                </div>
              ))}
            {!(architectureSnapshot.dependency_graph?.edges ?? []).some(
              (edge) => edge.kind === "internal",
            ) && (
              <span className="text-muted-foreground">
                No internal dependency direction was captured.
              </span>
            )}
          </div>
        </Card>
      </div>
    );
  };

  const renderDependencies = () => {
    if (!repositorySnapshot)
      return unavailable("Dependencies are unavailable until GitHub is connected.");
    if (analyzed && node.analysisRef)
      // ImpactPanel seeds on this node's own paths; it needs the full import
      // graph to trace dependents outside the node.
      return <ImpactPanel snapshot={repositorySnapshot} node={node} />;
    if (analyzed)
      return unavailable(
        "This node has no analyzed source paths. Connect a repository ingested with the compiler engine for impact evidence.",
      );
    const hops = dependencyHops(scopedSnapshot ?? repositorySnapshot, filePath);
    const directLines = new Map((evidence?.dependents ?? []).map((item) => [item.path, item.line]));
    return (
      <div className="space-y-4">
        <Card title="Imports">
          <div className="space-y-1 text-xs font-mono">
            {(evidence?.imports ?? []).map((item, index) => (
              <div key={`${item.target}-${index}`}>
                L{item.line} · {item.target} ·{" "}
                {item.resolved ? "EXTRACTED / RESOLVED" : "EXTRACTED / UNRESOLVED"}
              </div>
            ))}
            {!evidence?.imports.length && (
              <span className="text-muted-foreground">No imports extracted.</span>
            )}
          </div>
        </Card>
        <Card title="Dependents">
          <div className="space-y-1 text-xs font-mono">
            {(evidence?.dependents ?? []).slice(0, 60).map((item, index) => (
              <button
                key={`${item.path}-${index}`}
                onClick={() => setChainTarget(item.path)}
                className="block w-full text-left hover:text-primary"
              >
                L{item.line} · {item.path} · EXTRACTED
              </button>
            ))}
            {!evidence?.dependents.length && (
              <span className="text-muted-foreground">No direct importers were proven.</span>
            )}
          </div>
        </Card>
        <Card title="Blast radius">
          <div className="space-y-1 text-xs font-mono">
            {hops.map((item) => (
              <button
                key={`${item.hop}-${item.path}`}
                onClick={() => setChainTarget(item.path)}
                className="block w-full text-left hover:text-primary"
              >
                Hop {item.hop} · {item.path} · line {directLines.get(item.path) ?? "unavailable"} ·{" "}
                {item.label}
              </button>
            ))}
            {!hops.length && (
              <span className="text-muted-foreground">
                No transitive dependents were extracted from the bounded graph.
              </span>
            )}
          </div>
          {chainTarget && <p className="mt-2 text-xs font-mono">Chain target: {chainTarget}</p>}
        </Card>
        <Card title="Blind spots">
          <div className="space-y-1 text-xs">
            {(evidence?.blindSpots ?? []).map((item) => (
              <p key={item}>• {item}</p>
            ))}
            {!evidence?.blindSpots.length && (
              <p>No blind spots reported by the bounded extractor.</p>
            )}
          </div>
        </Card>
      </div>
    );
  };

  const renderHistory = () => {
    const legacy = evidence?.legacyVersions ?? [];
    const selectedLegacy = legacy.find((version) => version.sha === legacySha) ?? legacy[0];
    const reverts = (evidence?.commits ?? []).filter((commit) =>
      /revert/i.test(text(commit, "message") || text(commit, "commit")),
    );
    const fixes = (evidence?.commits ?? []).filter((commit) =>
      /fix|bug|patch/i.test(text(commit, "message")),
    );
    // Count real commits per path from this node's scoped history, never the
    // single fetched file's snapshot count reused across every path.
    const pathChanges = new Map<string, { count: number; message: string; at: string }>();
    for (const commit of scopedSnapshot?.history?.commits ?? []) {
      for (const path of commit.files) {
        const entry = pathChanges.get(path);
        if (entry) entry.count += 1;
        else pathChanges.set(path, { count: 1, message: commit.message, at: commit.date });
      }
    }
    const historyItems = [
      ...historyScopePaths.map((path) => {
        const change = pathChanges.get(path);
        return {
          path,
          label: path === filePath ? `Selected ${historyScopeLabel}` : `Inside selected ${historyScopeLabel}`,
          count: change?.count ?? 0,
          message:
            change?.message ??
            (path === filePath && selectedLegacy?.message
              ? selectedLegacy.message
              : "No commit touched this path in the captured GitHub history."),
          kind: "archive" as const,
        };
      }),
      ...(evidence?.coChange ?? []).slice(0, 12).map((item) => ({
        path: item.path,
        label: "Changed with it",
        count: item.count,
        message: `Changed together in ${item.count} observed commit${item.count === 1 ? "" : "s"}`,
        kind: "archive" as const,
      })),
    ].filter(
      (item) => item.path && item.path.toLowerCase().includes(historySearch.trim().toLowerCase()),
    );
    const visibleItems = historyItems.filter(
      (item) =>
        historyFilter === "all" ||
        (historyFilter === "critical" && (item.path === filePath || item.count >= 3)) ||
        (historyFilter === "archive" && item.kind === "archive"),
    );
    const riskCount = historyItems.filter(
      (item) => item.path === filePath || item.count >= 3,
    ).length;
    const contextCommits = (scopedSnapshot?.history?.commits ?? [])
      .filter(
        (commit) =>
          historyScopePaths.length === 0 ||
          commit.files.some((path) => historyScopePaths.includes(path)),
      )
      .slice(0, 40);
    const contextPulls = (scopedSnapshot?.history?.pullRequests ?? [])
      .filter(
        (pull) =>
          historyScopePaths.length === 0 ||
          pull.files.some((path) => historyScopePaths.includes(path)),
      )
      .slice(0, 20);
    const focusedCommits = contextCommits.filter((commit) =>
      historyFocus === "fixes"
        ? /fix|bug|patch/i.test(commit.message)
        : historyFocus === "reverts"
          ? /revert/i.test(commit.message)
          : true,
    );
    const focusedItems =
      historyFocus === "critical"
        ? visibleItems.filter((item) => item.path === filePath || item.count >= 3)
        : visibleItems;
    const age = selectedLegacy?.date ? new Date(selectedLegacy.date).getFullYear() : "—";
    const maxChangeCount = Math.max(1, ...historyItems.map((item) => item.count));
    const openPath = repositorySnapshot?.repository?.html_url
      ? `${repositorySnapshot.repository.html_url}/blob/${selectedLegacy?.sha ?? repositorySnapshot.repository.default_branch ?? "main"}/${filePath}`
      : undefined;

    return (
      <div className="space-y-5 pb-8">
        <section className="overflow-hidden rounded-2xl border border-border bg-[linear-gradient(135deg,#151b29_0%,#10141d_60%,#191329_100%)] shadow-xl shadow-black/10">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl border border-primary/30 bg-primary/15 text-primary">
                <Archive className="size-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono tracking-normal text-primary/80">
                  History
                </div>
                <h3 className="mt-1 text-lg font-semibold tracking-tight">Legacy Code Vault</h3>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-muted-foreground">
              <Clock3 className="size-3.5" /> Real GitHub history · read-only
              <div className="flex rounded-lg border border-white/10 p-0.5">
                {(
                  [
                    ["xray", "Developer X-Ray"],
                    ["ceo", "CEO Command"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    onClick={() => setHistoryMode(value)}
                    className={cn(
                      "rounded-md px-2 py-1 text-[10px] transition",
                      historyMode === value
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-white/10 sm:grid-cols-4 sm:divide-y-0">
            <button
              onClick={() => setHistoryFocus("commits")}
              className={cn(
                "w-full p-5 text-left transition hover:bg-white/5",
                historyFocus === "commits" && "bg-primary/10",
              )}
            >
              <div className="text-[10px] tracking-normal text-muted-foreground">
                Changes here
              </div>
              <div className="mt-2 text-2xl font-semibold">{contextCommits.length}</div>
              <div className="mt-1 text-[11px] text-muted-foreground">matching commits</div>
            </button>
            <button
              onClick={() => {
                setHistoryFocus("critical");
                setHistoryFilter("critical");
              }}
              className={cn(
                "w-full p-5 text-left transition hover:bg-white/5",
                historyFocus === "critical" && "bg-primary/10",
              )}
            >
              <div className="text-[10px] tracking-normal text-muted-foreground">
                Critical scope
              </div>
              <div className="mt-2 flex items-center gap-2 text-2xl font-semibold text-rose-300">
                <ShieldAlert className="size-5" />
                {riskCount}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">high-change modules</div>
            </button>
            <button
              onClick={() => setHistoryFocus("fixes")}
              className={cn(
                "w-full p-5 text-left transition hover:bg-white/5",
                historyFocus === "fixes" && "bg-primary/10",
              )}
            >
              <div className="text-[10px] tracking-normal text-muted-foreground">
                Fix signals
              </div>
              <div className="mt-2 text-2xl font-semibold text-amber-200">{fixes.length}</div>
              <div className="mt-1 text-[11px] text-muted-foreground">fix-like commits</div>
            </button>
            <button
              onClick={() => setHistoryFocus("reverts")}
              className={cn(
                "w-full p-5 text-left transition hover:bg-white/5",
                historyFocus === "reverts" && "bg-primary/10",
              )}
            >
              <div className="text-[10px] tracking-normal text-muted-foreground">
                Revert signals
              </div>
              <div className="mt-2 text-2xl font-semibold text-violet-200">{reverts.length}</div>
              <div className="mt-1 text-[11px] text-muted-foreground">detected in messages</div>
            </button>
          </div>
        </section>

        {historyMode === "xray" ? (
          <section className="grid gap-2 rounded-2xl border border-border bg-surface p-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              [
                "Live source & truth pins",
                selectedLegacy?.content
                  ? `${selectedLegacy.content.split("\n").length} lines · ${selectedLegacy.sha?.slice(0, 8)}`
                  : "No archived source loaded",
              ],
              [
                "Inputs / outputs",
                `${evidence?.imports.length ?? 0} imports · ${evidence?.dependents.length ?? 0} direct callers`,
              ],
              [
                "Downstream blast radius",
                `${evidence?.coChange.length ?? 0} co-change signals · ${riskCount} high-change modules`,
              ],
              [
                "Traps & quirks",
                `${evidence?.blindSpots.length ?? 0} parser blind spots · no invented runtime claims`,
              ],
              [
                "Safe change recipe",
                repositorySnapshot
                  ? "Compare history, imports, and snapshots before editing"
                  : "Map a repository for verified evidence",
              ],
            ].map(([title, value]) => (
              <div key={title} className="rounded-xl border border-border/70 bg-background/45 p-3">
                <div className="text-[9px] font-mono tracking-normal text-primary">
                  {title}
                </div>
                <div className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                  {value}
                </div>
              </div>
            ))}
          </section>
        ) : (
          <section className="rounded-2xl border border-border bg-surface p-4">
            <div className="mb-3">
              <h3 className="text-sm font-semibold">Change concentration in this {historyScopeLabel}</h3>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Observed commit counts per path in the captured GitHub history.
              </p>
            </div>
            <div className="space-y-2">
              {focusedItems.slice(0, 12).map((item) => {
                const share = Math.round((item.count / maxChangeCount) * 100);
                return (
                  <button
                    key={`bottleneck-${item.path}`}
                    onClick={() => {
                      setHistoryMode("xray");
                      if (item.path !== filePath) setSelectedPath(item.path);
                    }}
                    className="group grid w-full gap-2 rounded-xl border border-border/70 p-3 text-left transition hover:border-primary/60 sm:grid-cols-[minmax(150px,1fr)_minmax(120px,1fr)_auto_auto] sm:items-center"
                  >
                    <span className="min-w-0 truncate font-mono text-[11px] text-foreground">
                      {item.path}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-background">
                        <span
                          className="block h-full rounded-full bg-primary transition-all group-hover:bg-primary-glow"
                          style={{ width: `${share}%` }}
                        />
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {item.count} observed change{item.count === 1 ? "" : "s"}
                      </span>
                    </span>
                    <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-[10px] text-amber-200">
                      {item.count >= 3 ? "Coupled state" : "Observed"}
                    </span>
                    <span className="text-[10px] text-primary">Open Code X-Ray →</span>
                  </button>
                );
              })}
              {!focusedItems.length &&
                unavailable("No bottleneck evidence is available for this graph area.")}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface/70 p-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
              placeholder="Search module name, stack, or warning"
              className="h-10 w-full rounded-lg border border-border bg-background/70 pl-9 pr-3 text-xs outline-none transition focus:border-primary/60"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto">
            {(
              [
                ["all", "All history"],
                ["critical", "High change"],
                ["archive", "Snapshots"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                onClick={() => setHistoryFilter(value)}
                className={cn(
                  "whitespace-nowrap rounded-lg border px-3 py-2 text-[11px] transition",
                  historyFilter === value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="hidden whitespace-nowrap text-[11px] text-muted-foreground lg:block">
            {visibleItems.length} modules
          </span>
        </section>

        <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-semibold">What changed in this {historyScopeLabel}</h3>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Only commits and pull requests touching this graph area are shown.
            </p>
          </div>
          {focusedCommits.length
            ? focusedCommits.slice(0, 12).map((commit) => (
                <a
                  key={commit.sha}
                  href={commit.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg border border-border/70 p-3 text-xs hover:border-primary"
                >
                  <span className="font-mono text-primary">
                    {commit.sha.slice(0, 7)} · {commit.date.slice(0, 10)}
                  </span>
                  <span className="mt-1 block">{commit.message}</span>
                  <span className="mt-1 block text-[10px] text-muted-foreground">
                    {commit.author} ·{" "}
                    {commit.files
                      .filter((path) => historyScopePaths.includes(path))
                      .slice(0, 4)
                      .join(", ") || "selected area"}
                  </span>
                </a>
              ))
            : unavailable(
                historyFocus === "fixes"
                  ? "No fix-like commits were found for this graph area."
                  : historyFocus === "reverts"
                    ? "No revert commits were found for this graph area."
                    : "No matching commits were found for this graph area.",
              )}
          {contextPulls.length > 0 && (
            <div className="border-t border-border pt-3">
              <p className="mb-2 text-[10px] tracking-normal text-muted-foreground">
                Related pull requests
              </p>
              {contextPulls.slice(0, 8).map((pull) => (
                <a
                  key={pull.number}
                  href={pull.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block py-1 text-xs hover:text-primary"
                >
                  #{pull.number} · {pull.title}{" "}
                  <span className="text-muted-foreground">· {pull.state}</span>
                </a>
              ))}
            </div>
          )}
        </section>

        <div className="grid gap-4 xl:grid-cols-[minmax(300px,0.82fr)_minmax(0,1.45fr)]">
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h3 className="text-sm font-semibold">Vaulted modules</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Select a module to inspect its historical context.
                </p>
              </div>
              <span className="rounded-full border border-border px-2 py-1 text-[10px] text-muted-foreground">
                {visibleItems.length}
              </span>
            </div>
            {visibleItems.map((item, index) => (
              <button
                key={`${item.path}-${index}`}
                onClick={() => {
                  if (item.path !== filePath) setSelectedPath(item.path);
                  setLegacySha(null);
                }}
                className={cn(
                  "group w-full rounded-xl border p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg hover:shadow-primary/5",
                  item.path === filePath
                    ? "border-primary/60 bg-primary/10"
                    : "border-border bg-surface",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold text-foreground">
                      {item.path}
                    </div>
                    <div className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {item.message}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-md border px-2 py-1 text-[10px]",
                      item.count >= 3
                        ? "border-rose-400/30 bg-rose-400/10 text-rose-200"
                        : "border-violet-400/30 bg-violet-400/10 text-violet-200",
                    )}
                  >
                    {item.count >= 3 ? "Critical" : "Archived"}
                  </span>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3 text-[10px] text-muted-foreground">
                  <span>{item.label}</span>
                  <span>
                    {item.count} evidence point{item.count === 1 ? "" : "s"}{" "}
                    <ExternalLink className="ml-1 inline size-3 transition group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            ))}
            {!visibleItems.length &&
              unavailable(
                evidence
                  ? "No modules match this filter."
                  : "Map a repository or select a file node to populate the evidence vault.",
              )}
          </section>

          <section className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded-md border border-rose-400/30 bg-rose-400/10 px-2 py-1 text-[10px] font-medium text-rose-200">
                    {riskCount ? "HIGH CHANGE" : "ARCHIVED"}
                  </span>
                  <span className="text-[10px] tracking-normal text-muted-foreground">
                    selected evidence
                  </span>
                </div>
                <h3 className="mt-3 break-words font-mono text-sm font-semibold">
                  {filePath || "No file selected"}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {selectedLegacy?.message ||
                    "Historical source and commit context will appear here when GitHub evidence is available."}
                </p>
              </div>
              <div className="flex gap-2">
                {openPath && (
                  <a
                    href={openPath}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-border p-2 text-muted-foreground transition hover:border-primary hover:text-primary"
                    title="Open on GitHub"
                  >
                    <ExternalLink className="size-4" />
                  </a>
                )}
                {selectedLegacy?.content && (
                  <button
                    onClick={() => navigator.clipboard?.writeText(selectedLegacy.content)}
                    className="rounded-lg border border-border p-2 text-muted-foreground transition hover:border-primary hover:text-primary"
                    title="Copy code"
                  >
                    <Copy className="size-4" />
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 border-b border-border py-4 text-xs">
              <div>
                <div className="text-[10px] tracking-normal text-muted-foreground">
                  Origin
                </div>
                <strong className="mt-1 block">{age}</strong>
              </div>
              <div>
                <div className="text-[10px] tracking-normal text-muted-foreground">
                  Snapshots
                </div>
                <strong className="mt-1 block">{legacy.length}</strong>
              </div>
              <div>
                <div className="text-[10px] tracking-normal text-muted-foreground">
                  Lines
                </div>
                <strong className="mt-1 block">
                  {selectedLegacy?.content
                    ? selectedLegacy.content.split("\n").length.toLocaleString()
                    : "—"}
                </strong>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/5 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-100">
                <ShieldAlert className="size-4" /> Legacy context &amp; quirks
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-amber-100/70">
                This explanation is grounded in the retrieved source and commit message. Compare
                imports, branching, side effects, and co-change evidence before editing. Runtime
                behavior is not asserted without logs or traces.
              </p>
            </div>
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-mono tracking-normal text-muted-foreground">
                  Read-only archive snapshot
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {selectedLegacy?.sha?.slice(0, 8) || "no sha"}
                </span>
              </div>
              <pre className="max-h-[31rem] overflow-auto rounded-xl border border-border bg-[#0b0f17] p-4 text-[11px] leading-relaxed text-slate-300 shadow-inner">
                {selectedLegacy?.content ||
                  evidence?.content ||
                  "Historical content unavailable. Select a GitHub-backed file to load the archive."}
              </pre>
            </div>
            {legacy.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {legacy.map((version) => (
                  <button
                    key={version.sha}
                    onClick={() => setLegacySha(version.sha)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-[10px] transition",
                      selectedLegacy?.sha === version.sha
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border text-muted-foreground hover:border-primary/50",
                    )}
                  >
                    <span className="block font-mono">{version.sha.slice(0, 8)}</span>
                    <span>
                      {version.date
                        ? new Date(version.date).toLocaleDateString()
                        : "date unavailable"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  };

  const renderMemory = () => {
    const currentRepository = repositorySnapshot?.repository?.full_name ?? repoName;
    const scopedPaths = nodePaths(node);
    const nodeAnswers = memory.items.filter(
      (item) => item.nodeId === node.id || (!!item.filePath && scopedPaths.includes(item.filePath)),
    );
    const saved = (nodeAnswers.length ? nodeAnswers : memory.items).filter(
      (item) => item.repository === currentRepository,
    );
    const why =
      node && repositorySnapshot
        ? buildBeforeYouActEnvelope(
            node,
            scopedSnapshot ?? repositorySnapshot,
            "Explain why this code exists",
          )
        : null;
    const institutional = buildNodeMemory({
      node,
      snapshot: repositorySnapshot ?? null,
      answers: saved.map((item) => ({
        question: item.question,
        createdAt: item.createdAt,
        pillar: item.pillar,
      })),
    });
    return (
      <div className="space-y-4">
        <Card title="Institutional memory">
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="text-primary font-mono font-semibold uppercase">
              {institutional.depth}
            </span>
            <span className="text-muted-foreground">
              · {institutional.score}/100 evidence depth
            </span>
            {node.owners.length > 0 && (
              <span className="text-muted-foreground">· owners: {node.owners.join(", ")}</span>
            )}
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-background">
            <div
              className="bg-primary h-full rounded-full"
              style={{ width: `${institutional.score}%` }}
            />
          </div>
          <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px]">
            <span>{institutional.counts.commits} commits</span>
            <span>{institutional.counts.pullRequests} PRs</span>
            <span>{institutional.counts.issues} issues</span>
            <span>{institutional.counts.decisions} decisions</span>
            <span>{institutional.counts.reverts} reverts</span>
            <span>{institutional.counts.fixes} fixes</span>
            <span>{institutional.counts.days} days of history</span>
          </div>
          {institutional.people.length > 0 && (
            <div className="border-border flex flex-wrap gap-x-3 gap-y-1 border-t pt-2 text-[10px]">
              <span className="text-muted-foreground">Shaped by</span>
              {institutional.people.map((person) => (
                <span key={person.actor} className="font-mono">
                  {person.actor} <span className="text-muted-foreground">×{person.count}</span>
                </span>
              ))}
            </div>
          )}
        </Card>
        <Card title="Evidence timeline">
          {institutional.entries.length ? (
            <ol className="space-y-1.5">
              {institutional.entries.map((entry) => {
                const body = (
                  <>
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="text-primary font-mono uppercase">{entry.kind}</span>
                      {entry.actor && <span className="text-muted-foreground">@{entry.actor}</span>}
                      {entry.at > "1990" && (
                        <span className="text-muted-foreground ml-auto">{entry.at.slice(0, 10)}</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-medium">{entry.title}</p>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                      {entry.detail}
                    </p>
                  </>
                );
                return (
                  <li key={entry.id} className="border-border bg-background/60 rounded-lg border p-2.5">
                    {entry.url ? (
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block transition-colors hover:text-primary"
                      >
                        {body}
                      </a>
                    ) : (
                      body
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-muted-foreground text-xs">
              No repository history was captured for this area.
            </p>
          )}
        </Card>
        <Card title="Why this exists">
          {why ? (
            <div className="space-y-3">
              <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[10px]">
                <span className="text-primary font-mono uppercase">{why.confidence} evidence</span>
                {node.owners.length > 0 && <span>· owners: {node.owners.join(", ")}</span>}
              </div>
              {why.origin.length > 0 ? (
                <ul className="space-y-1.5">
                  {why.origin.slice(0, 4).map((item) => (
                    <li key={item.title} className="border-border bg-background/60 rounded-lg border p-2.5">
                      <p className="text-xs font-medium">{item.title}</p>
                      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                        {item.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-[11px]">
                  No origin record was found in the connected history. Treat this code as unexplained
                  until proven otherwise.
                </p>
              )}
              {why.historicalChanges.length > 0 && (
                <p className="text-muted-foreground text-[10px]">
                  {why.historicalChanges.length} historical change(s) and {why.coChanged.length}{" "}
                  co-change pattern(s) support this explanation.
                </p>
              )}
              {why.evidence.slice(0, 5).map((item, index) => (
                <p key={index} className="text-muted-foreground font-mono text-[10px]">
                  {item.source} · {item.label}
                </p>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-[11px]">
              Connect a repository to see the evidence behind this code.
            </p>
          )}
        </Card>
        <Card title="Answers with evidence">
          <p className="text-muted-foreground text-xs leading-relaxed">
            Every answer stays here with the source, commit, decision and impact that supported it.
          </p>
          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors"
          >
            <Sparkles className="size-3.5" /> Ask Nykst
          </button>
          {!memory.ready ? (
            <p className="text-xs text-muted-foreground">Loading saved answers…</p>
          ) : saved.length ? (
            <div className="space-y-2">
              {saved.slice(0, 6).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAiOpen(true)}
                  className="border-border bg-background/60 hover:border-primary/35 block w-full rounded-xl border p-3 text-left transition-colors"
                >
                  <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                    <span className="text-primary font-semibold uppercase">{item.pillar}</span>
                    {item.pinned && <span>Pinned</span>}
                    <span className="ml-auto">{item.sources.length} sources</span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs font-medium">{item.question}</p>
                  <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed">
                    {item.answer}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              No evidence-backed answers have been saved for this repository yet. Ask Nykst to start
              a persistent, repository-scoped memory.
            </p>
          )}
        </Card>
      </div>
    );
  };

  const content =
    tab === "code"
      ? renderCode()
      : tab === "architecture"
        ? renderArchitecture()
        : tab === "dependencies"
          ? renderDependencies()
          : tab === "history"
            ? renderHistory()
            : renderMemory();
  const aiPillar: CoreAiPillar = tab === "dependencies" ? "impact" : tab;

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="border-border bg-card h-[92vh] w-[min(1480px,calc(100vw-1rem))] max-w-[min(1480px,calc(100vw-1rem))] gap-0 overflow-hidden p-0 [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">
          {node.label} · {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Repository-backed code analysis, architecture, impact, history, memory, and Nykst AI.
        </DialogDescription>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <aside className="w-full shrink-0 border-b border-border bg-surface p-3 sm:w-64 sm:border-b-0 sm:border-r sm:p-4">
            <div className="border-b border-border pb-4">
              <span className="text-[10px] font-mono tracking-normal text-primary">
                System dossier
              </span>
              <h3 className="mt-1 truncate text-sm font-semibold">{node.label}</h3>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {live ? "GitHub-grounded" : "No connected evidence"}
                {impactEngine && (
                  <span className="mt-0.5 block text-[9px]">
                    <span className={impactEngine.engine === "rust" ? "text-positive" : "text-amber-400"}>
                      {impactEngine.engine === "rust"
                        ? "Rust engine"
                        : "TypeScript fallback · Rust unavailable"}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      · {impactEngine.count} impacted · {impactEngine.level}
                    </span>
                    {impactEngine.limitations.length > 0 && (
                      <span className="mt-1 block leading-relaxed text-amber-400/90">
                        {impactEngine.limitations[0]}
                      </span>
                    )}
                  </span>
                )}
              </p>
            </div>
            <nav className="flex gap-1 overflow-x-auto pt-3 sm:block sm:space-y-1">
              {tabs.map(({ id, label, icon: Icon }) => (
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
          </aside>
          <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto bg-background/50 p-4 sm:p-6 lg:p-8">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">
                  {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {repoName || "Repository unavailable"} ·{" "}
                  <span className="break-words">
                    {node.detail?.path ?? "select a file for file-level evidence"}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAiOpen((value) => !value)}
                  aria-pressed={aiOpen}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors",
                    aiOpen
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-surface text-foreground hover:border-primary/40 hover:text-primary",
                  )}
                >
                  <Sparkles className="size-3.5" /> Ask Nykst
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dossier"
                  className="text-muted-foreground hover:text-foreground hover:bg-surface-2 rounded-lg p-2 transition-colors"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            {loadingEvidence && (
              <p className="mb-4 text-xs text-muted-foreground">
                Fetching exact GitHub file evidence…
              </p>
            )}
            {(health || calibration) && (
              <Card title="Live state">
                <button
                  type="button"
                  onClick={() => setLiveProofOpen((v) => !v)}
                  aria-expanded={liveProofOpen}
                  className="border-border bg-background/60 hover:border-primary/40 flex w-full items-center justify-between gap-3 rounded-xl border p-4 text-left transition-colors"
                >
                  <span className="min-w-0 flex-1 space-y-2">
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                      {health && (
                        <>
                          <span>
                            Health <strong>{health.score}/100</strong> · {health.label} ·{" "}
                            <span className="font-mono">{health.source ?? "workspace"}</span>
                          </span>
                          <span className="text-muted-foreground">
                            {health.signals
                              ? `${health.signals} signals · ${health.critical} critical · ${health.errors} errors`
                              : "No path-level signals yet"}
                          </span>
                        </>
                      )}
                      {calibration && (
                        <span className="text-muted-foreground">
                          {calibration.path ? "Path accuracy" : "Repository accuracy"}{" "}
                          <strong>
                            {calibration.accuracy === null ? "unresolved" : `${calibration.accuracy}%`}
                          </strong>{" "}
                          across {calibration.reviews} review(s) · {calibration.calibration}
                        </span>
                      )}
                    </span>
                    {learning && (
                      <span className="text-muted-foreground block text-[10px]">
                        Workspace-wide learning: {learning.predictions} predictions ·{" "}
                        {learning.outcomes} outcomes · {learning.resolved} resolved ·{" "}
                        {learning.caught} risks caught
                      </span>
                    )}
                  </span>
                  <span className="text-primary shrink-0 font-mono text-[10px]">
                    {liveProofOpen ? "Hide proof ▲" : "Show proof ▼"}
                  </span>
                </button>
                {calibration && (
                  <p className="text-muted-foreground text-[10px]">
                    Outcomes do not carry a code path, so accuracy is matched to the prediction&apos;s
                    path within the same repository.
                  </p>
                )}
                {liveProofOpen && (
                  <div className="border-border bg-background space-y-3 rounded-xl border p-4">
                    <p className="text-primary font-mono text-[10px] font-semibold">
                      PROOF — every number above, and where it came from
                    </p>
                    <ul className="space-y-2 text-[11px] leading-relaxed">
                      <li>
                        <strong className="text-foreground">Health score {health ? `${health.score}/100` : "—"}</strong>{" "}
                        <span className="text-muted-foreground">
                          — computed by <code className="font-mono">lib/part-health.ts</code> from the
                          signals Nykst actually indexed for this path, not a global average.
                        </span>
                      </li>
                      {health && (
                        <li>
                          <span className="text-muted-foreground">Inputs:</span>{" "}
                          <strong>{health.signals ?? 0}</strong> signals ·{" "}
                          <strong>{health.critical ?? 0}</strong> critical ·{" "}
                          <strong>{health.errors ?? 0}</strong> errors · source{" "}
                          <code className="font-mono">{health.source ?? "workspace"}</code> · label{" "}
                          <code className="font-mono">{health.label}</code>
                        </li>
                      )}
                      {calibration && (
                        <li>
                          <strong className="text-foreground">
                            Accuracy{" "}
                            {calibration.accuracy === null ? "unresolved" : `${calibration.accuracy}%`}
                          </strong>{" "}
                          <span className="text-muted-foreground">
                            — Wilson-scored match between stored predictions and the outcomes that
                            arrived for{" "}
                            <code className="font-mono">
                              {calibration.path ?? "this repository"}
                            </code>
                            .<br />
                            Based on <strong>{calibration.reviews}</strong> reviewed change(s) ·{" "}
                            verdict <code className="font-mono">{calibration.calibration}</code>.
                          </span>
                        </li>
                      )}
                      {learning && (
                        <li>
                          <span className="text-muted-foreground">Workspace ledger:</span>{" "}
                          <strong>{learning.predictions}</strong> predictions stored ·{" "}
                          <strong>{learning.outcomes}</strong> outcomes recorded ·{" "}
                          <strong>{learning.resolved}</strong> resolved ·{" "}
                          <strong>{learning.caught}</strong> risks caught before they shipped
                          {learning.lastOutcomeAt
                            ? ` · last outcome ${new Date(learning.lastOutcomeAt).toLocaleString()}`
                            : " · no outcome timestamp on file"}
                        </li>
                      )}
                    </ul>
                    <p className="text-muted-foreground text-[10px]">
                      Nothing above is estimated. If a value is missing, the guard stays neutral
                      until a real outcome arrives — Nykst never invents one.
                    </p>
                  </div>
                )}
              </Card>
            )}
            <div className="min-w-0 w-full max-w-full">{content}</div>
          </main>
          {aiOpen && (
            <CoreAiRail
              node={node}
              pillar={aiPillar}
              {...(repositorySnapshot ? { snapshot: repositorySnapshot } : {})}
              scopePath={filePath}
              fileEvidence={evidence}
              evidenceLoading={loadingEvidence}
              live={live}
              onClose={() => setAiOpen(false)}
              onOpenPath={(path) => {
                setSelectedPath(path);
                setTab("code");
              }}
              memory={memory}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

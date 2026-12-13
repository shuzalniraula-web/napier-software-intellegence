import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileCode2,
  FileSearch,
  History as HistoryIcon,
  ListChecks,
  Loader2,
  Network,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentRunHistoryEntry } from "./MentorPanel";

/**
 * Buildspace IDE shell (redesign).
 *
 * Two phases, as a coding session actually feels:
 *   BEFORE code — the Planner tab: Napier assembles the real plan first
 *     (selected issue + evidence, affected files, blast context, and the
 *     exact steps the sandbox will take). Nothing runs until the user
 *     approves and writes the prompt in the Agent tab.
 *   DURING code — this IDE layout: Workspace Explorer (real analysed files)
 *     on the left, the real file content centre (fetched from GitHub via
 *     the same file-evidence endpoint VirtualCodeLab uses — never invented
 *     text), the Napier Agent panel on the right (Agent / Planner / Context
 *     / History), an Impact Analysis strip under the editor computed from
 *     the stored dependency graph, and a status bar driven by real run
 *     state. The coding agent itself still runs headless in the Fly sandbox
 *     on the user's connected credential; this shell never edits on its own.
 */

export type AnalyzedFileLike = {
  path: string;
  role: string;
  services: string[];
  imports: Array<{ target?: string | null; kind: string; names: string[] }>;
};

export type FileTreeFolder = {
  name: string;
  path: string;
  folders: FileTreeFolder[];
  files: AnalyzedFileLike[];
};

/** Groups analysed files into a folder tree by path segments (pure). */
export function buildFileTree(files: AnalyzedFileLike[]): FileTreeFolder[] {
  const root: FileTreeFolder = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let node = root;
    let prefix = "";
    for (const segment of parts.slice(0, -1)) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      let next = node.folders.find((f) => f.path === prefix);
      if (!next) {
        next = { name: segment, path: prefix, folders: [], files: [] };
        node.folders.push(next);
      }
      node = next;
    }
    node.files.push(file);
  }
  const sortDeep = (folder: FileTreeFolder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.files.sort((a, b) => a.path.localeCompare(b.path));
    folder.folders.forEach(sortDeep);
  };
  root.folders.forEach(sortDeep);
  root.folders.sort((a, b) => a.name.localeCompare(b.name));
  return root.folders;
}

/** Distinct direct importers of a path from stored dependency edges (pure). */
export function directImportersOf(
  edges: Array<{ from: string; to: string }>,
  path: string,
): string[] {
  return [...new Set(edges.filter((e) => e.to === path).map((e) => e.from))].sort();
}

export function languageOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "ts":
    case "tsx":
      return "TypeScript";
    case "js":
    case "jsx":
      return "JavaScript";
    case "py":
      return "Python";
    case "go":
      return "Go";
    case "rs":
      return "Rust";
    case "json":
      return "JSON";
    case "md":
      return "Markdown";
    case "sql":
      return "SQL";
    case "css":
      return "CSS";
    case "html":
      return "HTML";
    default:
      return "Text";
  }
}

type FileContentState =
  | { status: "loading" }
  | { status: "done"; content: string }
  | { status: "error"; message: string };

const AGENT_TABS = [
  { id: "agent", label: "Agent", icon: Bot },
  { id: "planner", label: "Planner", icon: ListChecks },
  { id: "context", label: "Context", icon: FileSearch },
  { id: "history", label: "History", icon: HistoryIcon },
] as const;

type AgentTabId = (typeof AGENT_TABS)[number]["id"];

export function BuildspaceIde({
  repositoryFullName,
  branch,
  files,
  edges,
  issues,
  blastSummary,
  blastLines,
  initialPath,
  agentRunning,
  history,
  onJumpToPath,
  onApprovePlan,
  agentPanel,
  virtualLab,
}: {
  repositoryFullName: string;
  branch: string | null;
  files: AnalyzedFileLike[];
  edges: Array<{ from: string; to: string }>;
  issues: Array<{ id: string; title: string; file?: string; evidence: string }>;
  blastSummary: string;
  blastLines: string[];
  initialPath?: string | null;
  agentRunning: boolean;
  history: AgentRunHistoryEntry[];
  onJumpToPath?: ((path: string) => void) | undefined;
  onApprovePlan: () => void;
  agentPanel: ReactNode;
  virtualLab: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [cursorLine, setCursorLine] = useState(1);
  const [agentTab, setAgentTab] = useState<AgentTabId>("agent");
  const [showBlast, setShowBlast] = useState(false);
  const [contents, setContents] = useState<Record<string, FileContentState>>({});

  // Pick a sensible first file once analysed files arrive.
  useEffect(() => {
    if (selectedPath) return;
    const preferred =
      (initialPath && files.some((f) => f.path === initialPath) ? initialPath : null) ??
      issues.find((i) => i.file && files.some((f) => f.path === i.file))?.file ??
      files[0]?.path ??
      null;
    if (preferred) {
      setSelectedPath(preferred);
      setOpenTabs((tabs) => (tabs.includes(preferred) ? tabs : [...tabs, preferred]));
    }
  }, [files, initialPath, issues, selectedPath]);

  const openFile = (path: string) => {
    setSelectedPath(path);
    setCursorLine(1);
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path]));
  };

  const closeTab = (path: string) => {
    setOpenTabs((tabs) => {
      const next = tabs.filter((t) => t !== path);
      if (selectedPath === path) {
        setSelectedPath(next[next.length - 1] ?? null);
        setCursorLine(1);
      }
      return next;
    });
  };

  // Load the real file content from GitHub (same endpoint as the lab's
  // pre-flight). Failures are shown as failures — never invented code.
  useEffect(() => {
    if (!repositoryFullName || !selectedPath) return;
    if (contents[selectedPath]?.status === "done") return;
    const [owner, repo] = repositoryFullName.split("/");
    if (!owner || !repo) return;
    const controller = new AbortController();
    setContents((prev) => ({ ...prev, [selectedPath]: { status: "loading" } }));
    void (async () => {
      try {
        const url = `/api/integrations/github/file-evidence?${new URLSearchParams({
          owner,
          repo,
          path: selectedPath,
          branch: branch ?? "main",
        })}`;
        const res = await fetch(url, { signal: controller.signal });
        const data = (await res.json().catch(() => null)) as {
          evidence?: { content?: unknown };
          error?: string;
        } | null;
        if (controller.signal.aborted) return;
        const rawContent = data?.evidence?.content;
        if (!res.ok || typeof rawContent !== "string") {
          setContents((prev) => ({
            ...prev,
            [selectedPath]: {
              status: "error",
              message:
                data?.error ?? `GitHub returned no content for this path (HTTP ${res.status}).`,
            },
          }));
          return;
        }
        setContents((prev) => ({
          ...prev,
          [selectedPath]: { status: "done", content: rawContent },
        }));
      } catch (cause) {
        if (controller.signal.aborted) return;
        setContents((prev) => ({
          ...prev,
          [selectedPath]: {
            status: "error",
            message: cause instanceof Error ? cause.message : "Could not load this file.",
          },
        }));
      }
    })();
    return () => controller.abort();
    // contents intentionally not a dependency: we only fetch once per path
    // (guarded by the done check above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryFullName, selectedPath, branch]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }, [files, query]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);
  const selectedFile = files.find((f) => f.path === selectedPath) ?? null;
  const importers = useMemo(
    () => (selectedPath ? directImportersOf(edges, selectedPath) : []),
    [edges, selectedPath],
  );
  const contentState = selectedPath ? contents[selectedPath] : undefined;
  const lines = contentState?.status === "done" ? contentState.content.split("\n") : [];
  const visibleLines = lines.slice(0, 400);

  const relatedIssues = useMemo(
    () => (selectedPath ? issues.filter((i) => i.file === selectedPath) : []),
    [issues, selectedPath],
  );

  const renderFolder = (folder: FileTreeFolder, depth: number): ReactNode => {
    const isCollapsed = Boolean(collapsed[folder.path]);
    return (
      <div key={folder.path}>
        <button
          type="button"
          onClick={() => setCollapsed((prev) => ({ ...prev, [folder.path]: !isCollapsed }))}
          className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[11px]"
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          aria-expanded={!isCollapsed}
        >
          {isCollapsed ? (
            <ChevronRight className="size-3.5 shrink-0" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0" />
          )}
          <span className="truncate font-medium">{folder.name}</span>
        </button>
        {!isCollapsed && (
          <>
            {folder.folders.map((child) => renderFolder(child, depth + 1))}
            {folder.files.map((file) => renderFileRow(file, depth + 1))}
          </>
        )}
      </div>
    );
  };

  const renderFileRow = (file: AnalyzedFileLike, depth: number): ReactNode => (
    <button
      key={file.path}
      type="button"
      onClick={() => openFile(file.path)}
      className={cn(
        "flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px]",
        file.path === selectedPath
          ? "bg-primary/10 text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
      style={{ paddingLeft: `${22 + depth * 14}px` }}
      title={file.path}
    >
      <FileCode2 className="text-primary size-3.5 shrink-0" />
      <span className="truncate font-mono">{file.path.split("/").pop()}</span>
    </button>
  );

  const rootFiles = filteredFiles.filter((f) => !f.path.includes("/"));

  return (
    <>
      <div className="border-border bg-surface flex h-[min(780px,calc(100vh-170px))] min-h-[560px] flex-col overflow-hidden rounded-xl border">
        {/* breadcrumb + run status */}
        <div className="border-border bg-background/50 flex items-center gap-2 border-b px-3 py-2">
          <p className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-[11px] whitespace-nowrap">
            <span className="text-foreground font-semibold">
              {repositoryFullName || "No repository"}
            </span>
            {selectedPath?.split("/").map((segment, i, arr) => (
              <span key={`${segment}-${i}`} className="flex items-center gap-1">
                <ChevronRight className="size-3 shrink-0" />
                <span className={i === arr.length - 1 ? "text-foreground font-medium" : ""}>
                  {segment}
                </span>
              </span>
            ))}
          </p>
          {branch && (
            <span className="border-border bg-surface-2 shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px]">
              {branch}
            </span>
          )}
          <span
            role="status"
            className="flex shrink-0 items-center gap-1.5 text-[10px] font-medium"
          >
            {agentRunning ? (
              <>
                <Loader2 className="text-primary size-3.5 animate-spin" /> Agent working…
              </>
            ) : (
              <>
                <span className="bg-primary glow-ring size-1.5 rounded-full" /> Ready
              </>
            )}
          </span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
          {/* explorer */}
          <aside className="border-border bg-background/40 hidden w-60 shrink-0 flex-col border-r md:flex">
            <div className="border-border flex items-center gap-2 border-b px-3 py-2">
              <p className="text-[11px] font-semibold">Workspace Explorer</p>
              <span className="text-muted-foreground ml-auto font-mono text-[9px]">
                {files.length} files
              </span>
            </div>
            <div className="border-border border-b px-2.5 py-2">
              <label className="border-border bg-surface-2 flex items-center gap-1.5 rounded-lg border px-2 py-1.5">
                <Search className="text-muted-foreground size-3.5 shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search files…"
                  aria-label="Search files"
                  spellCheck={false}
                  className="w-full bg-transparent text-[11px] outline-none"
                />
              </label>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
              {files.length === 0 ? (
                <p className="text-muted-foreground px-2 py-3 text-[11px] leading-relaxed">
                  No analysed files yet. Connect or re-analyse a repository in Overview and its
                  files appear here.
                </p>
              ) : filteredFiles.length === 0 ? (
                <p className="text-muted-foreground px-2 py-3 text-[11px]">
                  No file matches “{query}”.
                </p>
              ) : query.trim() ? (
                filteredFiles.map((file) => renderFileRow(file, 0))
              ) : (
                <>
                  {tree.map((folder) => renderFolder(folder, 0))}
                  {rootFiles.map((file) => renderFileRow(file, 0))}
                </>
              )}
            </div>
            <div className="border-border text-muted-foreground space-y-1 border-t px-3 py-2 text-[9px]">
              <p>Napier sandbox · Fly.io</p>
              <p className="truncate font-mono">
                {repositoryFullName || "no repository connected"}
              </p>
              {branch && <p>branch {branch}</p>}
            </div>
          </aside>

          {/* editor column */}
          <section className="flex min-w-0 flex-1 flex-col">
            <div className="border-border bg-background/30 flex items-center gap-1 overflow-x-auto border-b px-2 pt-1.5">
              {openTabs.length === 0 && (
                <p className="text-muted-foreground px-2 pb-1.5 text-[11px]">
                  Open a file from the Explorer
                </p>
              )}
              {openTabs.map((path) => (
                <div
                  key={path}
                  className={cn(
                    "group flex shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1.5 text-[11px]",
                    path === selectedPath
                      ? "border-border bg-background text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openFile(path)}
                    className="flex items-center gap-1.5"
                  >
                    <FileCode2 className="text-primary size-3.5" />
                    {path.split("/").pop()}
                  </button>
                  <button
                    type="button"
                    onClick={() => closeTab(path)}
                    aria-label={`Close ${path}`}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </div>

            <div className="bg-background min-h-0 flex-1 overflow-auto">
              {!selectedPath ? (
                <p className="text-muted-foreground p-6 text-[12px] leading-relaxed">
                  No file selected. Pick a file in the Explorer — its real content loads from
                  GitHub, and the agent panel plans against it before anything is written.
                </p>
              ) : contentState?.status === "loading" || contentState === undefined ? (
                <p
                  role="status"
                  className="text-muted-foreground flex items-center gap-2 p-6 text-[12px]"
                >
                  <Loader2 className="text-primary size-4 animate-spin" /> Loading {selectedPath}{" "}
                  from GitHub…
                </p>
              ) : contentState.status === "error" ? (
                <div className="space-y-3 p-6">
                  <p
                    role="alert"
                    className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-relaxed text-amber-300"
                  >
                    Could not load file content: {contentState.message} Showing the stored analysis
                    for this file instead — no code is invented.
                  </p>
                  <AnalysisFallback file={selectedFile} importers={importers} onOpen={openFile} />
                </div>
              ) : lines.length === 1 && lines[0] === "" ? (
                <p className="text-muted-foreground p-6 text-[12px]">
                  This file is empty in {repositoryFullName}
                  {branch ? `@${branch}` : ""}.
                </p>
              ) : (
                <div className="py-2 font-mono text-[11px] leading-relaxed">
                  {visibleLines.map((line, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setCursorLine(i + 1)}
                      className={cn(
                        "flex w-full text-left",
                        i + 1 === cursorLine ? "bg-primary/10" : "hover:bg-surface-2",
                      )}
                    >
                      <span className="text-muted-foreground w-12 shrink-0 pr-3 text-right select-none">
                        {i + 1}
                      </span>
                      <span className="pr-4 whitespace-pre">{line || " "}</span>
                    </button>
                  ))}
                  {lines.length > visibleLines.length && (
                    <p className="text-muted-foreground px-4 py-2 text-[10px]">
                      Showing first {visibleLines.length} of {lines.length} lines. Open the file in
                      the graph or on GitHub for the rest.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* impact strip */}
            <div className="border-border border-t px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold">Impact Analysis</p>
                {selectedPath ? (
                  <p className="text-muted-foreground flex-1 text-[10px]">
                    {importers.length} direct importer(s) · {selectedFile?.services.length ?? 0}{" "}
                    service(s) · role {selectedFile?.role ?? "unknown"}
                  </p>
                ) : (
                  <p className="text-muted-foreground flex-1 text-[10px]">
                    Select a file to measure impact.
                  </p>
                )}
                <button
                  type="button"
                  disabled={!selectedPath || !onJumpToPath}
                  onClick={() => selectedPath && onJumpToPath?.(selectedPath)}
                  className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-medium disabled:opacity-50"
                >
                  <Network className="size-3.5" /> View Dependency Graph
                </button>
                <button
                  type="button"
                  onClick={() => setShowBlast((v) => !v)}
                  aria-expanded={showBlast}
                  className="border-border hover:border-primary/40 rounded-lg border px-2.5 py-1 text-[10px] font-medium"
                >
                  Simulate Blast Radius
                </button>
              </div>
              {showBlast && (
                <div className="mt-2 rounded-lg border border-border bg-background/50 px-3 py-2">
                  {blastLines.length ? (
                    <ul className="space-y-1">
                      {blastLines.map((line) => (
                        <li
                          key={line}
                          className="text-muted-foreground text-[10px] leading-relaxed"
                        >
                          {line}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-[10px] leading-relaxed">
                      No blast simulation computed yet by the Rust engine for this node. It is
                      calculated from the stored import graph in the Issues panel — nothing is
                      estimated here.
                    </p>
                  )}
                  <p className="text-muted-foreground mt-1 text-[9px]">{blastSummary}</p>
                </div>
              )}
            </div>
          </section>

          {/* agent panel */}
          <aside className="border-border flex w-full shrink-0 flex-col border-t xl:w-[350px] xl:border-l xl:border-t-0">
            <div className="border-border flex items-center gap-2 border-b px-3 py-2.5">
              <span className="bg-primary/15 grid size-7 place-items-center rounded-lg border border-primary/30">
                <Bot className="text-primary size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold">Napier Agent</p>
                <p className="text-muted-foreground text-[9px]">
                  {agentRunning
                    ? "Working in the sandbox…"
                    : "Ready — runs on your connected agent"}
                </p>
              </div>
            </div>
            <div
              role="tablist"
              aria-label="Agent panel"
              className="border-border flex gap-1 border-b px-2 py-1.5"
            >
              {AGENT_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = agentTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setAgentTab(tab.id)}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[10px] font-semibold whitespace-nowrap",
                      active
                        ? "bg-primary/10 text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {agentTab === "agent" && agentPanel}
              {agentTab === "planner" && (
                <PlannerTab
                  issues={issues}
                  selectedPath={selectedPath}
                  selectedFile={selectedFile}
                  blastSummary={blastSummary}
                  onApprove={() => {
                    setAgentTab("agent");
                    onApprovePlan();
                  }}
                />
              )}
              {agentTab === "context" && (
                <ContextTab
                  file={selectedFile}
                  importers={importers}
                  relatedIssues={relatedIssues}
                  onOpen={openFile}
                  {...(onJumpToPath ? { onJumpToPath } : {})}
                />
              )}
              {agentTab === "history" && <HistoryTab history={history} />}
            </div>
          </aside>
        </div>

        {/* status bar */}
        <div className="border-primary/20 bg-primary/5 text-muted-foreground flex items-center gap-3 border-t px-3 py-1.5 text-[9px]">
          <span className="flex items-center gap-1.5 font-medium">
            <span
              className={cn(
                "size-1.5 rounded-full",
                agentRunning ? "bg-amber-400" : "bg-emerald-500",
              )}
            />
            {agentRunning ? "Agent working…" : "Agent ready"}
          </span>
          {selectedPath && (
            <span className="truncate font-mono">{selectedPath.split("/").pop()}</span>
          )}
          {branch && <span>branch {branch}</span>}
          <span className="ml-auto flex items-center gap-3">
            <span>Ln {cursorLine}, Col 1</span>
            <span>{selectedPath ? languageOf(selectedPath) : "—"}</span>
            <span>UTF-8</span>
            <span className="hidden sm:inline">{repositoryFullName || "no repo"}</span>
          </span>
        </div>
      </div>

      {virtualLab}
    </>
  );
}

function AnalysisFallback({
  file,
  importers,
  onOpen,
}: {
  file: AnalyzedFileLike | null;
  importers: string[];
  onOpen: (path: string) => void;
}) {
  if (!file) {
    return (
      <p className="text-muted-foreground text-[11px]">
        No stored analysis for this path either. Open the file in the graph instead.
      </p>
    );
  }
  return (
    <div className="space-y-2 text-[11px]">
      <p className="font-mono">{file.path}</p>
      <p className="text-muted-foreground">
        role {file.role} · services {file.services.join(", ") || "none recorded"} ·{" "}
        {importers.length} direct importer(s)
      </p>
      {importers.length > 0 && (
        <p className="text-muted-foreground leading-relaxed">
          imported by:{" "}
          {importers.map((path) => (
            <button
              key={path}
              type="button"
              onClick={() => onOpen(path)}
              className="text-primary font-mono text-[10px] hover:underline"
            >
              {path}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

function PlannerTab({
  issues,
  selectedPath,
  selectedFile,
  blastSummary,
  onApprove,
}: {
  issues: Array<{ id: string; title: string; file?: string; evidence: string }>;
  selectedPath: string | null;
  selectedFile: AnalyzedFileLike | null;
  blastSummary: string;
  onApprove: () => void;
}) {
  const target = issues[0] ?? null;
  const affected = [...new Set([selectedPath, target?.file].filter(Boolean))] as string[];
  const steps = [
    "Napier clones the repository into a disposable sandbox workspace",
    "Your coding agent edits the clone on YOUR connected credential, with this plan as context",
    "Napier captures the exact diff — nothing merges automatically",
    "Sandbox gates run (setup, typecheck/build, tests) against the diff",
    "The orchestrator verdict decides: Ready only if every gate passes",
  ];
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-[11px] leading-relaxed">
        Before any code is written, Napier prepares the plan below. Review it, then approve — the
        Agent tab is where you write the instruction and run it.
      </p>
      <div className="border-border bg-background/40 space-y-2 rounded-lg border px-3 py-2.5">
        <p className="text-[9px] font-semibold tracking-wide uppercase">Target issue</p>
        {target ? (
          <>
            <p className="text-[12px] font-medium">{target.title}</p>
            <p className="text-muted-foreground text-[10px] leading-relaxed">
              Evidence: {target.evidence || "No detector evidence stored."}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-[11px]">No issue selected for this node.</p>
        )}
      </div>
      <div className="border-border bg-background/40 space-y-1.5 rounded-lg border px-3 py-2.5">
        <p className="text-[9px] font-semibold tracking-wide uppercase">Affected files</p>
        {affected.length ? (
          affected.map((path) => (
            <p key={path} className="font-mono text-[10px] leading-relaxed break-all">
              {path}
            </p>
          ))
        ) : (
          <p className="text-muted-foreground text-[11px]">
            None stored — pick a file in the Explorer.
          </p>
        )}
        {selectedFile && (
          <p className="text-muted-foreground text-[10px]">
            selected file role: {selectedFile.role} · services:{" "}
            {selectedFile.services.join(", ") || "none recorded"}
          </p>
        )}
        <p className="text-muted-foreground border-border border-t pt-1.5 text-[10px] leading-relaxed">
          {blastSummary}
        </p>
      </div>
      <div className="space-y-1.5">
        <p className="text-[9px] font-semibold tracking-wide uppercase">What will happen</p>
        <ol className="space-y-1.5">
          {steps.map((step, i) => (
            <li key={step} className="flex gap-2 text-[11px] leading-relaxed">
              <span className="border-primary/30 text-primary grid size-4 shrink-0 place-items-center rounded-full border font-mono text-[8px]">
                {i + 1}
              </span>
              <span className="text-muted-foreground">{step}</span>
            </li>
          ))}
        </ol>
      </div>
      <button
        type="button"
        onClick={onApprove}
        className="bg-primary text-primary-foreground w-full rounded-lg px-3 py-2 text-[11px] font-semibold"
      >
        Approve plan — write code with the agent
      </button>
    </div>
  );
}

function ContextTab({
  file,
  importers,
  relatedIssues,
  onOpen,
  onJumpToPath,
}: {
  file: AnalyzedFileLike | null;
  importers: string[];
  relatedIssues: Array<{ id: string; title: string }>;
  onOpen: (path: string) => void;
  onJumpToPath?: ((path: string) => void) | undefined;
}) {
  if (!file) {
    return (
      <p className="text-muted-foreground text-[11px] leading-relaxed">
        Select an analysed file in the Explorer to see its stored context: imports, importers,
        services, and related issues.
      </p>
    );
  }
  return (
    <div className="space-y-3 text-[11px]">
      <div>
        <p className="text-[9px] font-semibold tracking-wide uppercase">File</p>
        <p className="mt-1 font-mono text-[11px] break-all">{file.path}</p>
        <p className="text-muted-foreground mt-1">
          role {file.role} · services {file.services.join(", ") || "none recorded"}
        </p>
      </div>
      <div>
        <p className="text-[9px] font-semibold tracking-wide uppercase">
          Imports ({file.imports.length})
        </p>
        {file.imports.length ? (
          <ul className="mt-1 space-y-1">
            {file.imports.map((imp, i) => (
              <li
                key={`${imp.target ?? imp.kind}-${i}`}
                className="text-muted-foreground leading-relaxed"
              >
                <span className="font-mono text-[10px]">{imp.kind}</span>{" "}
                {imp.target ? (
                  <button
                    type="button"
                    onClick={() => onJumpToPath?.(imp.target ?? "")}
                    className="text-primary text-[10px] font-mono break-all hover:underline"
                  >
                    {imp.target}
                  </button>
                ) : (
                  <span className="font-mono text-[10px]">(unresolved)</span>
                )}
                {imp.names.length > 0 && (
                  <span className="font-mono text-[9px]"> · {imp.names.join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1">No imports recorded.</p>
        )}
      </div>
      <div>
        <p className="text-[9px] font-semibold tracking-wide uppercase">
          Imported by ({importers.length})
        </p>
        {importers.length ? (
          <ul className="mt-1 space-y-1">
            {importers.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  onClick={() => onOpen(path)}
                  className="text-primary font-mono text-[10px] break-all hover:underline"
                >
                  {path}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1">No direct importers in the stored graph.</p>
        )}
      </div>
      <div>
        <p className="text-[9px] font-semibold tracking-wide uppercase">
          Related open issues ({relatedIssues.length})
        </p>
        {relatedIssues.length ? (
          <ul className="mt-1 space-y-1">
            {relatedIssues.map((issue) => (
              <li key={issue.id} className="text-muted-foreground leading-relaxed">
                {issue.title}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1">No open issue names this file.</p>
        )}
      </div>
    </div>
  );
}

function HistoryTab({ history }: { history: AgentRunHistoryEntry[] }) {
  if (!history.length) {
    return (
      <div className="space-y-2">
        <HistoryIcon className="text-muted-foreground size-5" />
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          No agent runs yet in this session. Completed runs appear here with their agent, gate
          results, and whose credential paid.
        </p>
      </div>
    );
  }
  return (
    <ul className="space-y-2">
      {history.map((entry, i) => {
        const passed = entry.gates.filter((g) => g.passed).length;
        return (
          <li
            key={`${entry.at}-${i}`}
            className="border-border bg-background/40 space-y-1 rounded-lg border px-3 py-2"
          >
            <p className="flex items-center gap-1.5 text-[11px] font-medium">
              {entry.appliedPatch ? (
                <CheckCircle2 className="text-primary size-3.5 shrink-0" />
              ) : (
                <CircleAlert className="text-muted-foreground size-3.5 shrink-0" />
              )}
              {entry.agent} · {entry.appliedPatch ? "patch produced" : "no change"}
            </p>
            <p className="text-muted-foreground text-[9px]">
              {new Date(entry.at).toLocaleTimeString()} ·{" "}
              {entry.credentialSource === "user-subscription"
                ? "your subscription"
                : entry.credentialSource === "user-api-key"
                  ? "your API key"
                  : entry.credentialSource === "operator"
                    ? "operator key"
                    : "credential unknown"}
              {entry.gates.length ? ` · gates ${passed}/${entry.gates.length} passed` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

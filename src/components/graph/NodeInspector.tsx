import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { GraphNode } from "@/lib/graph-data";
import { impactOf, indexAnalysis } from "@/lib/analysis/impact";
import { codeHealthFor } from "@/lib/code-health";
import { PILLAR_QUESTIONS } from "@/lib/pillar-questions";
import { CalmFileList, CalmStats } from "./CalmPillarBlocks";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { cn } from "@/lib/utils";
import {
  Code,
  Layers,
  GitBranch,
  History,
  Brain,
  MessageSquare,
  X,
  Search,
  ShieldAlert,
  Archive,
  Clock3,
  Copy,
  ExternalLink,
} from "lucide-react";
import { ArchitecturePanel, ImpactPanel } from "./AnalysisPanels";
import { PreWritePanel } from "./PreWritePanel";
import { SymbolDetail, type SymbolDetailTarget, type SymbolFileInfo } from "./SymbolDetail";
import { CoreAiRail } from "./CoreAiRail";
import type { CoreAiFileEvidence, CoreAiPillar } from "@/lib/core-ai";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import { useCoreAiMemory } from "@/lib/core-ai-memory";
import { buildBeforeYouActEnvelope } from "@/lib/before-you-act";
import { readJsonSafe } from "@/lib/safe-json";
import { nodePaths, scopeSnapshotToNode } from "@/lib/node-evidence";
import { buildNodeMemory } from "@/lib/node-memory";
import { authoritativeImpactLevel } from "@/lib/rust-engine";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

type TabId = "code" | "architecture" | "dependencies" | "history" | "memory";
type Props = {
  node: GraphNode | null;
  open: boolean;
  onClose: () => void;
  repositorySnapshot?: RepositorySnapshot;
  consequence?: ConsequenceLesson | null;
  mode?: "repo" | "system";
};
type Evidence = CoreAiFileEvidence;

function text(record: Record<string, unknown>, key: string) {
  const item = record[key];
  return typeof item === "string" || typeof item === "number" ? String(item) : "";
}
function unavailable(message: string) {
  return (
    <p className="text-muted-foreground py-2 text-[13px] leading-relaxed">
      {message}
    </p>
  );
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3.5 py-1">
      <span className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">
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
  consequence,
  mode = "repo",
}: Props) {
  const [tab, setTab] = useState<TabId>("code");
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [loadingEvidence, setLoadingEvidence] = useState(false);
  const [chainTarget, setChainTarget] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [symbolTarget, setSymbolTarget] = useState<SymbolDetailTarget | null>(null);
  const [legacySha, setLegacySha] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPreferenceLoaded, setAiPreferenceLoaded] = useState(false);
  const [impactEngine, setImpactEngine] = useState<{
    count: number;
    engine: "rust" | "typescript";
    /** False means the Rust verdict was withheld — no TypeScript substitution. */
    ok: boolean;
    level: string;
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

  // Function + Class inventory for this domain, from the real parser output
  // of every analyzed file in scope (never invented): name + owning file,
  // click jumps to that file's Code Analysis view.
  const domainSymbols = useMemo(() => {
    const files = scopedSnapshot?.analysis?.files ?? [];
    const collect = (pick: (f: (typeof files)[number]) => string[] | undefined) => {
      const seen = new Set<string>();
      const out: Array<{ name: string; path: string }> = [];
      for (const file of files) {
        for (const name of pick(file) ?? []) {
          const clean = String(name ?? "").trim();
          if (!clean) continue;
          const key = `${clean}|${file.path}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ name: clean, path: file.path });
        }
      }
      out.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
      return out;
    };
    return {
      functions: collect((f) => f.functions),
      classes: collect((f) => f.classes),
    };
  }, [scopedSnapshot]);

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
      try {
        // Authoritative path: the verdict comes from Rust/WASM or it does not
        // come at all. No TypeScript level is substituted for a missing guard.
        const result = await authoritativeImpactLevel({
          edges,
          roles,
          seeds,
          totalFiles: paths.length,
          maxDepth: 12,
        });
        if (!active) return;
        setImpactEngine({
          count: result.impacts.length,
          engine: "rust",
          ok: true,
          level: levelNames[result.level] ?? "Low",
          limitations: [],
        });
      } catch (error) {
        if (!active) return;
        const reason = error instanceof Error ? error.message : String(error);
        setImpactEngine({
          count: 0,
          engine: "rust",
          ok: false,
          level: "Withheld",
          limitations: [
            `Rust engine unavailable (${reason}). No TypeScript verdict substituted — impact level withheld.`,
          ],
        });
      }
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
        const payload = (await readJsonSafe(response)) as { evidence?: Evidence; error?: string } | null;
        if (!response.ok || !payload?.evidence)
          throw new Error(payload?.error ?? "Could not load GitHub file evidence.");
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

  const systemView = mode === "system" || node.id.startsWith("system:");
  const scopeLabel = systemView ? "system" : historyScopeLabel;
  const scopedFiles = (scopedSnapshot?.analysis?.files ?? repositorySnapshot?.analysis?.files ?? []).map((f) => f.path).filter(Boolean);
  const authErrorFiles = scopedFiles.filter((p) => /(^|\/|\.|_)(auth|login|oauth|token|session|permission|secret|credential)(\.|\/|_|-|$)/i.test(p) || /error|fail|exception/i.test(p));
  const authFiles = scopedFiles.filter((p) => /(^|\/|\.|_)(auth|login|oauth|token|session|permission|secret|credential)(\.|\/|_|-|$)/i.test(p));
  const errorFiles = scopedFiles.filter((p) => /(^|\/|\.|_)(error|fail|exception|boundary)(\.|\/|_|-|$)/i.test(p));
  const systemServices = (scopedSnapshot?.analysis?.services ?? repositorySnapshot?.analysis?.services ?? []).filter((s) => {
    const name = String((s as { name?: unknown }).name ?? "").toLowerCase();
    return /auth|login|oauth|token|session|supabase|firebase|clerk|identity|secret|api|gateway/.test(name);
  });
  const scopedCommits = (scopedSnapshot?.history?.commits ?? repositorySnapshot?.history?.commits ?? []);
  const scopedCommitList = Array.isArray(scopedCommits) ? scopedCommits : [];
  const systemErrorCommits = scopedCommitList.filter((c) => /auth|login|oauth|token|session|error|fail|fix|bug|crash|401|403|500/i.test(String((c as { message?: unknown }).message ?? ""))).slice(0, 6);
  const systemSignalLines = [
    authFiles.length ? `Auth/session files in scope: ${authFiles.length}` : null,
    errorFiles.length ? `Error/failure files in scope: ${errorFiles.length}` : null,
    systemServices.length ? `Auth/system services detected: ${systemServices.map((s) => String((s as { name?: unknown }).name ?? "service")).slice(0, 4).join(", ")}` : null,
    systemErrorCommits.length ? `Recent auth/error/fix commits: ${systemErrorCommits.length}` : null,
    !authFiles.length && !errorFiles.length && !systemServices.length && !systemErrorCommits.length ? "No explicit auth/error-named files or commits detected in this scope." : null,
  ].filter(Boolean) as string[];

  const renderSystemSignals = (title = "System signals") => (
    <Card title={title}>
      <div className="space-y-1.5 text-xs">
        {systemSignalLines.map((line) => (
          <p key={line} className={/No explicit auth\/error-named/.test(line) ? "text-muted-foreground" : "text-foreground"}>
            <span className="text-primary mr-2">•</span>{line}
          </p>
        ))}
        {authErrorFiles.length > 0 && (
          <div className="pt-2">
            <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wide">Relevant files</p>
            <div className="mt-1 space-y-1 font-mono text-[11px]">
              {authErrorFiles.slice(0, 8).map((p) => (
                <button key={p} type="button" onClick={() => { setSelectedPath(p); setTab("code"); }} className="block w-full truncate text-left text-muted-foreground hover:text-primary">
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}
        {systemErrorCommits.length > 0 && (
          <div className="pt-2">
            <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wide">Auth/error signals in history</p>
            <div className="mt-1 space-y-1 text-[11px] text-muted-foreground">
              {systemErrorCommits.slice(0, 4).map((c, i) => (
                <p key={String((c as { sha?: unknown }).sha ?? i)} className="line-clamp-2">
                  <span className="text-primary font-mono">{String((c as { sha?: unknown }).sha ?? "").slice(0, 7) || "commit"}</span>{" "}
                  {String((c as { message?: unknown }).message ?? "No message")}
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    </Card>
  );

  const renderCode = () => {
    if (symbolTarget) {
      const allFiles = repositorySnapshot?.analysis?.files ?? [];
      const targetFile = allFiles.find((f) => f.path === symbolTarget.path) ?? null;
      const fileInfo: SymbolFileInfo | null = targetFile
        ? {
            path: targetFile.path,
            exports: targetFile.exports ?? [],
            functions: targetFile.functions ?? [],
            classes: targetFile.classes ?? [],
            importsCount: (targetFile.imports ?? []).length,
            dependentsCount: 0,
            dependents: [],
            dependencies: [],
            role: targetFile.role,
          }
        : null;
      if (fileInfo && scopedSnapshot) {
        const idx = indexAnalysis(scopedSnapshot.analysis);
        const deps = idx.dependents.get(symbolTarget.path) ?? [];
        fileInfo.dependentsCount = deps.length;
        fileInfo.dependents = deps.map((d) => d.path);
        fileInfo.dependencies = (idx.dependencies.get(symbolTarget.path) ?? []).map((d) => d.path);
        fileInfo.importsCount = fileInfo.dependencies.length;
      }
      return (
        <SymbolDetail
          target={symbolTarget}
          file={fileInfo}
          repositoryFullName={repoName || undefined}
          branch={repositorySnapshot?.repository?.default_branch}
          onBack={() => setSymbolTarget(null)}
          onOpenFile={(path) => {
            setSelectedPath(path);
            setSymbolTarget(null);
          }}
        />
      );
    }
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
    const health = codeHealthFor(
      repositorySnapshot.analysis,
      (scopedSnapshot?.analysis?.files ?? []).map((f) => f.path),
    );
    const healthRow = (label: string, value: string) => (
      <div className="border-border/60 flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
        <span className="text-[13px] text-muted-foreground">{label}</span>
        <span className="text-sm font-medium tabular-nums">{value}</span>
      </div>
    );
    return (
      <div className="space-y-4">
        {systemView && renderSystemSignals("System signals (code)")}
        <section aria-label="Is it healthy?">
          <h3 className="text-xl font-semibold tracking-tight">{node.label}</h3>
          <p className="text-muted-foreground mt-0.5 break-all font-mono text-[11px]">
            {node.detail?.path ?? node.label}
          </p>
          <div className="border-border/60 bg-card/40 mt-4 rounded-2xl border px-5 py-1.5">
            {healthRow("Files", String(health.files))}
            {healthRow("Lines shown", String(health.linesShown))}
            {healthRow("Decision points", String(health.decisionPoints))}
            {healthRow(
              "Code files a test reaches",
              health.codeFiles ? `${health.testReached} of ${health.codeFiles}` : "No code here",
            )}
          </div>
          <p className="text-muted-foreground mt-4 text-[13px] font-medium">No test reaches these</p>
          {health.unreached.length ? (
            <div className="border-border/60 bg-card/40 mt-2 divide-y divide-border/50 overflow-hidden rounded-2xl border">
              {health.unreached.slice(0, 12).map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() =>
                    setSymbolTarget({ kind: "file", name: path.split("/").pop() ?? path, path })
                  }
                  className="hover:bg-surface-2/60 text-primary block w-full truncate px-5 py-2.5 text-left font-mono text-[12px] transition-colors"
                  title={path}
                >
                  {path}
                </button>
              ))}
              {health.unreached.length > 12 && (
                <p className="text-muted-foreground px-5 py-2.5 text-[11px]">
                  +{health.unreached.length - 12} more unreached files
                </p>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground mt-2 text-[13px]">
              Every code file here is reached by a test.
            </p>
          )}
        </section>
        <Card title="Preview">
          <p className="text-xs text-muted-foreground">
            {filePath || "Select a file node to preview its GitHub content."}
          </p>
          {loadingEvidence ? (
            unavailable("Loading the selected file from GitHub…")
          ) : content ? (
            <pre className="border-border/60 bg-surface/50 text-muted-foreground max-h-72 overflow-auto rounded-xl border p-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap">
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
                  onClick={() => setSymbolTarget({ kind: "file", name: path.split("/").pop() ?? path, path })}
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
          <Card title={`Function (${domainSymbols.functions.length})`}>
            {domainSymbols.functions.length ? (
              <div className="space-y-1 text-xs font-mono">
                {domainSymbols.functions.slice(0, 24).map((fn) => (
                  <button
                    key={`${fn.name}|${fn.path}`}
                    type="button"
                    onClick={() => setSymbolTarget({ kind: "function", name: fn.name, path: fn.path })}
                    className={cn(
                      "block w-full max-w-full truncate rounded px-2 py-1 text-left transition-colors hover:bg-secondary",
                      fn.path === filePath && "bg-primary/10 text-primary",
                    )}
                    title={`${fn.name} — ${fn.path}`}
                  >
                    {fn.name}
                    <span className="text-muted-foreground"> · {fn.path}</span>
                  </button>
                ))}
                {domainSymbols.functions.length > 24 && (
                  <p className="text-muted-foreground px-2 pt-1 text-[11px]">
                    +{domainSymbols.functions.length - 24} more functions in this {historyScopeLabel}
                  </p>
                )}
              </div>
            ) : (
              unavailable("No functions were extracted from the analyzed files in this domain.")
            )}
          </Card>
          <Card title={`Class (${domainSymbols.classes.length})`}>
            {domainSymbols.classes.length ? (
              <div className="space-y-1 text-xs font-mono">
                {domainSymbols.classes.slice(0, 24).map((cls) => (
                  <button
                    key={`${cls.name}|${cls.path}`}
                    type="button"
                    onClick={() => setSymbolTarget({ kind: "class", name: cls.name, path: cls.path })}
                    className={cn(
                      "block w-full max-w-full truncate rounded px-2 py-1 text-left transition-colors hover:bg-secondary",
                      cls.path === filePath && "bg-primary/10 text-primary",
                    )}
                    title={`${cls.name} — ${cls.path}`}
                  >
                    {cls.name}
                    <span className="text-muted-foreground"> · {cls.path}</span>
                  </button>
                ))}
                {domainSymbols.classes.length > 24 && (
                  <p className="text-muted-foreground px-2 pt-1 text-[11px]">
                    +{domainSymbols.classes.length - 24} more classes in this {historyScopeLabel}
                  </p>
                )}
              </div>
            ) : (
              unavailable("No classes were extracted from the analyzed files in this domain.")
            )}
          </Card>
        </div>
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
    if (analyzed) {
      const archIndex = indexAnalysis(scopedSnapshot?.analysis ?? repositorySnapshot.analysis);
      const archPaths = (scopedSnapshot?.analysis?.files ?? []).map((f) => f.path);
      const archPathSet = new Set(archPaths);
      const usesSet = new Set<string>();
      const usedBySet = new Set<string>();
      for (const p of archPaths) {
        for (const edge of archIndex.dependencies.get(p) ?? []) usesSet.add(edge.path);
        for (const edge of archIndex.dependents.get(p) ?? []) usedBySet.add(edge.path);
      }
      const internalUses = [...usesSet].filter((x) => archPathSet.has(x)).sort();
      const externalUses = [...usesSet].filter((x) => !archPathSet.has(x)).sort();
      const usedBy = [...usedBySet].sort();
      return (
        <div className="space-y-4">
          {systemView && renderSystemSignals("System signals (architecture)")}
          <section aria-label="What does it connect to?">
            <CalmStats
              stats={[
                { label: "Files here", value: String(archPaths.length) },
                { label: "Uses (imports inside this domain)", value: String(internalUses.length) },
                { label: "Uses outside this domain", value: String(externalUses.length) },
                { label: "Used by (dependents)", value: String(usedBy.length) },
              ]}
            />
            <CalmFileList
              title="Uses"
              emptyText="Imports nothing from elsewhere in the repo."
              rows={[...internalUses, ...externalUses].map((path) => ({ path }))}
              onOpen={(path) => setSymbolTarget({ kind: "file", name: path.split("/").pop() ?? path, path })}
            />
            <CalmFileList
              title="Used by"
              emptyText="Nothing in the analyzed snapshot imports this domain."
              rows={usedBy.map((path) => ({ path }))}
              onOpen={(path) => setSymbolTarget({ kind: "file", name: path.split("/").pop() ?? path, path })}
            />
          </section>
        </div>
      );
    }    const architectureSnapshot = scopedSnapshot ?? repositorySnapshot;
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
    if (analyzed && node.analysisRef) {
      const impIndex = indexAnalysis(scopedSnapshot?.analysis ?? repositorySnapshot.analysis);
      const seedPaths = nodePaths(node);
      const report = impactOf(impIndex, seedPaths);
      const affected = report.impacted
        .map((f) => ({ path: f.path, meta: `depth ${f.depth} · via ${f.via}` }))
        .sort((a, b) => a.path.localeCompare(b.path));
      const testFiles = report.tests.map((f) => ({ path: f.path }));
      return (
        <div className="space-y-4">
          {systemView && renderSystemSignals("System signals (impact)")}
          <section aria-label="What breaks if I change it?">
            <CalmStats
              stats={[
                { label: "Level", value: report.level },
                { label: "Files that could be affected", value: String(affected.length) },
                { label: "Tests that would run", value: String(testFiles.length) },
              ]}
            />
            <CalmFileList
              title="Could be affected"
              emptyText="Nothing depends on this domain in the analyzed snapshot."
              rows={affected}
              max={16}
              onOpen={(path) => setSymbolTarget({ kind: "dependent", name: path.split("/").pop() ?? path, path })}
            />
            <CalmFileList
              title="Tests to run"
              emptyText="No test reaches this domain in the analyzed snapshot."
              rows={testFiles}
              onOpen={(path) => setSymbolTarget({ kind: "file", name: path.split("/").pop() ?? path, path })}
            />
          </section>
        </div>
      );
    }    const hops = dependencyHops(scopedSnapshot ?? repositorySnapshot, filePath);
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
    // One consistent real data set for every number on this tab: GitHub
    // commit history from the stored snapshot (both the analyzed
    // `history.commits` and the top-level `commits` list), deduped by sha,
    // filtered to this node's paths. The selected file's live evidence
    // (legacy snapshots) is shown for that file only — never mixed into
    // area-wide counts.
    type HCommit = {
      sha: string;
      message: string;
      author: string;
      date: string;
      files: string[];
      url?: string | undefined;
    };
    const asText = (value: unknown): string =>
      typeof value === "string" || typeof value === "number" ? String(value) : "";
    const merged = new Map<string, HCommit>();
    const addCommit = (commit: HCommit) => {
      if (commit.sha) merged.set(commit.sha, commit);
    };
    for (const source of [repositorySnapshot?.history?.commits ?? [], scopedSnapshot?.history?.commits ?? []]) {
      for (const c of source) {
        addCommit({ sha: c.sha, message: c.message, author: c.author, date: c.date, files: c.files ?? [], url: c.url });
      }
    }
    for (const raw of repositorySnapshot?.commits ?? []) {
      const r = raw as Record<string, unknown>;
      const authorRaw = r["author"];
      const author =
        typeof authorRaw === "string"
          ? authorRaw
          : asText((authorRaw as Record<string, unknown> | undefined)?.["login"]) ||
            asText(((r["commit"] as Record<string, unknown> | undefined)?.["author"] as Record<string, unknown> | undefined)?.["name"]);
      addCommit({
        sha: asText(r["sha"]) || asText(r["id"]),
        message: asText(r["message"]) || asText(r["commit"]),
        author,
        date:
          asText(r["date"]) ||
          asText(r["created_at"]) ||
          asText(((r["commit"] as Record<string, unknown> | undefined)?.["author"] as Record<string, unknown> | undefined)?.["date"]),
        files: (Array.isArray(r["files"]) ? (r["files"] as unknown[]) : [])
          .map((f) => (typeof f === "string" ? f : asText((f as Record<string, unknown>)?.["path"])))
          .filter(Boolean),
        url: asText(r["url"]) || asText(r["html_url"]) || undefined,
      });
    }
    const inArea = (files: string[]) =>
      historyScopePaths.length === 0 || files.some((f) => historyScopePaths.includes(f));
    const areaCommits = [...merged.values()].filter((c) => inArea(c.files));

    type FileStat = {
      path: string;
      changes: number;
      fixes: number;
      reverts: number;
      firstAt: string;
      lastAt: string;
      lastMessage: string;
      lastAuthor: string;
    };
    const stats = new Map<string, FileStat>();
    for (const commit of areaCommits) {
      const isFix = /fix|bug|patch/i.test(commit.message);
      const isRevert = /revert/i.test(commit.message);
      for (const file of commit.files) {
        if (historyScopePaths.length > 0 && !historyScopePaths.includes(file)) continue;
        const entry =
          stats.get(file) ??
          ({ path: file, changes: 0, fixes: 0, reverts: 0, firstAt: commit.date, lastAt: commit.date, lastMessage: commit.message, lastAuthor: commit.author } as FileStat);
        entry.changes += 1;
        if (isFix) entry.fixes += 1;
        if (isRevert) entry.reverts += 1;
        if (commit.date && (!entry.firstAt || commit.date < entry.firstAt)) entry.firstAt = commit.date;
        if (commit.date && commit.date > entry.lastAt) {
          entry.lastAt = commit.date;
          entry.lastMessage = commit.message;
          entry.lastAuthor = commit.author;
        }
        stats.set(file, entry);
      }
    }
    const rows = [...stats.values()].sort(
      (a, b) => b.changes - a.changes || b.fixes + b.reverts - (a.fixes + a.reverts) || a.path.localeCompare(b.path),
    );
    const fixSignals = areaCommits.filter((c) => /fix|bug|patch/i.test(c.message)).length;
    const revertSignals = areaCommits.filter((c) => /revert/i.test(c.message)).length;

    const legacy = evidence?.legacyVersions ?? [];
    const selectedLegacy = legacy.find((version) => version.sha === legacySha) ?? legacy[0];
    const content = selectedLegacy?.content ?? evidence?.content ?? "";
    const lineCount = content ? content.split("\n").length : 0;
    const selectedStat = filePath ? stats.get(filePath) : undefined;
    const originYear = (
      legacy.length ? legacy[legacy.length - 1]!.date : (selectedStat?.firstAt ?? "")
    ).slice(0, 4);
    const openPath = repositorySnapshot?.repository?.html_url
      ? `${repositorySnapshot.repository.html_url}/blob/${selectedLegacy?.sha ?? repositorySnapshot.repository.default_branch ?? "main"}/${filePath}`
      : undefined;
    const fileCommits = filePath
      ? areaCommits.filter((c) => c.files.includes(filePath)).slice(0, 8)
      : [];
    // Fallbacks when the stored snapshot has no per-file attribution:
    // the node's real analyzed files, and the selected file's live
    // GitHub commits from its evidence read.
    const hasStoredFileHistory = rows.length > 0;
    const areaFiles = [
      ...new Set([
        ...((scopedSnapshot?.analysis?.files ?? repositorySnapshot?.analysis?.files ?? []).map((f) => f.path)),
        ...historyScopePaths,
      ]),
    ].filter(Boolean);
    const evidenceCommits: HCommit[] = (evidence?.commits ?? []).slice(0, 8).map((raw) => {
      const r = raw as Record<string, unknown>;
      const commitRecord = (r["commit"] as Record<string, unknown> | undefined) ?? {};
      const authorRecord = (commitRecord["author"] as Record<string, unknown> | undefined) ?? {};
      return {
        sha: asText(r["sha"]) || asText(commitRecord["sha"]) || asText(r["id"]),
        message: asText(commitRecord["message"]) || asText(r["message"]),
        author: asText(authorRecord["name"]) || asText(authorRecord["login"]) || asText(r["author"]),
        date: asText(authorRecord["date"]) || asText(r["date"]),
        files: filePath ? [filePath] : [],
        url: asText(r["html_url"]) || asText(r["url"]) || undefined,
      };
    });
    const shownFileCommits = fileCommits.length ? fileCommits : evidenceCommits;

    return (
      <div className="space-y-5 pb-6">
        {systemView && renderSystemSignals("System signals (history)")}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {hasStoredFileHistory ? (
            <>
              <strong className="text-foreground">{rows.length}</strong> of {historyScopePaths.length || "—"} files in
              this {scopeLabel} have recorded history · {areaCommits.length} commits · {fixSignals} fix signals ·{" "}
              {revertSignals} reverts — all from GitHub history for this exact area.
            </>
          ) : (
            <>
              This snapshot has no per-file commit attribution — open any file below to load its real
              legacy snapshots and commits live from GitHub.
            </>
          )}
        </p>

        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">FILES WITH HISTORY — MOST-CHANGED FIRST</p>
          {rows.length ? (
            <div className="mt-2 divide-y divide-border/60">
              {rows.slice(0, 30).map((row) => {
                const critical = row.fixes + row.reverts >= 2 || row.changes >= 5;
                const selected = row.path === filePath;
                return (
                  <button
                    key={row.path}
                    type="button"
                    onClick={() => {
                      if (row.path !== filePath) setSelectedPath(row.path);
                      setLegacySha(null);
                    }}
                    className={cn(
                      "block w-full py-2.5 text-left first:pt-0 last:pb-0",
                      selected ? "text-primary" : "hover:text-primary",
                    )}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <a
                        href={`https://github.com/${repoName}/blob/HEAD/${row.path.split("/").map(encodeURIComponent).join("/")}`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="break-all font-mono text-xs font-medium hover:underline"
                        title="Open this exact file on GitHub"
                      >
                        {row.path}
                      </a>
                      {critical && <span className="shrink-0 text-[10px] font-medium text-rose-400">high change</span>}
                      {row.path === filePath && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">selected</span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[11px] leading-relaxed text-muted-foreground">
                      {row.lastMessage}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {row.changes} change{row.changes === 1 ? "" : "s"} · origin {row.firstAt ? row.firstAt.slice(0, 4) : "—"} ·
                      last {row.lastAt ? row.lastAt.slice(0, 10) : "—"}
                      {row.fixes > 0 ? ` · ${row.fixes} fix` : ""}
                      {row.reverts > 0 ? ` · ${row.reverts} revert` : ""}
                    </p>
                  </button>
                );
              })}
            </div>
          ) : areaFiles.length ? (
            <div className="mt-2 divide-y divide-border/60">
              {areaFiles.slice(0, 30).map((path) => (
                <div key={path} className="flex items-start gap-2 py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPath(path);
                      setLegacySha(null);
                    }}
                    className={cn(
                      "min-w-0 flex-1 text-left",
                      path === filePath ? "text-primary" : "hover:text-primary",
                    )}
                  >
                    <span className="break-all font-mono text-xs font-medium">{path}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      Open to load live legacy snapshots from GitHub
                    </span>
                  </button>
                  <a
                    href={`https://github.com/${repoName}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 p-1 text-muted-foreground hover:text-primary"
                    title="Open this exact file on GitHub"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              No stored commit history touches this area yet, and no analyzed files are loaded for
              it. Map the repository with the compiler engine to populate real files.
            </p>
          )}
          {rows.length > 30 && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              …and {rows.length - 30} more files with history.
            </p>
          )}
        </section>

        {filePath && (
          <section className="border-t border-border pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-mono font-semibold text-primary">SELECTED FILE — LEGACY SNAPSHOT</p>
                <p className="mt-1 break-all font-mono text-sm font-medium">{filePath}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {selectedLegacy?.message || "Historical context from the retrieved source and its commits."}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Origin <strong className="text-foreground">{originYear || "—"}</strong> · snapshots{" "}
                  <strong className="text-foreground">{legacy.length || selectedStat?.changes || 0}</strong> · lines{" "}
                  <strong className="text-foreground">{lineCount || "—"}</strong>
                  {selectedStat ? ` · ${selectedStat.changes} recorded change(s) in stored history` : ""}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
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
                {content && (
                  <button
                    onClick={() => navigator.clipboard?.writeText(content)}
                    className="rounded-lg border border-border p-2 text-muted-foreground transition hover:border-primary hover:text-primary"
                    title="Copy code"
                  >
                    <Copy className="size-4" />
                  </button>
                )}
              </div>
            </div>

            {loadingEvidence ? (
              <p className="mt-3 text-xs text-muted-foreground">Loading legacy snapshots from GitHub…</p>
            ) : content ? (
              <pre className="bg-surface-2 mt-3 max-h-80 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {content.split("\n").slice(0, 80).join("\n")}
                {lineCount > 80 ? `\n… (+${lineCount - 80} more lines)` : ""}
              </pre>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                No snapshot content was returned for this file. Its recorded commits below are still
                shown when stored history exists.
              </p>
            )}

            {legacy.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {legacy.slice(0, 8).map((version) => (
                  <button
                    key={version.sha}
                    type="button"
                    onClick={() => setLegacySha(version.sha)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-left font-mono text-[10px]",
                      selectedLegacy?.sha === version.sha
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border text-muted-foreground hover:border-primary/50",
                    )}
                    title={version.message}
                  >
                    {version.sha.slice(0, 8)} · {version.date ? version.date.slice(0, 10) : "—"}
                  </button>
                ))}
              </div>
            )}

            {shownFileCommits.length > 0 && (
              <div className="mt-4">
                <p className="text-[11px] font-mono font-semibold text-primary">RECORDED COMMITS TOUCHING THIS FILE</p>
                <div className="mt-2 space-y-1.5">
                  {shownFileCommits.map((commit) => {
                    const body = (
                      <>
                        <span className="font-mono text-[11px] text-primary">
                          {commit.sha.slice(0, 7)} · {commit.date ? commit.date.slice(0, 10) : "—"}
                        </span>{" "}
                        <span className="text-xs">{commit.message}</span>
                        {commit.author ? (
                          <span className="text-[11px] text-muted-foreground"> · {commit.author}</span>
                        ) : null}
                      </>
                    );
                    return (
                      <p key={commit.sha} className="text-xs leading-relaxed">
                        {commit.url ? (
                          <a href={commit.url} target="_blank" rel="noreferrer" className="hover:text-primary">
                            {body}
                          </a>
                        ) : (
                          body
                        )}
                      </p>
                    );
                  })}
                </div>
              </div>
            )}

            {(evidence?.coChange?.length ?? 0) > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                Changed together with:{" "}
                {evidence!.coChange.slice(0, 5).map((c) => `${c.path} ×${c.count}`).join(" · ")}
              </p>
            )}
            {(evidence?.blindSpots?.length ?? 0) > 0 && (
              <p className="mt-2 text-xs leading-relaxed text-amber-400">
                Parser blind spots for this file: {evidence!.blindSpots.slice(0, 3).join(" · ")}
              </p>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Grounded in the retrieved source and commit messages above. Runtime behavior is not
              asserted without logs or traces.
            </p>
          </section>
        )}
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
    const lessonRows = (why?.origin ?? [])
      .filter((o) => o?.title)
      .map((o) => ({
        path: o.title,
        meta: o.detail ? String(o.detail).slice(0, 110) : undefined,
      }));
    return (
      <div className="space-y-4">
        {systemView && renderSystemSignals("System signals (memory)")}
        <section aria-label="What must I remember?">
          <CalmStats
            stats={[
              { label: "Evidence depth", value: `${institutional.depth} · ${institutional.score}/100` },
              { label: "Commits in history", value: String(institutional.counts.commits) },
              { label: "Pull requests", value: String(institutional.counts.pullRequests) },
              { label: "Fixes recorded", value: String(institutional.counts.fixes) },
            ]}
          />
          {lessonRows.length ? (
            <CalmFileList
              title="Lessons for this domain"
              emptyText="No lessons recorded yet."
              rows={lessonRows}
              onOpen={() => undefined}
            />
          ) : (
            <p className="text-muted-foreground mt-6 text-[13px] leading-relaxed">
              No lessons recorded for this domain yet — they appear here once CI outcomes resolve.
            </p>
          )}
        </section>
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
            className="border-border/70 bg-surface hover:bg-surface-2 text-foreground inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors"
          >
            <MessageSquare className="size-3.5" /> Ask Napier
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
              No evidence-backed answers have been saved for this repository yet. Ask Napier to start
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

  // One plain sentence per pillar — a first-time coder gets it in a second.
  const pillarIntro: Record<string, string> = {
    code: "See this domain's real code: files, functions and classes, with exact GitHub proof.",
    architecture: "See how this domain fits the whole system — its layers and connections.",
    dependencies: "See what breaks if this changes, and what it depends on.",
    history: "See how this domain changed over time, and what interrupted it.",
    memory: "See what Napier has learned from past changes in this area.",
  };

  return (
    <Dialog open={open} onOpenChange={(value: boolean) => !value && onClose()}>
      <DialogContent className="border-border/70 bg-background animate-page-in h-[100dvh] w-full max-w-none gap-0 overflow-hidden rounded-none border-0 p-0 shadow-none focus:outline-none sm:h-[100dvh] sm:w-[100dvw] sm:max-w-none [&>button:last-child]:hidden [&>button:last-child]:focus:ring-0 data-[state=open]:slide-in-from-bottom-4 data-[state=open]:fade-in-0 data-[state=closed]:slide-out-to-bottom-2 data-[state=closed]:fade-out-0">
        <DialogTitle className="sr-only">
          {node.label} · {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Repository-backed code analysis, architecture, impact, history, memory, and Napier AI.
        </DialogDescription>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <aside className="border-border/60 w-full shrink-0 border-b bg-transparent p-4 sm:w-60 sm:border-b-0 sm:border-r sm:p-5">
            <div className="border-border/60 border-b pb-5">
              <span className="text-muted-foreground text-[10px] font-semibold tracking-[0.14em] uppercase">
                {systemView ? "System view · Core 5 pillars" : "Core 5 pillars"}
              </span>
              <h3 className="mt-2 truncate text-[15px] font-semibold tracking-tight">{node.label}</h3>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {live ? (systemView ? "System view · GitHub-grounded" : "GitHub-grounded") : "No connected evidence"}
                {impactEngine && (
                  <span className="mt-0.5 block text-[9px]">
                    <span className={impactEngine.ok ? "text-positive" : "text-amber-400"}>
                      {impactEngine.ok
                        ? "Rust engine · authoritative"
                        : "Rust engine unavailable · verdict withheld"}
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
            <nav className="flex gap-0.5 overflow-x-auto pt-4 sm:block sm:space-y-0.5">
              {tabs.map(({ id, label, icon: Icon }) => (
                <motion.button
                  key={id}
                  whileTap={{ scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 500, damping: 30 }}
                  onClick={() => setTab(id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors sm:w-full",
                    tab === id
                      ? "bg-surface-2 font-medium text-foreground"
                      : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4 opacity-70" />
                  {label}
                </motion.button>
              ))}
            </nav>
          </aside>
          <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto bg-background p-5 sm:p-7 lg:p-9">
            <div className="mx-auto mb-10 flex w-full max-w-3xl flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                {PILLAR_QUESTIONS[tab] && (
                  <p
                    className="text-[13px] font-semibold"
                    style={{ color: PILLAR_QUESTIONS[tab].tone }}
                  >
                    {PILLAR_QUESTIONS[tab].question}
                  </p>
                )}
                <h2 className="mt-1 text-xl font-semibold tracking-tight">
                  {node.label}
                  <span className="text-muted-foreground ml-2 text-sm font-normal">
                    {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")}
                  </span>
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {repoName || "Repository unavailable"} ·{" "}
                  <span className="break-words">
                    {node.detail?.path ?? "select a file for file-level evidence"}
                  </span>                </p>
                <p className="text-muted-foreground mt-2.5 max-w-xl text-[13px] leading-relaxed">
                  {pillarIntro[tab] ?? ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 500, damping: 28 }}
                  onClick={() => setAiOpen((value) => !value)}
                  aria-pressed={aiOpen}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors",
                    aiOpen
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-surface text-foreground hover:border-primary/40 hover:text-primary",
                  )}
                >
                  <MessageSquare className="size-3.5" /> Ask Napier
                </motion.button>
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
            {live && repoName && historyScopePaths.length > 0 && (
              <div className="mb-5">
                <PreWritePanel repository={repoName} targets={historyScopePaths} />
              </div>
            )}
            <motion.div
              key={`${tab}-${symbolTarget?.path ?? ""}-${symbolTarget?.name ?? ""}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 0.9, 0.28, 1] }}
              className="mx-auto w-full max-w-3xl min-w-0"
            >
              {content}
            </motion.div>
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

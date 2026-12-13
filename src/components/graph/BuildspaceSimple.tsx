import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronRight, CircleAlert, Loader2, Network, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { SafeBoundary } from "@/components/SafeBoundary";
import { FreeModelLibrary } from "@/components/FreeModelLibrary";
import type { AgentRunHistoryEntry } from "./MentorPanel";

/**
 * Buildspace, simplicity-first.
 *
 * The default screen is deliberately calm: one headline, the agent pills,
 * one prompt, one run button (all inside the simple-mode agent runner).
 * Everything else — the pre-code plan, the file explorer with real GitHub
 * content, impact numbers, recent runs, the Virtual Code Lab — sits behind
 * quiet disclosures that stay closed until the user opens them. Provider
 * connection details likewise only appear when the user clicks "Connect"
 * for the agent they chose. Simplicity is the product: power is one click
 * away, never in your face.
 */

export type AnalyzedFileLike = {
  path: string;
  role: string;
  services: string[];
  imports: Array<{ target?: string | null; kind: string; names: string[] }>;
};

/** Distinct direct importers of a path from stored dependency edges (pure). */
export function directImportersOf(
  edges: Array<{ from: string; to: string }>,
  path: string,
): string[] {
  return [...new Set(edges.filter((e) => e.to === path).map((e) => e.from))].sort();
}

/** Groups files by their directory for the optional files drawer (pure). */
export function groupFilesByDirectory(
  files: AnalyzedFileLike[],
): Array<{ dir: string; files: AnalyzedFileLike[] }> {
  const groups = new Map<string, AnalyzedFileLike[]>();
  for (const file of files) {
    const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
    groups.set(dir, [...(groups.get(dir) ?? []), file]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, dirFiles]) => ({
      dir,
      files: [...dirFiles].sort((a, b) => a.path.localeCompare(b.path)),
    }));
}

type DisclosureId = "plan" | "files" | "models" | "history" | "lab";

function Disclosure({
  label,
  hint,
  open,
  onToggle,
  children,
}: {
  label: string;
  hint?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-border border-t">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 py-3 text-left text-[12px] font-medium"
      >
        <ChevronRight
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
        {label}
        {hint && <span className="text-muted-foreground/70 text-[10px] font-normal">{hint}</span>}
      </button>
      {open && <div className="pb-4">{children}</div>}
    </div>
  );
}

type FileContentState =
  | { status: "loading" }
  | { status: "done"; content: string }
  | { status: "error"; message: string };

export function BuildspaceSimple({
  repositoryFullName,
  branch,
  files,
  edges,
  issues,
  blastSummary,
  blastLines,
  initialPath,
  history,
  onJumpToPath,
  onUseFreeModel,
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
  history: AgentRunHistoryEntry[];
  onJumpToPath?: ((path: string) => void) | undefined;
  /** Preselect a free OpenCode model in the runner (workspace library). */
  onUseFreeModel?: ((modelId: string) => void) | undefined;
  agentPanel: ReactNode;
  virtualLab: ReactNode;
}) {
  const [open, setOpen] = useState<Partial<Record<DisclosureId, boolean>>>({});
  const [labOpened, setLabOpened] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath ?? null);
  const [content, setContent] = useState<FileContentState | null>(null);

  const toggle = (id: DisclosureId) => {
    setOpen((prev) => ({ ...prev, [id]: !prev[id] }));
    if (id === "lab") setLabOpened(true);
  };

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }, [files, query]);
  const groups = useMemo(() => groupFilesByDirectory(filteredFiles), [filteredFiles]);
  const selectedFile = files.find((f) => f.path === selectedPath) ?? null;
  const importers = useMemo(
    () => (selectedPath ? directImportersOf(edges, selectedPath) : []),
    [edges, selectedPath],
  );

  useEffect(() => {
    if (!open.files) return;
    if (!selectedPath && files[0]) setSelectedPath(files[0].path);
  }, [open.files, files, selectedPath]);

  // Real file content from GitHub, only when the drawer is opened and a file picked.
  useEffect(() => {
    if (!open.files || !repositoryFullName || !selectedPath) return;
    const [owner, repo] = repositoryFullName.split("/");
    if (!owner || !repo) return;
    const controller = new AbortController();
    setContent({ status: "loading" });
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
        const raw = data?.evidence?.content;
        if (!res.ok || typeof raw !== "string") {
          setContent({
            status: "error",
            message:
              data?.error ?? `GitHub returned no content for this path (HTTP ${res.status}).`,
          });
          return;
        }
        setContent({ status: "done", content: raw });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setContent({
          status: "error",
          message: cause instanceof Error ? cause.message : "Could not load this file.",
        });
      }
    })();
    return () => controller.abort();
  }, [open.files, repositoryFullName, selectedPath, branch]);

  const target = issues[0] ?? null;
  const affected = [...new Set([initialPath, target?.file].filter(Boolean))] as string[];
  const steps = [
    "Napier clones the repository into a disposable sandbox workspace",
    "Your coding agent edits the clone on YOUR connected credential, with this plan as context",
    "Napier captures the exact diff — nothing merges automatically",
    "Sandbox gates run (setup, typecheck/build, tests) against the diff",
    "The orchestrator verdict decides: Ready only if every gate passes",
  ];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-2">
      <SafeBoundary label="Coding agent">{agentPanel}</SafeBoundary>

      <div className="pt-4">
        <Disclosure
          label="Plan & context"
          hint="before code is written"
          open={Boolean(open.plan)}
          onToggle={() => toggle("plan")}
        >
          <div className="space-y-3">
            {target ? (
              <div>
                <p className="text-[12px] font-medium">{target.title}</p>
                <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                  Evidence: {target.evidence || "No detector evidence stored."}
                </p>
              </div>
            ) : (
              <p className="text-muted-foreground text-[11px]">No issue selected for this node.</p>
            )}
            {affected.length > 0 && (
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                Affected files:{" "}
                <span className="text-foreground font-mono text-[10px]">{affected.join(", ")}</span>
              </p>
            )}
            <p className="text-muted-foreground text-[11px] leading-relaxed">{blastSummary}</p>
            {blastLines.length > 0 && (
              <ul className="space-y-1">
                {blastLines.map((line) => (
                  <li key={line} className="text-muted-foreground text-[10px] leading-relaxed">
                    {line}
                  </li>
                ))}
              </ul>
            )}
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
        </Disclosure>

        <Disclosure
          label="Files & impact"
          hint="optional"
          open={Boolean(open.files)}
          onToggle={() => toggle("files")}
        >
          {files.length === 0 ? (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              No analysed files yet. Connect or re-analyse a repository in Overview and its files
              appear here.
            </p>
          ) : (
            <div className="space-y-3">
              <label className="border-border bg-surface-2 flex items-center gap-1.5 rounded-lg border px-2.5 py-2">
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
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {groups.map((group) => (
                  <div key={group.dir || "(root)"}>
                    <p className="text-muted-foreground px-1 py-0.5 font-mono text-[9px] tracking-wide uppercase">
                      {group.dir || "root"}
                    </p>
                    {group.files.map((file) => (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                        className={cn(
                          "block w-full truncate rounded px-2 py-1 text-left font-mono text-[11px]",
                          file.path === selectedPath
                            ? "bg-primary/10 text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        title={file.path}
                      >
                        {file.path}
                      </button>
                    ))}
                  </div>
                ))}
                {filteredFiles.length === 0 && (
                  <p className="text-muted-foreground px-1 text-[11px]">
                    No file matches “{query}”.
                  </p>
                )}
              </div>
              {selectedPath && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-muted-foreground flex-1 text-[10px]">
                      {importers.length} direct importer(s) · {selectedFile?.services.length ?? 0}{" "}
                      service(s) · role {selectedFile?.role ?? "unknown"}
                    </p>
                    {onJumpToPath && (
                      <button
                        type="button"
                        onClick={() => onJumpToPath(selectedPath)}
                        className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-medium"
                      >
                        <Network className="size-3.5" /> Open in graph
                      </button>
                    )}
                  </div>
                  {content?.status === "loading" && (
                    <p
                      role="status"
                      className="text-muted-foreground flex items-center gap-2 text-[11px]"
                    >
                      <Loader2 className="text-primary size-4 animate-spin" /> Loading{" "}
                      {selectedPath}…
                    </p>
                  )}
                  {content?.status === "error" && (
                    <p
                      role="alert"
                      className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-relaxed text-amber-300"
                    >
                      Could not load file content: {content.message} Nothing is invented in its
                      place.
                    </p>
                  )}
                  {content?.status === "done" && (
                    <pre className="border-border bg-background/60 max-h-72 overflow-auto rounded-lg border p-3 font-mono text-[10px] leading-relaxed whitespace-pre">
                      {content.content || "(empty file)"}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </Disclosure>

        <Disclosure
          label="Free & provider models"
          hint="pick one and work"
          open={Boolean(open.models)}
          onToggle={() => toggle("models")}
        >
          <FreeModelLibrary compact {...(onUseFreeModel ? { onUseFreeModel } : {})} />
        </Disclosure>

        {history.length > 0 && (
          <Disclosure
            label="Recent runs"
            open={Boolean(open.history)}
            onToggle={() => toggle("history")}
          >
            <ul className="space-y-2">
              {history.map((entry, i) => {
                const passed = entry.gates.filter((g) => g.passed).length;
                return (
                  <li key={`${entry.at}-${i}`} className="flex items-center gap-2 text-[11px]">
                    {entry.appliedPatch ? (
                      <CheckCircle2 className="text-primary size-3.5 shrink-0" />
                    ) : (
                      <CircleAlert className="text-muted-foreground size-3.5 shrink-0" />
                    )}
                    <span className="flex-1">
                      {entry.agent} · {entry.appliedPatch ? "patch produced" : "no change"}
                    </span>
                    <span className="text-muted-foreground text-[9px]">
                      {entry.credentialSource === "free"
                        ? "OpenCode free"
                        : entry.credentialSource === "user-subscription"
                          ? "your subscription"
                          : entry.credentialSource === "user-api-key"
                            ? "your API key"
                            : entry.credentialSource === "operator"
                              ? "operator key"
                              : ""}
                      {entry.gates.length ? ` · gates ${passed}/${entry.gates.length}` : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Disclosure>
        )}

        <Disclosure
          label="Virtual Code Lab"
          hint="draft, review, deploy a PR"
          open={Boolean(open.lab)}
          onToggle={() => toggle("lab")}
        >
          {labOpened ? <SafeBoundary label="Virtual Code Lab">{virtualLab}</SafeBoundary> : null}
        </Disclosure>
      </div>

      <p className="text-muted-foreground/70 pt-2 text-center text-[9px]">
        Runs happen in Napier&apos;s sandbox on your credential. Diffs must pass all four gates.
      </p>
    </div>
  );
}

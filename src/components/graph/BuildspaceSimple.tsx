import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, CircleAlert, Loader2, Network, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { SafeBoundary } from "@/components/SafeBoundary";
import { FreeModelLibrary } from "@/components/FreeModelLibrary";
import type { AgentRunHistoryEntry } from "./MentorPanel";
import { SandboxHealthBanner } from "./SandboxHealthBanner";

/**
 * Buildspace, simplicity-first.
 *
 * One calm surface: the runner (headline, pills, prompt, run) and nothing
 * else competing with it. Everything optional — plan, files, model
 * library, and recent runs — lives behind a single quiet
 * link row; at most one panel is open at a time, expanding smoothly.
 * Power is one click away, never in your face.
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

type SectionId = "plan" | "files" | "models" | "history";

type FileContentState =
  | { status: "loading" }
  | { status: "done"; content: string }
  | { status: "error"; message: string };

const SECTION_LINKS: Array<{ id: SectionId; label: string }> = [
  { id: "plan", label: "Plan & context" },
  { id: "files", label: "Files & impact" },
  { id: "models", label: "Free & provider models" },
];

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
}) {
  const [section, setSection] = useState<SectionId | null>(null);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath ?? null);
  const [content, setContent] = useState<FileContentState | null>(null);

  const toggleSection = (id: SectionId) => {
    setSection((current) => (current === id ? null : id));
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
    if (section !== "files") return;
    if (!selectedPath && files[0]) setSelectedPath(files[0].path);
  }, [section, files, selectedPath]);

  // Real file content from GitHub, only when the files panel is open and a file picked.
  useEffect(() => {
    if (section !== "files" || !repositoryFullName || !selectedPath) return;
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
  }, [section, repositoryFullName, selectedPath, branch]);

  const target = issues[0] ?? null;
  const affected = [...new Set([initialPath, target?.file].filter(Boolean))] as string[];
  const steps = [
    "Napier clones the repository into a disposable sandbox workspace",
    "Your coding agent edits the clone on YOUR connected credential, with this plan as context",
    "Napier captures the exact diff — nothing merges automatically",
    "Sandbox gates run (setup, typecheck/build, tests) against the diff",
    "The orchestrator verdict decides: Ready only if every gate passes",
  ];

  const planBody = (
    <div className="space-y-3">
      {repositoryFullName ? (
        <a
          href={`/buildspace/recent-change?repo=${encodeURIComponent(repositoryFullName)}`}
          className="border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] font-semibold transition-colors"
        >
          Recent change
        </a>
      ) : (
        <p className="text-muted-foreground text-[11px]">Connect GitHub to see recent changes.</p>
      )}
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
  );

  const filesBody =
    files.length === 0 ? (
      <p className="text-muted-foreground text-[11px] leading-relaxed">
        No analysed files yet. Connect or re-analyse a repository in Overview and its files appear
        here.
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
            <p className="text-muted-foreground px-1 text-[11px]">No file matches “{query}”.</p>
          )}
        </div>
        {selectedPath && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-muted-foreground flex-1 text-[10px]">
                {importers.length} file(s) use this · {selectedFile?.services.length ?? 0}{" "}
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
                <Loader2 className="text-primary size-4 animate-spin" /> Loading {selectedPath}…
              </p>
            )}
            {content?.status === "error" && (
              <p
                role="alert"
                className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-relaxed text-amber-300"
              >
                Could not load file content: {content.message} Nothing is invented in its place.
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
    );

  const historyBody = (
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
  );

  const sectionBodies: Record<SectionId, ReactNode> = {
    plan: planBody,
    files: filesBody,
    models: <FreeModelLibrary compact {...(onUseFreeModel ? { onUseFreeModel } : {})} />,
    history: historyBody,
  };

  const links: SectionId[] = [
    ...SECTION_LINKS.map((l) => l.id),
    ...(history.length > 0 ? (["history"] as SectionId[]) : []),
  ].sort((a, b) => {
    const order: SectionId[] = ["plan", "files", "models", "history"];
    return order.indexOf(a) - order.indexOf(b);
  });
  const linkLabel = (id: SectionId) =>
    id === "history" ? "Recent runs" : (SECTION_LINKS.find((l) => l.id === id)?.label ?? id);

  return (
    <div className="mx-auto w-full max-w-[640px] space-y-9 px-1 pt-6 pb-6">
      <SandboxHealthBanner />
      <SafeBoundary label="Coding agent">{agentPanel}</SafeBoundary>

      <div className="space-y-5">
        <nav aria-label="Buildspace details" className="flex flex-wrap gap-x-5 gap-y-1">
          {links.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => toggleSection(id)}
              aria-expanded={section === id}
              className={cn(
                "relative py-1 text-[12px] transition-colors",
                section === id
                  ? "text-foreground after:bg-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-px after:content-['']"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {linkLabel(id)}
            </button>
          ))}
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          {section && (
            <motion.div
              key={section}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden"
            >
              <div className="border-border/60 border-t pt-5">{sectionBodies[section]}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <p className="text-muted-foreground/60 text-[10px] tracking-wide">
        Runs happen in Napier&apos;s sandbox. Diffs must pass all four gates.
      </p>
    </div>
  );
}

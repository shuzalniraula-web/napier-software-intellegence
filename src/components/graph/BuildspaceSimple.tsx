import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { CheckCircle2, CircleAlert, Loader2, Network, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING_BOUNCY, SPRING_SHEET, SPRING_TACTILE } from "@/lib/motion";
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
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  // Return-visit lesson: one honest line from the real consequence
  // ledger ("Napier learned from N real outcomes in this repo"), shown
  // only when the ledger actually holds data for this repository.
  const [lesson, setLesson] = useState<string | null>(null);
  const [lessonDismissed, setLessonDismissed] = useState(false);
  const [showGate, setShowGate] = useState(false);
  const [gateCopied, setGateCopied] = useState(false);
  const GATE_SNIPPET = [
    "# Guard every push with Napier (once per repo):",
    "# 1. Create a token on Napier's MCP page",
    "# 2. Add it as NYKST_TOKEN in your repo's GitHub secrets",
    "# 3. Add gate/github-actions.yml from the Napier repo as",
    "#    .github/workflows/nykst-gate.yml and require that check",
    "# Optional local pre-push hook:",
    "node gate/install-hook.mjs",
  ].join("\n");
  useEffect(() => {
    if (!repositoryFullName) return;
    let cancelled = false;
    fetch(`/api/consequence/pour?repository=${encodeURIComponent(repositoryFullName)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const outcomes = Number(data.outcomes ?? 0);
        const reviews = Number(data.reviews ?? 0);
        if (!data.available || (outcomes === 0 && reviews === 0)) return;
        const latest = Array.isArray(data.recent) ? data.recent[0] : null;
        const detail = latest?.path
          ? ` Latest: ${latest.event ?? "recorded"} on ${latest.path}${latest.verdict ? ` (${latest.verdict})` : ""}.`
          : "";
        setLesson(
          `Napier learned from ${outcomes} real outcome${outcomes === 1 ? "" : "s"} (${reviews} checked change${reviews === 1 ? "" : "s"}) in this repo.${detail}`,
        );
      })
      .catch(() => {
        // Lesson line is a bonus, never a blocker.
      });
    return () => {
      cancelled = true;
    };
  }, [repositoryFullName]);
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
    <MotionConfig reducedMotion="user">
    <div
      className="relative mx-auto flex w-full max-w-[680px] flex-col gap-10 px-1 pt-10 pb-10"
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty("--mx-px", `${e.clientX - rect.left}px`);
        e.currentTarget.style.setProperty("--my-px", `${e.clientY - rect.top}px`);
        if (spotlightRef.current) spotlightRef.current.setAttribute("data-pointer", "on");
      }}
      onMouseLeave={() => {
        if (spotlightRef.current) spotlightRef.current.removeAttribute("data-pointer");
      }}
    >
      <div aria-hidden="true" className="napier-ambient-drift" />
      <div aria-hidden="true" ref={spotlightRef} className="napier-buildspace-spotlight" />
      <SandboxHealthBanner minimal />
      {lesson && !lessonDismissed && (
        <motion.p
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...SPRING_BOUNCY, delay: 0.05 }}
          className="border-foreground/15 bg-foreground/5 text-foreground/80 relative z-10 flex items-start gap-3 rounded-xl border px-4 py-3 text-[12px] leading-relaxed"
        >
          <span className="min-w-0 flex-1">{lesson}</span>
          <button
            type="button"
            onClick={() => setLessonDismissed(true)}
            className="text-muted-foreground hover:text-foreground shrink-0 text-[11px] underline-offset-4 hover:underline"
          >
            Got it
          </button>
        </motion.p>
      )}
      <motion.div
        className="relative z-10"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING_BOUNCY, delay: 0.08 }}
      >
        <SafeBoundary label="Coding agent">{agentPanel}</SafeBoundary>
      </motion.div>

      <motion.div
        className="relative z-10 space-y-4"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING_BOUNCY, delay: 0.16 }}
      >
        <nav
          aria-label="Buildspace details"
          className="border-border/60 bg-surface-2/60 flex w-fit max-w-full flex-wrap items-center gap-1 rounded-full border p-1 shadow-sm"
        >
          {links.map((id) => (
            <motion.button
              key={id}
              type="button"
              data-motion-tactile=""
              whileTap={{ scale: 0.97 }}
              transition={SPRING_TACTILE}
              onClick={() => toggleSection(id)}
              aria-expanded={section === id}
              className={cn(
                "relative rounded-full px-3 py-1.5 text-[12px] transition-colors",
                section === id
                  ? "text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {section === id && (
                <motion.span
                  layoutId="buildspace-details-pill"
                  transition={SPRING_BOUNCY}
                  className="bg-foreground absolute inset-0 rounded-full"
                />
              )}
              <span className="relative z-10">{linkLabel(id)}</span>
            </motion.button>
          ))}
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          {section && (
            <motion.div
              key={section}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_SHEET}
              className="overflow-hidden"
            >
              <div className="border-border/50 border-t pt-5">{sectionBodies[section]}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <div className="relative z-10 space-y-3">
        <button
          type="button"
          onClick={() => setShowGate((v) => !v)}
          aria-expanded={showGate}
          className="text-muted-foreground/70 hover:text-foreground text-[12px] transition-colors underline-offset-4 hover:underline"
        >
          Guard every push with the Napier CI gate
        </button>
        <AnimatePresence initial={false}>
          {showGate && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_SHEET}
              className="overflow-hidden"
            >
              <div className="space-y-2 pt-1">
                <pre className="border-border/60 bg-surface-2 overflow-x-auto rounded-xl border p-4 font-mono text-[11px] leading-relaxed">
                  {GATE_SNIPPET}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(GATE_SNIPPET)
                      .then(() => {
                        setGateCopied(true);
                        window.setTimeout(() => setGateCopied(false), 2000);
                      })
                      .catch(() => {
                        // Clipboard unavailable; snippet remains selectable.
                      });
                  }}
                  className="text-foreground text-[12px] font-medium underline-offset-4 hover:underline"
                >
                  {gateCopied ? "Copied" : "Copy snippet"}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
    </MotionConfig>
  );
}

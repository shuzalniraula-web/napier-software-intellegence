import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  GitCommitHorizontal,
  GitPullRequest,
  Loader2,
  MessageSquare,
  PanelRightClose,
  Pin,
  Search,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { askNykstAi, openApiSettings } from "@/lib/ai-client";
import { deterministicAnswer } from "@/lib/deterministic-answer";
import {
  buildCoreAiEvidence,
  coreAiPrompt,
  extractGroundedCitations,
  unsupportedCoreAiCitations,
  CORE_AI_PILLAR_META,
  type CoreAiEvidenceBundle,
  type CoreAiFileEvidence,
  type CoreAiPillar,
  type CoreAiSource,
} from "@/lib/core-ai";
import type { CoreAiMemoryController, CoreAiMemoryItem } from "@/lib/core-ai-memory";
import { nodePaths, scopeSnapshotToNode } from "@/lib/node-evidence";
import { cn } from "@/lib/utils";

type AnswerState = {
  question: string;
  answer: string;
  provider: string;
  platformFallback: boolean;
  createdAt: number;
  repository: string;
  nodeId: string;
  nodeLabel: string;
  filePath?: string;
  pillar: CoreAiPillar;
  sources: CoreAiSource[];
  citedSourceIds: string[];
  exactSourceCount: number;
  verifiedFileCount: number;
  evidenceRef: string;
};

function relativeTime(timestamp: number) {
  if (!timestamp) return "unknown time";
  const seconds = Math.round((timestamp - Date.now()) / 1_000);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return formatter.format(days, "day");
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(timestamp);
}

function sourceIcon(source: CoreAiSource) {
  if (source.kind === "commit") return GitCommitHorizontal;
  if (source.kind === "pull_request") return GitPullRequest;
  return FileCode2;
}

function EvidenceChip({
  source,
  onOpenPath,
}: {
  source: CoreAiSource;
  onOpenPath?: ((path: string) => void) | undefined;
}) {
  const Icon = sourceIcon(source);
  const label =
    source.kind === "file"
      ? `${source.path ?? source.label}${source.line ? `:${source.line}` : ""}`
      : source.kind === "commit"
        ? source.sha?.slice(0, 8) || source.label
        : source.label;
  const classes =
    "inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-background/70 px-2 py-1.5 text-[10px] text-muted-foreground transition hover:border-primary/40 hover:text-foreground";
  const content = (
    <>
      <Icon className="size-3 shrink-0 text-primary" />
      <span className="truncate font-mono">{label}</span>
      {source.strength === "exact" ? (
        <CheckCircle2 className="size-3 shrink-0 text-emerald-400" />
      ) : (
        <span className="shrink-0 text-[8px] tracking-normal uppercase">verified</span>
      )}
    </>
  );
  if (source.url) {
    return (
      <a
        href={source.url}
        target="_blank"
        rel="noreferrer"
        className={classes}
        title={source.label}
      >
        {content}
        <ExternalLink className="size-2.5 shrink-0 opacity-60" />
      </a>
    );
  }
  if (source.path && onOpenPath) {
    return (
      <button type="button" onClick={() => onOpenPath(source.path!)} className={classes}>
        {content}
      </button>
    );
  }
  return (
    <span className={classes} title={source.label}>
      {content}
    </span>
  );
}

function AnswerText({ answer, sources }: { answer: string; sources: CoreAiSource[] }) {
  const byId = useMemo(
    () => new Map(sources.map((source) => [source.id.toUpperCase(), source])),
    [sources],
  );
  const lines = answer.split("\n");
  return (
    <div className="space-y-2.5">
      {lines.map((line, lineIndex) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={`space-${lineIndex}`} className="h-1" />;
        if (trimmed.startsWith("### ")) {
          return (
            <p key={`heading-${lineIndex}`} className="pt-1 text-xs font-semibold text-foreground">
              {trimmed.slice(4)}
            </p>
          );
        }
        const bullet = /^[-•]\s+/.exec(trimmed);
        const numbered = /^\d+[.)]\s+/.exec(trimmed);
        const content = bullet
          ? trimmed.slice(2)
          : numbered
            ? trimmed.replace(/^\d+[.)]\s+/, "")
            : trimmed;
        const parts = content.split(/(\[S\d+\])/gi);
        const rendered = parts.map((part, partIndex) => {
          const match = /^\[(S\d+)\]$/i.exec(part);
          if (!match) return <span key={`${lineIndex}-${partIndex}`}>{part}</span>;
          const source = byId.get(match[1]!.toUpperCase());
          if (!source) {
            return (
              <span
                key={`${lineIndex}-${partIndex}`}
                className="mx-0.5 inline-flex translate-y-[-1px] items-center gap-1 rounded border border-destructive/30 bg-destructive/10 px-1 font-mono text-[9px] font-semibold text-destructive"
                title="This citation was not present in the supplied repository evidence."
              >
                <TriangleAlert className="size-2.5" />
                {match[1]} unsupported
              </span>
            );
          }
          const href = source.url;
          const chip = (
            <span className="mx-0.5 inline-flex translate-y-[-1px] items-center rounded border border-primary/25 bg-primary/10 px-1 font-mono text-[9px] font-semibold text-primary">
              {source.id}
            </span>
          );
          return href ? (
            <a
              key={`${lineIndex}-${partIndex}`}
              href={href}
              target="_blank"
              rel="noreferrer"
              title={source.label}
            >
              {chip}
            </a>
          ) : (
            <span key={`${lineIndex}-${partIndex}`} title={source.label}>
              {chip}
            </span>
          );
        });
        if (bullet || numbered) {
          return (
            <div key={`line-${lineIndex}`} className="flex gap-2 pl-0.5">
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-primary/70" />
              <p className="min-w-0 flex-1 break-words text-[12px] leading-[1.65] text-foreground/90">
                {rendered}
              </p>
            </div>
          );
        }
        return (
          <p
            key={`paragraph-${lineIndex}`}
            className="break-words text-[12px] leading-[1.7] text-foreground/90"
          >
            {rendered}
          </p>
        );
      })}
    </div>
  );
}

function memoryToAnswer(item: CoreAiMemoryItem): AnswerState {
  const cited = extractGroundedCitations(item.answer, item.sources);
  return {
    question: item.question,
    answer: item.answer,
    provider: item.provider || "saved memory",
    platformFallback: item.platformFallback === true,
    createdAt: item.createdAt,
    repository: item.repository,
    nodeId: item.nodeId,
    nodeLabel: item.nodeLabel,
    ...(item.filePath ? { filePath: item.filePath } : {}),
    pillar: item.pillar,
    sources: item.sources,
    citedSourceIds: cited.map((source) => source.id),
    exactSourceCount: item.sources.filter((source) => source.strength === "exact").length,
    verifiedFileCount: item.sources.filter((source) => source.kind === "file").length,
    evidenceRef: item.evidenceRef ?? "saved evidence",
  };
}

export function CoreAiRail({
  node,
  pillar,
  snapshot,
  scopePath,
  fileEvidence,
  evidenceLoading,
  live,
  onClose,
  onOpenPath,
  memory,
}: {
  node: GraphNode;
  pillar: CoreAiPillar;
  snapshot?: RepositorySnapshot;
  scopePath: string;
  fileEvidence?: CoreAiFileEvidence | null | undefined;
  evidenceLoading?: boolean;
  live: boolean;
  onClose: () => void;
  onOpenPath?: ((path: string) => void) | undefined;
  memory: CoreAiMemoryController;
}) {
  const [view, setView] = useState<"ask" | "memory">("ask");
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<AnswerState | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memorySearch, setMemorySearch] = useState("");
  const [memoryFilter, setMemoryFilter] = useState<"all" | "pinned">("all");
  const repository = snapshot?.repository?.full_name ?? "";
  const meta = CORE_AI_PILLAR_META[pillar];
  const filePath = scopePath;
  const matchingEvidence = fileEvidence?.path === scopePath ? fileEvidence : null;
  // The rail only ever reasons over this node's own paths.
  const scopedSnapshot = useMemo(
    () => (snapshot ? scopeSnapshotToNode(snapshot, node) : null),
    [snapshot, node],
  );
  const scopeKey = `${node.id}:${repository}:${scopePath}:${pillar}`;
  const scopeKeyRef = useRef(scopeKey);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    scopeKeyRef.current = scopeKey;
    requestRef.current?.abort();
    requestRef.current = null;
    setAnswer(null);
    setError(null);
    setAsking(false);
  }, [scopeKey]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const visibleMemory = useMemo(() => {
    const search = memorySearch.trim().toLowerCase();
    const scoped = nodePaths(node);
    const nodeAnswers = memory.items.filter(
      (item) => item.nodeId === node.id || (!!item.filePath && scoped.includes(item.filePath)),
    );
    const pool = nodeAnswers.length
      ? nodeAnswers
      : memory.items.filter((item) => item.repository === repository);
    return pool
      .filter((item) => {
        if (memoryFilter === "pinned" && !item.pinned) return false;
        if (!search) return true;
        return `${item.question} ${item.answer} ${item.nodeLabel} ${item.repository} ${item.filePath ?? ""}`
          .toLowerCase()
          .includes(search);
      })
      .sort(
        (left, right) =>
          Number(right.pinned) - Number(left.pinned) || right.createdAt - left.createdAt,
      );
  }, [memory.items, memoryFilter, memorySearch, node, repository]);

  const suggestions = useMemo(
    () => [
      `${meta.prompt.replace(/\.$/, "")}. Cite the exact evidence.`,
      "What is proven here, what is inferred, and what is still unknown?",
      "What should I inspect before making a change in this area?",
    ],
    [meta.prompt],
  );

  const ask = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const question = query.trim();
    if (!question || asking) return;
    if (!live || !repository || !snapshot) {
      setError(
        "Connect and ingest a GitHub repository before asking. Napier will not use demo data.",
      );
      return;
    }
    setAsking(true);
    setError(null);
    let bundle: CoreAiEvidenceBundle;
    try {
      bundle = buildCoreAiEvidence({
        node,
        snapshot: scopedSnapshot ?? snapshot,
        ...(matchingEvidence ? { fileEvidence: matchingEvidence } : {}),
        question,
        pillar,
        memoryTurns: memory.items
          .filter((item) => item.nodeId === node.id)
          .slice(-6)
          .map((item) => ({ q: item.question, a: item.answer })),
      });
    } catch {
      setError(
        "The live evidence envelope could not be built. Refresh the repository snapshot and retry.",
      );
      setAsking(false);
      return;
    }
    if (!bundle.sources.length) {
      setError("No verifiable repository evidence is available for this area yet.");
      setAsking(false);
      return;
    }
    // ── Deterministic answer first ──────────────────────────────────
    // Stored evidence is enough to answer. No AI key, no modal, no wait.
    const deterministic = deterministicAnswer(pillar, bundle, question);
    const baseAnswer: AnswerState = {
      question,
      answer: deterministic.answer,
      provider: "deterministic",
      platformFallback: false,
      createdAt: Date.now(),
      repository,
      nodeId: node.id,
      nodeLabel: node.label,
      ...(filePath ? { filePath } : {}),
      pillar,
      sources: bundle.sources,
      citedSourceIds: bundle.sources.map((source) => source.id),
      exactSourceCount: bundle.exactSourceCount,
      verifiedFileCount: bundle.verifiedFileCount,
      evidenceRef: bundle.ref,
    };
    setAnswer(baseAnswer);
    setQuery("");
    setAsking(false);

    // AI narrative is an optional layer on top of the deterministic answer.
    // It is tried silently; it never blocks the answer above.
    try {
      const result = await askNykstAi(
        coreAiPrompt({ question, pillar, sources: bundle.sources }),
        bundle.context,
      );
      setAnswer((current) => {
        if (!current || current.createdAt !== baseAnswer.createdAt) return current;
        if (result.ok)
          return { ...current, answer: result.answer, provider: result.provider };
        return current;
      });
    } catch {
      // AI is optional. Keep the deterministic answer.
    }
    return;

    // Legacy AI-only path kept for reference — no longer reached.
    const controller = new AbortController();
    const requestScope = scopeKeyRef.current;
    requestRef.current = controller;
    try {
      const result = await askNykstAi(
        coreAiPrompt({ question, pillar, sources: bundle.sources }),
        bundle.context,
        { signal: controller.signal },
      );
      if (controller.signal.aborted || scopeKeyRef.current !== requestScope) return;
      if (!result.ok) {
        setError((result as { ok: false; error: string; needsKey: boolean }).error);
        if ((result as { ok: false; error: string; needsKey: boolean }).needsKey) openApiSettings();
        return;
      }
      const cited = extractGroundedCitations((result as { ok: true; answer: string; provider: string; platformFallback: boolean }).answer, bundle.sources);
      const next: AnswerState = {
        question,
        answer: (result as { ok: true; answer: string; provider: string; platformFallback: boolean }).answer,
        provider: (result as { ok: true; answer: string; provider: string; platformFallback: boolean }).provider,
        platformFallback: (result as { ok: true; answer: string; provider: string; platformFallback: boolean }).platformFallback,
        createdAt: Date.now(),
        repository,
        nodeId: node.id,
        nodeLabel: node.label,
        ...(filePath ? { filePath } : {}),
        pillar,
        sources: bundle.sources,
        citedSourceIds: cited.map((source) => source.id),
        exactSourceCount: bundle.exactSourceCount,
        verifiedFileCount: bundle.verifiedFileCount,
        evidenceRef: bundle.ref,
      };
      setAnswer(next);
      setQuery("");
      memory.add({
        question: next.question,
        answer: next.answer,
        repository: next.repository,
        nodeId: next.nodeId,
        nodeLabel: next.nodeLabel,
        ...(next.filePath ? { filePath: next.filePath } : {}),
        pillar: next.pillar,
        sources: next.sources.slice(0, 24),
        provider: next.provider,
        platformFallback: next.platformFallback,
        evidenceRef: next.evidenceRef,
      });
    } catch {
      if (!controller.signal.aborted && scopeKeyRef.current === requestScope) {
        setError("Napier could not complete that request. Please try again.");
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (scopeKeyRef.current === requestScope) setAsking(false);
    }
  };

  const openMemoryItem = (item: CoreAiMemoryItem) => {
    setAnswer(memoryToAnswer(item));
    setQuery(item.question);
    setError(null);
    setView("ask");
  };

  const unsupportedCitations = answer
    ? unsupportedCoreAiCitations(answer.answer, answer.sources)
    : [];

  return (
    <aside
      className="border-border bg-card absolute inset-y-0 right-0 z-30 flex h-full w-full max-w-[380px] shrink-0 flex-col border-l shadow-2xl shadow-black/25 xl:static xl:w-[360px] xl:max-w-none xl:shadow-none"
      aria-label="Ask Napier workspace"
    >
      <header className="border-border flex items-center gap-3 border-b px-4 py-3.5">
        <div className="border-primary/20 bg-primary/10 text-primary grid size-8 shrink-0 place-items-center rounded-lg border">
          <Sparkles className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Ask Napier</h2>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[8px] font-medium tracking-wide uppercase",
                live
                  ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
                  : "border-amber-400/25 bg-amber-400/10 text-amber-200",
              )}
            >
              <span
                className={cn("size-1 rounded-full", live ? "bg-emerald-300" : "bg-amber-300")}
              />
              {live ? "repo connected" : "no evidence"}
            </span>
          </div>
          <p className="text-muted-foreground mt-0.5 truncate text-[10px]" title={repository}>
            {live ? repository : "Connect GitHub to enable code-backed answers"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI workspace"
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 rounded-lg p-2 transition-colors"
        >
          <PanelRightClose className="size-4" />
        </button>
      </header>

      <div className="border-border bg-surface/45 grid grid-cols-2 gap-1 border-b p-1.5">
        <button
          type="button"
          onClick={() => setView("ask")}
          aria-pressed={view === "ask"}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-medium transition-colors",
            view === "ask"
              ? "bg-secondary text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <MessageSquare className="size-3.5" /> Ask
        </button>
        <button
          type="button"
          onClick={() => setView("memory")}
          aria-pressed={view === "memory"}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-medium transition-colors",
            view === "memory"
              ? "bg-secondary text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Bookmark className="size-3.5" /> Memory
          {memory.items.filter((item) => !repository || item.repository === repository).length >
            0 && (
            <span className="bg-primary/15 text-primary rounded-full px-1.5 py-0.5 text-[9px]">
              {memory.items.filter((item) => !repository || item.repository === repository).length}
            </span>
          )}
        </button>
      </div>

      {view === "ask" ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {!answer ? (
              <div className="flex min-h-full flex-col justify-center py-8">
                <div className="border-primary/20 bg-primary/5 rounded-2xl border p-4">
                  <p className="text-primary text-[10px] font-semibold tracking-normal">
                    {meta.label}
                  </p>
                  <h3 className="mt-2 text-base font-semibold tracking-tight">
                    Ask the codebase itself.
                  </h3>
                  <p className="text-muted-foreground mt-2 text-[11px] leading-[1.65]">
                    Napier combines exact source, compiler analysis, impact, history, and saved
                    context. It shows every source it used and never fills gaps with demo data.
                  </p>
                </div>
                <div className="mt-4 space-y-1.5">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setQuery(suggestion)}
                      className="border-border bg-surface/60 hover:border-primary/35 hover:bg-surface-2 w-full rounded-xl border px-3 py-2.5 text-left text-[11px] leading-relaxed transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <article className="border-border bg-surface/55 rounded-2xl border p-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-medium tracking-normal text-primary">
                        {CORE_AI_PILLAR_META[answer.pillar].label}
                      </p>
                      <h3 className="mt-1.5 text-[13px] leading-snug font-semibold">
                        {answer.question}
                      </h3>
                    </div>
                    <span className="text-muted-foreground shrink-0 text-[9px]">
                      {relativeTime(answer.createdAt)}
                    </span>
                  </div>
                  <div className="border-border my-3 h-px" />
                  <AnswerText answer={answer.answer} sources={answer.sources} />
                  {unsupportedCitations.length > 0 && (
                    <div className="border-destructive/25 bg-destructive/5 text-destructive mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-[10px] leading-relaxed">
                      <TriangleAlert className="mt-0.5 size-3 shrink-0" />
                      <span>
                        Unsupported citation{unsupportedCitations.length === 1 ? "" : "s"}:{" "}
                        {unsupportedCitations.join(", ")}. Verify these claims before acting.
                      </span>
                    </div>
                  )}
                  {answer.citedSourceIds.length === 0 && (
                    <div className="border-amber-400/25 bg-amber-400/5 mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-[10px] leading-relaxed text-amber-200">
                      <TriangleAlert className="mt-0.5 size-3 shrink-0" />
                      <span>
                        No resolved source citations. Treat this answer as unverified until you open
                        the supplied evidence.
                      </span>
                    </div>
                  )}
                  <div className="border-border mt-4 border-t pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-muted-foreground text-[9px] font-semibold tracking-normal">
                        Evidence supplied
                      </p>
                      <span className="text-muted-foreground text-[9px]">
                        {answer.citedSourceIds.length} cited · {answer.sources.length} supplied
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {answer.sources.map((source) => (
                        <EvidenceChip key={source.id} source={source} onOpenPath={onOpenPath} />
                      ))}
                    </div>
                  </div>
                  <p className="text-muted-foreground mt-3 text-[9px] leading-relaxed">
                    AI analysis can be incomplete. Open a source before acting. {answer.provider}
                    {answer.platformFallback ? " platform key" : " provider key"}
                    {answer.exactSourceCount > 0
                      ? " · exact source attached"
                      : " · static evidence only; implementation text was not available"}
                    .
                  </p>
                  <p
                    className="text-muted-foreground mt-1 truncate font-mono text-[9px]"
                    title={answer.evidenceRef}
                  >
                    Evidence ref: {answer.evidenceRef}
                  </p>
                </article>
              </div>
            )}
          </div>

          <div className="border-border bg-card/95 border-t p-3 backdrop-blur">
            {error && (
              <div className="border-destructive/25 bg-destructive/5 text-destructive mb-2.5 rounded-xl border px-3 py-2 text-[10px] leading-relaxed">
                {error}
              </div>
            )}
            <form
              onSubmit={ask}
              className="border-border bg-background focus-within:border-primary/45 rounded-xl border p-2 transition-colors"
            >
              <textarea
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    void ask();
                  }
                }}
                rows={2}
                maxLength={4_000}
                disabled={asking || !live}
                placeholder={
                  live ? `Ask about ${node.label}…` : "Connect GitHub to ask from real code"
                }
                aria-label="Ask Napier about this repository area"
                className="text-foreground placeholder:text-muted-foreground/70 w-full resize-none bg-transparent px-1.5 py-1 text-[12px] leading-relaxed outline-none disabled:opacity-60"
              />
              <div className="mt-1 flex items-center justify-between gap-2">
                <div className="text-muted-foreground min-w-0 truncate px-1.5 text-[9px]">
                  {evidenceLoading
                    ? "Loading exact source…"
                    : live
                      ? `${filePath || meta.label} · ${meta.shortLabel}`
                      : "No demo answers"}
                </div>
                {live ? (
                  <button
                    type="submit"
                    disabled={!query.trim() || asking}
                    aria-label="Ask Napier"
                    className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg transition-opacity disabled:opacity-35"
                  >
                    {asking ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                  </button>
                ) : (
                  <a
                    href="/api/integrations/github/start"
                    className="bg-primary text-primary-foreground shrink-0 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold"
                  >
                    Connect
                  </a>
                )}
              </div>
            </form>
            <p className="text-muted-foreground mt-1.5 px-1 text-[8px]">
              Ctrl/⌘ + Enter to ask · answers are saved automatically in Memory
            </p>
          </div>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-border space-y-2 border-b px-4 py-3">
            <div className="relative">
              <Search className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2" />
              <input
                value={memorySearch}
                onChange={(event) => setMemorySearch(event.target.value)}
                placeholder="Search saved answers…"
                aria-label="Search AI memory"
                className="border-border bg-background placeholder:text-muted-foreground h-9 w-full rounded-lg border pl-8 pr-3 text-[11px] outline-none focus:border-primary/50"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex rounded-lg border border-border bg-background p-0.5">
                {(["all", "pinned"] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setMemoryFilter(filter)}
                    aria-pressed={memoryFilter === filter}
                    className={cn(
                      "rounded-md px-2 py-1 text-[9px] font-medium capitalize transition-colors",
                      memoryFilter === filter
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {filter}
                  </button>
                ))}
              </div>
              {memory.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `Clear saved AI memory for ${repository || "this repository"}?`,
                      )
                    )
                      memory.clear();
                  }}
                  className="text-muted-foreground hover:text-destructive text-[9px] transition-colors"
                >
                  Clear repository memory
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {visibleMemory.length ? (
              <div className="space-y-2">
                {visibleMemory.map((item) => (
                  <article
                    key={item.id}
                    className="border-border bg-surface/55 hover:border-primary/30 rounded-xl border p-3 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => openMemoryItem(item)}
                      className="block w-full text-left"
                    >
                      <div className="flex items-start gap-2">
                        <span className="bg-primary/10 text-primary mt-0.5 rounded-md px-1.5 py-0.5 text-[8px] font-semibold tracking-wide uppercase">
                          {CORE_AI_PILLAR_META[item.pillar].shortLabel}
                        </span>
                        <span className="text-muted-foreground ml-auto shrink-0 text-[8px]">
                          {relativeTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed font-medium">
                        {item.question}
                      </p>
                      <p className="text-muted-foreground mt-1 line-clamp-2 text-[9px] leading-relaxed">
                        {item.answer}
                      </p>
                      <p className="text-muted-foreground mt-2 truncate font-mono text-[8px]">
                        {item.repository} · {item.nodeLabel}
                      </p>
                    </button>
                    <div className="border-border mt-2.5 flex items-center gap-1 border-t pt-2">
                      <button
                        type="button"
                        onClick={() => memory.togglePinned(item.id)}
                        aria-label={item.pinned ? "Unpin memory" : "Pin memory"}
                        title={item.pinned ? "Unpin" : "Pin"}
                        className={cn(
                          "rounded-md p-1.5 transition-colors",
                          item.pinned
                            ? "bg-primary/10 text-primary"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Pin className={cn("size-3", item.pinned && "fill-current")} />
                      </button>
                      <button
                        type="button"
                        onClick={() => memory.remove(item.id)}
                        aria-label="Delete memory"
                        title="Delete"
                        className="text-muted-foreground hover:text-destructive rounded-md p-1.5 transition-colors"
                      >
                        <Trash2 className="size-3" />
                      </button>
                      <span className="text-muted-foreground ml-auto text-[8px]">
                        {item.sources.length} source{item.sources.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center">
                <div className="border-border bg-surface text-muted-foreground grid size-10 place-items-center rounded-xl border">
                  <Bookmark className="size-4" />
                </div>
                <h3 className="mt-3 text-xs font-semibold">
                  {memorySearch
                    ? "No saved answers match"
                    : memoryFilter === "pinned"
                      ? "No pinned answers yet"
                      : "No memory for this repository yet"}
                </h3>
                <p className="text-muted-foreground mt-1.5 text-[10px] leading-relaxed">
                  Answers are saved automatically with their repository evidence. Pin the findings
                  you want to keep close.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

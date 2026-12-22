import { useCallback, useEffect, useMemo, useState } from "react";
import { signalContractImpact, type BoundaryContract } from "@/lib/org-boundary";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { clearOrgCache, fetchOrgCached } from "@/lib/org-cache";
import { useLiveRefresh } from "@/lib/use-live-refresh";

type Signal = {
  id: string;
  source: string;
  source_id: string | null;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
};

type BriefItem = {
  id: string;
  title: string;
  detail: string;
  why: string;
  source: string;
  repository: string | null;
  path: string | null;
  severity: string;
  at: string;
  score: number;
};

type BriefResponse = {
  role: string;
  perspective: string;
  focus: string;
  topics: string[];
  questionsRead: number;
  signalsRead: number;
  items: BriefItem[];
  generatedAt: string;
};

type KnowledgeGap = {
  question: string;
  asked: number;
  lastAt: string;
  reason: string;
  suggestedTitle: string;
};

type AnswerEvidence = MemoryResult & { id: string };

type AnswerResponse = {
  answer: string;
  citations: string[];
  evidence: AnswerEvidence[];
  provider: string;
  platformFallback: boolean;
  deterministic: boolean;
  elapsedMs: number;
  semanticSources?: number;
  saved: boolean;
  fallbackReason?: string;
};

type MemoryResult = {
  source: string;
  title: string;
  detail: string;
  repository: string | null;
  path: string | null;
  actor: string | null;
  at: string;
  strength: "direct" | "supporting";
};

export type Feed = {
  signals: Signal[];
  source: "rpc" | "context";
  counts: Record<string, number>;
  total: number;
};

type DeepActivity = {
  contractRisks: Array<{
    signalTitle: string;
    repository: string;
    path: string;
    at: string;
    contracts: Array<{
      id: string;
      name: string;
      ownerUnitId: string;
      externalUnitIds: string[];
    }>;
  }>;
  recurrences: Array<{
    repository: string;
    path: string | null;
    count: number;
    firstAt: string;
    lastAt: string;
    titles: string[];
  }>;
  memoryHits: Array<{
    lessonTitle: string;
    lesson: string;
    kind: string;
    confidence: number;
    breakRatePercent: number;
    repository: string;
    path: string | null;
    matchedSignalTitles: string[];
  }>;
};

function timeAgo(value: string) {
  const delta = Date.now() - Date.parse(value);
  if (!Number.isFinite(delta)) return "";
  const minutes = Math.round(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

type OrgThread = {
  id: string;
  originRef: string;
  ownerUnitId: string;
  unitIds: string[];
  state: "open" | "contained";
  symptoms: Array<{
    kind: "issue" | "signal";
    repository: string;
    unitId: string;
    title: string;
    url: string;
    state: string;
  }>;
};

export function WorkspaceSignals({
  workspaceId,
  initialFeed,
  onOpenIssues,
  onOpenCowork,
}: {
  workspaceId: string;
  initialFeed?: Feed | null;
  onOpenIssues?: (() => void) | undefined;
  onOpenCowork?: ((question: string) => void) | undefined;
}) {
  const [feed, setFeed] = useState<Feed | null>(initialFeed ?? null);
  const [deepActivity, setDeepActivity] = useState<DeepActivity | null>(null);
  const [search, setSearch] = useState("");
  const [memory, setMemory] = useState<MemoryResult[] | null>(null);
  const [answer, setAnswer] = useState<AnswerResponse | null>(null);
  const [brief, setBrief] = useState<BriefResponse | null>(null);
  const [gaps, setGaps] = useState<KnowledgeGap[]>([]);
  const [answering, setAnswering] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [diagnosing, setDiagnosing] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<{
    id: string;
    payload: {
      title?: string;
      confidence?: string;
      explanation?: string;
      evidence?: Array<{ source: string; detail: string }>;
      dependencies?: string[];
      recommendedNextSteps?: string[];
    };
  } | null>(null);
  const [diagnosisError, setDiagnosisError] = useState("");
  const [threads, setThreads] = useState<OrgThread[]>([]);
  const [unitNames, setUnitNames] = useState<Record<string, string>>({});
  const [unitLeads, setUnitLeads] = useState<Record<string, string>>({});
  const [boundaryContracts, setBoundaryContracts] = useState<BoundaryContract[]>([]);
  const [error, setError] = useState("");

  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError("");
      }
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals`,
          { cache: "no-store" },
        );
        const raw = await readJsonSafe(response);
        const data = (raw ?? {}) as Feed & { error?: string };
        if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
        setFeed(data);
        setLastSyncAt(new Date());
      } catch (cause) {
        if (!silent)
          setError(cause instanceof Error ? cause.message : "Could not load signals.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [workspaceId],
  );

  const loadBrief = useCallback(async () => {
    try {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/brief`, {
        cache: "no-store",
      });
      if (!response.ok) return;
      setBrief((await response.json()) as BriefResponse);
    } catch {
      // Briefing is ambient value — a failed fetch never blocks the workspace.
    }
  }, [workspaceId]);

  const loadGaps = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/knowledge-gaps`,
        { cache: "no-store" },
      );
      if (!response.ok) return;
      const data = (await response.json()) as { gaps?: KnowledgeGap[] };
      setGaps(data.gaps ?? []);
    } catch {
      // Knowledge gaps are ambient value — never block the feed.
    }
  }, [workspaceId]);

  const loadOrgSection = useCallback(
    async (silent = false) => {
      if (silent) clearOrgCache(workspaceId);
      try {
        const data = (await fetchOrgCached(workspaceId, async () => {
          const response = await fetch(
            `/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`,
            { cache: "no-store" },
          );
          return response.ok ? ((await readJsonSafe(response)) as never) : null;
        })) as {
          threads?: OrgThread[];
          units?: Array<{ id: string; name: string; leadLogin: string | null }>;
          boundaryContracts?: BoundaryContract[];
          deepActivity?: DeepActivity | null;
        } | null;
        setThreads(data?.threads ?? []);
        setDeepActivity(data?.deepActivity ?? null);
        setUnitNames(Object.fromEntries((data?.units ?? []).map((u) => [u.id, u.name])));
        setUnitLeads(
          Object.fromEntries(
            (data?.units ?? [])
              .filter((u) => u.leadLogin)
              .map((u) => [u.id, u.leadLogin as string]),
          ),
        );
        setBoundaryContracts(data?.boundaryContracts ?? []);
      } catch {
        if (!silent) setThreads([]);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (initialFeed) setFeed(initialFeed);
    else void load();
    void loadBrief();
    void loadGaps();
    void loadOrgSection(false);
  }, [load, loadBrief, loadGaps, loadOrgSection, initialFeed, workspaceId]);

  // Living feed: silent ticks every 15s (paused while hidden, instant on
  // return) so new signals, brief changes and org risk updates appear
  // without Refresh. Failures keep the last good feed on screen.
  useLiveRefresh(() => {
    void load(true);
    void loadBrief();
    void loadGaps();
    void loadOrgSection(true);
  }, 15_000);

  const askMemory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!search.trim()) return;
    setSearching(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/memory-search?q=${encodeURIComponent(search.trim())}`,
      );
      const raw = await readJsonSafe(response);
      const data = (raw ?? {}) as {
        results?: MemoryResult[];
        error?: string;
      };
      if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
      setMemory(data.results ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not search company memory.");
    } finally {
      setSearching(false);
    }
  };

  const askAnswer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!search.trim()) return;
    setAnswering(true);
    setError("");
    setAnswer(null);
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/answer`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question: search.trim() }),
        },
      );
      const raw = await readJsonSafe(response);
      const data = (raw ?? {}) as AnswerResponse & { error?: string };
      if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
      setAnswer(data);
      setMemory(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not answer that question.");
    } finally {
      setAnswering(false);
    }
  };

  const renderAnswer = (text: string, citations: string[]) =>
    text.split(/(\[S\d+\])/gi).map((part, index) => {
      const match = /^\[(S\d+)\]$/i.exec(part);
      if (!match) return <span key={index}>{part}</span>;
      const id = match[1]!.toUpperCase();
      if (!citations.includes(id)) return <span key={index}>{part}</span>;
      return (
        <span
          key={index}
          title={`Evidence ${id}`}
          className="border-primary/25 bg-primary/10 text-primary mx-0.5 rounded border px-1 font-mono text-[10px] font-semibold"
        >
          {id}
        </span>
      );
    });

  // Diagnose one real signal: Napier joins it to the stored repository evidence
  // and asks for a root-cause candidate with every claim sourced.
  const diagnose = useCallback(async (signalId: string) => {
    setDiagnosing(signalId);
    setDiagnosisError("");
    setDiagnosis(null);
    try {
      const response = await fetch("/api/diagnosis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signalId }),
      });
      const raw = await readJsonSafe(response);
      const data = (raw ?? {}) as {
        ok?: boolean;
        error?: string;
        title?: string;
        confidence?: string;
        explanation?: string;
        evidence?: Array<{ source: string; detail: string }>;
        dependencies?: string[];
        recommendedNextSteps?: string[];
      };
      if (!response.ok || !data.ok) throw new Error(apiErrorMessage(raw, response.status));
      setDiagnosis({ id: signalId, payload: data });
    } catch (cause) {
      setDiagnosisError(cause instanceof Error ? cause.message : "Diagnosis failed.");
    } finally {
      setDiagnosing(null);
    }
  }, []);

  // Relevance stays silent: important signals simply move up the feed.
  const orderedVisible = useMemo(() => {
    const list = feed?.signals ?? [];
    if (!brief?.items.length) return list;
    const rank = new Map(
      brief.items.map((item, index) => [`${item.title}|${item.source}|${item.at}`, index]),
    );
    return [...list].sort((a, b) => {
      const left = rank.get(`${a.title}|${a.source}|${a.occurred_at}`) ?? 999;
      const right = rank.get(`${b.title}|${b.source}|${b.occurred_at}`) ?? 999;
      return left - right;
    });
  }, [feed, brief]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Activity</h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
            Live — auto-refreshes every 15s
            {lastSyncAt
              ? ` · synced ${lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
              : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="border-border bg-card hover:border-primary/40 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && <p className="text-destructive text-xs">{error}</p>}

      {gaps.length > 0 && (
        <section className="border-t border-border/60 pt-5">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Knowledge gaps
          </p>
          <div className="mt-2 space-y-1.5">
            {gaps.slice(0, 3).map((gap) => (
              <div
                key={gap.question}
                className="border-border bg-background/60 flex flex-wrap items-center gap-2 rounded-lg border p-2.5"
              >
                <span className="min-w-0 flex-1 text-[11px] font-medium">{gap.question}</span>
                <span className="text-muted-foreground text-[10px]">asked {gap.asked}×</span>
                <button
                  type="button"
                  onClick={() => setSearch(gap.question)}
                  className="text-primary text-[10px]"
                >
                  Answer now →
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {threads.length > 0 && (
        <section className="space-y-2">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Root-cause threads
          </p>
          {threads.map((thread) => {
            const originLabel = thread.originRef.startsWith("commit:")
              ? `commit ${thread.originRef.slice("commit:".length, "commit:".length + 10)}`
              : thread.originRef;
            return (
              <div key={thread.id} className="border-border bg-card/60 rounded-xl border px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-mono text-[11px] font-medium">{originLabel}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-medium ${
                      thread.state === "open"
                        ? "bg-rose-500/10 text-rose-300"
                        : "bg-emerald-500/10 text-emerald-300"
                    }`}
                  >
                    {thread.state === "open" ? "Still open" : "All linked issues closed"}
                  </span>
                  <span className="text-muted-foreground ml-auto text-[10px]">
                    Affects: {thread.unitIds.map((id) => unitNames[id] ?? id).join(", ")}
                  </span>
                </div>
                <ul className="mt-2 space-y-1">
                  {thread.symptoms.map((s, i) => (
                    <li key={`${s.repository}-${i}`} className="text-[11px] leading-relaxed">
                      {s.url ? (
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary hover:underline"
                        >
                          {s.repository}
                        </a>
                      ) : (
                        <span className="font-mono">{s.repository}</span>
                      )}{" "}
                      <span className="text-muted-foreground">
                        {s.title} · {unitNames[s.unitId] ?? s.unitId}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground mt-2 text-[10px] leading-relaxed">
                  Origin in {unitNames[thread.ownerUnitId] ?? thread.ownerUnitId} →{" "}
                  {thread.symptoms.length} symptom{thread.symptoms.length === 1 ? "" : "s"} across{" "}
                  {[...new Set(thread.symptoms.map((s) => s.repository))].length} repo
                  {[...new Set(thread.symptoms.map((s) => s.repository))].length === 1 ? "" : "s"}
                  {feed
                    ? ` · ${
                        feed.signals.filter((sig) =>
                          thread.symptoms.some((s) => s.repository === sig.repository_full_name),
                        ).length
                      } related signals in the feed`
                    : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-3">
                  {onOpenIssues && (
                    <button
                      type="button"
                      onClick={onOpenIssues}
                      className="text-primary text-[10px] hover:underline"
                    >
                      Open in Issues →
                    </button>
                  )}
                  {onOpenCowork && thread.state === "open" && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCowork(
                          `Investigate root-cause thread ${originLabel}: ${thread.symptoms
                            .map((s) => s.title)
                            .join(
                              "; ",
                            )}. Find the owning fix, name who must change what, and propose it with evidence.`,
                        )
                      }
                      className="text-primary text-[10px] hover:underline"
                    >
                      Hand to Co Work →
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {deepActivity && deepActivity.contractRisks.length > 0 && (
        <section className="space-y-2">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Contract risks
          </p>
          {deepActivity.contractRisks.map((risk, i) => (
            <div
              key={`${risk.contracts[0]?.id ?? "risk"}-${risk.at}-${i}`}
              className="border-border bg-card/60 rounded-xl border px-4 py-3"
            >
              <p className="text-[11px] leading-relaxed">
                <span className="font-medium">{risk.signalTitle}</span>{" "}
                <span className="text-muted-foreground">
                  · {risk.repository} · {risk.path} · {timeAgo(risk.at)}
                </span>
              </p>
              <p className="text-primary mt-1 text-[10px] leading-relaxed">
                {risk.contracts.map((c) => c.name).join(", ")} — consumed by{" "}
                {[...new Set(risk.contracts.flatMap((c) => c.externalUnitIds))]
                  .map((id) => unitNames[id] ?? id)
                  .join(", ") || "its own pod"}
                {risk.contracts[0] && unitLeads[risk.contracts[0].ownerUnitId]
                  ? ` · owner @${unitLeads[risk.contracts[0].ownerUnitId]}`
                  : ""}
              </p>
            </div>
          ))}
        </section>
      )}

      {deepActivity && deepActivity.recurrences.length > 0 && (
        <section className="space-y-2">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Recurring problems
          </p>
          {deepActivity.recurrences.map((r) => (
            <div
              key={`${r.repository}-${r.path ?? r.titles[0] ?? ""}`}
              className="border-border bg-card/60 rounded-xl border px-4 py-3"
            >
              <p className="text-[11px] leading-relaxed">
                <span className="font-medium">{r.path ?? r.titles[0]}</span>{" "}
                <span className="text-muted-foreground">
                  · {r.repository} · broke {r.count}× · first {timeAgo(r.firstAt)} · last{" "}
                  {timeAgo(r.lastAt)}
                </span>
              </p>
              {r.titles.length > 0 && (
                <p className="text-muted-foreground mt-0.5 truncate text-[10px]">
                  {r.titles.join(" · ")}
                </p>
              )}
            </div>
          ))}
        </section>
      )}

      {deepActivity && deepActivity.memoryHits.length > 0 && (
        <section className="space-y-2">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Napier memory
          </p>
          {deepActivity.memoryHits.map((hit) => (
            <div
              key={`${hit.repository}-${hit.path}`}
              className="border-primary/25 bg-primary/5 rounded-xl border px-4 py-3"
            >
              <p className="text-[11px] font-medium">{hit.lessonTitle}</p>
              <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                {hit.lesson}
              </p>
              <p className="text-muted-foreground mt-1 text-[10px]">
                Break rate {hit.breakRatePercent}% · confidence {Math.round(hit.confidence * 100)}%
                · {hit.repository} · {hit.path}
              </p>
              <p className="text-muted-foreground mt-0.5 truncate text-[10px]">
                Touching it now: {hit.matchedSignalTitles.join(" · ")}
              </p>
            </div>
          ))}
        </section>
      )}

      <form onSubmit={(event) => void askAnswer(event)} className="border-t border-border/60 pt-5">
        <label
          htmlFor="memory-search"
          className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase"
        >
          Ask the team&apos;s memory
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="memory-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="e.g. why does checkout retry payments?"
            className="border-border bg-background min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs outline-none focus:border-primary"
          />
          <button
            type="submit"
            disabled={answering || !search.trim()}
            className="bg-primary text-primary-foreground hover:bg-primary-glow shrink-0 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            {answering ? "Answering…" : "Answer"}
          </button>
          <button
            type="button"
            onClick={(event) => void askMemory(event)}
            disabled={searching || !search.trim()}
            className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            {searching ? "Searching…" : "Evidence"}
          </button>
        </div>
        {memory && (
          <div className="mt-3 space-y-1.5 border-t border-border pt-3">
            {memory.length === 0 && (
              <p className="text-muted-foreground text-[11px]">
                No evidence matched yet. Connect more sources and sync them.
              </p>
            )}
            {memory.map((item, index) => (
              <div
                key={`${item.at}-${index}`}
                className="border-border bg-background/60 rounded-lg border p-2.5"
              >
                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                  <span className="text-primary font-mono uppercase">{item.source}</span>
                  {item.repository && (
                    <span className="text-muted-foreground font-mono">{item.repository}</span>
                  )}
                  {item.path && (
                    <span className="text-muted-foreground font-mono">{item.path}</span>
                  )}
                  {item.actor && <span className="text-muted-foreground">@{item.actor}</span>}
                  <span className="text-muted-foreground ml-auto">{timeAgo(item.at)}</span>
                </div>
                <p className="mt-1 text-xs font-medium">{item.title}</p>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>
        )}
      </form>

      {answer && (
        <section className="border-primary/25 bg-primary/5 rounded-xl border p-3.5">
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
            <span className="text-primary font-mono font-semibold uppercase">Answer</span>
            <span>· {answer.provider}</span>
            {!!answer.semanticSources && <span>· {answer.semanticSources} semantic</span>}
            <span>· {(answer.elapsedMs / 1000).toFixed(1)}s</span>
            <span className="ml-auto">
              {answer.saved ? "Saved to company memory" : "Not saved"}
            </span>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-wrap">
            {renderAnswer(answer.answer, answer.citations)}
          </p>
          {answer.fallbackReason && (
            <p className="text-muted-foreground mt-2 text-[10px]">{answer.fallbackReason}</p>
          )}
          {answer.citations.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-border pt-3">
              {answer.evidence
                .filter((item) => answer.citations.includes(item.id))
                .map((item) => (
                  <div
                    key={item.id}
                    className="border-border bg-background/60 rounded-lg border p-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="text-primary font-mono font-semibold">{item.id}</span>
                      <span className="text-primary font-mono uppercase">{item.source}</span>
                      {item.repository && (
                        <span className="text-muted-foreground font-mono">{item.repository}</span>
                      )}
                      {item.path && (
                        <span className="text-muted-foreground font-mono">{item.path}</span>
                      )}
                      {item.actor && <span className="text-muted-foreground">@{item.actor}</span>}
                      <span className="text-muted-foreground ml-auto">{timeAgo(item.at)}</span>
                    </div>
                    <p className="mt-1 text-xs font-medium">{item.title}</p>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {feed && (
        <>
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Recent work
          </p>
          <div className="py-2">
            {orderedVisible.length === 0 ? (
              <p className="text-muted-foreground py-6 text-center text-xs">
                No recent work yet. Connect a repository and it appears here automatically.
              </p>
            ) : (
              <ul className="space-y-1">
                {orderedVisible.map((signal) => (
                  <li
                    key={signal.id}
                    className="border-border/70 flex flex-wrap items-start gap-x-3 gap-y-1 border-b py-3 text-xs last:border-0"
                  >
                    <span
                      className="mt-1.5 size-1.5 shrink-0 rounded-full"
                      style={{
                        background:
                          signal.severity === "error" || signal.severity === "critical"
                            ? "var(--break)"
                            : signal.severity === "warning"
                              ? "var(--attention)"
                              : "var(--muted-foreground)",
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{signal.title}</p>
                      <p className="text-muted-foreground mt-0.5 line-clamp-2 text-[11px]">
                        {signal.summary}
                      </p>
                      <p className="text-muted-foreground mt-1 flex flex-wrap gap-2 font-mono text-[10px]">
                        {signal.repository_full_name && <span>{signal.repository_full_name}</span>}
                        {signal.path && <span>{signal.path}</span>}
                        {signal.actor && <span>@{signal.actor}</span>}
                      </p>
                      {(() => {
                        const impact = signalContractImpact(boundaryContracts, {
                          repositoryFullName: signal.repository_full_name,
                          path: signal.path,
                        });
                        if (!impact.length) return null;
                        const c = impact[0]!;
                        const outside = [
                          ...new Set(
                            c.externalConsumers.map((x) => unitNames[x.unitId] ?? x.unitId),
                          ),
                        ];
                        const lead = unitLeads[c.ownerUnitId];
                        return (
                          <p className="text-primary mt-1 text-[10px] leading-relaxed">
                            Public contract {c.name} · consumed by {outside.join(", ")}
                            {lead ? ` · owner @${lead}` : ""}
                          </p>
                        );
                      })()}
                    </div>
                    <button
                      type="button"
                      onClick={() => void diagnose(signal.id)}
                      disabled={diagnosing === signal.id}
                      className="text-primary shrink-0 text-[10px] hover:underline disabled:opacity-50"
                      title="Find the root cause from stored evidence"
                    >
                      {diagnosing === signal.id ? "Diagnosing…" : "Diagnose"}
                    </button>
                    <span className="text-muted-foreground shrink-0 text-[10px]">
                      {timeAgo(signal.occurred_at)}
                    </span>
                    {diagnosis?.id === signal.id && (
                      <div className="border-border bg-background/40 w-full rounded-lg border p-3">
                        <p className="text-[11px] font-semibold">
                          {diagnosis.payload.title ?? "Root-cause candidate"} ·{" "}
                          <span className="text-muted-foreground font-normal capitalize">
                            {diagnosis.payload.confidence ?? "low"} confidence
                          </span>
                        </p>
                        <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                          {diagnosis.payload.explanation ?? "No explanation was returned."}
                        </p>
                        {(diagnosis.payload.evidence ?? []).length > 0 && (
                          <ul className="mt-2 space-y-0.5">
                            {diagnosis.payload.evidence!.slice(0, 6).map((item, index) => (
                              <li key={index} className="text-muted-foreground text-[10px]">
                                {item.source}: {item.detail}
                              </li>
                            ))}
                          </ul>
                        )}
                        {(diagnosis.payload.recommendedNextSteps ?? []).length > 0 && (
                          <p className="text-muted-foreground mt-2 text-[10px]">
                            Next: {diagnosis.payload.recommendedNextSteps!.slice(0, 3).join(" · ")}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

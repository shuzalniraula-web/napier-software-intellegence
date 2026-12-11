import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, RefreshCw, Search } from "lucide-react";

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

const SOURCES = ["All", "github", "gmail", "deploy", "system"] as const;
const SOURCE_COLOR: Record<string, string> = {
  github: "var(--primary)",
  gmail: "var(--data)",
  deploy: "var(--attention)",
  system: "var(--node-capability)",
  jira: "var(--node-service)",
  slack: "var(--node-module)",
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

export function WorkspaceSignals({
  workspaceId,
  initialFeed,
}: {
  workspaceId: string;
  initialFeed?: Feed | null;
}) {
  const [feed, setFeed] = useState<Feed | null>(initialFeed ?? null);
  const [filter, setFilter] = useState<(typeof SOURCES)[number]>("All");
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
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals`);
      const data = (await response.json()) as Feed & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load signals.");
      setFeed(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load signals.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  const loadBrief = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/brief`,
      );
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
      );
      if (!response.ok) return;
      const data = (await response.json()) as { gaps?: KnowledgeGap[] };
      setGaps(data.gaps ?? []);
    } catch {
      // Knowledge gaps are ambient value — never block the feed.
    }
  }, [workspaceId]);

  useEffect(() => {
    if (initialFeed) setFeed(initialFeed);
    else void load();
    void loadBrief();
    void loadGaps();
  }, [load, loadBrief, loadGaps, initialFeed]);

  const sync = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals/sync`,
        { method: "POST" },
      );
      const data = (await response.json()) as { error?: string; imported?: number };
      if (!response.ok) throw new Error(data.error ?? "Could not sync sources.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sync sources.");
      setLoading(false);
    }
  };

  const askMemory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!search.trim()) return;
    setSearching(true);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/memory-search?q=${encodeURIComponent(search.trim())}`,
      );
      const data = (await response.json()) as {
        results?: MemoryResult[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error ?? "Could not search company memory.");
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
      const data = (await response.json()) as AnswerResponse & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not answer that question.");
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
  const diagnose = useCallback(
    async (signalId: string) => {
      setDiagnosing(signalId);
      setDiagnosisError("");
      setDiagnosis(null);
      try {
        const response = await fetch("/api/diagnosis", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ signalId }),
        });
        const data = await response.json();
        if (!response.ok || !data.ok)
          throw new Error(data.error ?? "Could not diagnose this signal.");
        setDiagnosis({ id: signalId, payload: data });
      } catch (cause) {
        setDiagnosisError(cause instanceof Error ? cause.message : "Diagnosis failed.");
      } finally {
        setDiagnosing(null);
      }
    },
    [],
  );

  // Relevance stays silent: important signals simply move up the feed.
  const orderedVisible = useMemo(() => {
    const list =
      feed?.signals.filter((signal) => filter === "All" || signal.source === filter) ?? [];
    if (!brief?.items.length) return list;
    const rank = new Map(
      brief.items.map((item, index) => [`${item.title}|${item.source}|${item.at}`, index]),
    );
    return [...list].sort((a, b) => {
      const left = rank.get(`${a.title}|${a.source}|${a.occurred_at}`) ?? 999;
      const right = rank.get(`${b.title}|${b.source}|${b.occurred_at}`) ?? 999;
      return left - right;
    });
  }, [feed, filter, brief]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-primary text-[10px] font-mono tracking-normal">
            Your tools, in one feed
          </p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Activity</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Pull requests, CI results and issues — what your team just did, with the code it touched.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void sync()}
            disabled={loading}
            className="bg-primary text-primary-foreground hover:bg-primary-glow rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Sync sources
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && <p className="text-destructive text-xs">{error}</p>}

      {gaps.length > 0 && (
        <section className="border-border bg-card/60 rounded-xl border p-3">
          <p className="text-primary font-mono text-[10px] font-semibold tracking-normal">
            Knowledge gaps
          </p>
          <p className="text-muted-foreground mt-1 text-[10px]">
            Asked repeatedly with no saved answer. A proposed decision is saved automatically — answer once to close it.
          </p>
          <div className="mt-2 space-y-1.5">
            {gaps.slice(0, 3).map((gap) => (
              <div key={gap.question} className="border-border bg-background/60 flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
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

      <form onSubmit={(event) => void askAnswer(event)} className="border-border bg-card/60 rounded-xl border p-3">
        <label htmlFor="memory-search" className="text-xs font-semibold">
          Understand anything
        </label>
        <p className="text-muted-foreground mt-0.5 text-[11px]">
          One question, one cited answer from GitHub, Gmail, Jira and past decisions — in under two minutes.
        </p>
        <div className="mt-2 flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="text-muted-foreground absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
            <input
              id="memory-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="e.g. why does checkout retry payments?"
              className="border-border bg-background w-full rounded-lg border py-2 pr-3 pl-9 text-xs outline-none focus:border-primary"
            />
          </div>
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
              <div key={`${item.at}-${index}`} className="border-border bg-background/60 rounded-lg border p-2.5">
                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                  <span className="text-primary font-mono uppercase">{item.source}</span>
                  {item.repository && <span className="text-muted-foreground font-mono">{item.repository}</span>}
                  {item.path && <span className="text-muted-foreground font-mono">{item.path}</span>}
                  {item.actor && <span className="text-muted-foreground">@{item.actor}</span>}
                  <span className="text-muted-foreground ml-auto">{timeAgo(item.at)}</span>
                </div>
                <p className="mt-1 text-xs font-medium">{item.title}</p>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{item.detail}</p>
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
            {!!answer.semanticSources && (
              <span>· {answer.semanticSources} semantic</span>
            )}
            <span>· {(answer.elapsedMs / 1000).toFixed(1)}s</span>
            <span className="ml-auto">{answer.saved ? "Saved to company memory" : "Not saved"}</span>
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
                  <div key={item.id} className="border-border bg-background/60 rounded-lg border p-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="text-primary font-mono font-semibold">{item.id}</span>
                      <span className="text-primary font-mono uppercase">{item.source}</span>
                      {item.repository && <span className="text-muted-foreground font-mono">{item.repository}</span>}
                      {item.path && <span className="text-muted-foreground font-mono">{item.path}</span>}
                      {item.actor && <span className="text-muted-foreground">@{item.actor}</span>}
                      <span className="text-muted-foreground ml-auto">{timeAgo(item.at)}</span>
                    </div>
                    <p className="mt-1 text-xs font-medium">{item.title}</p>
                    <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{item.detail}</p>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {feed && (
        <>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((source) => (
              <button
                key={source}
                type="button"
                onClick={() => setFilter(source)}
                aria-pressed={filter === source}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium capitalize transition-colors ${
                  filter === source
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-surface text-muted-foreground hover:text-foreground"
                }`}
              >
                {source} {source === "All" ? feed.total : (feed.counts[source] ?? 0)}
              </button>
            ))}
          </div>

          <div className="border-border bg-card/60 rounded-2xl border p-4">
            {orderedVisible.length === 0 ? (
              <div className="text-center">
                <Activity className="text-muted-foreground/50 mx-auto size-7" />
                <p className="text-muted-foreground mt-2 text-xs">
                  No signals here yet. Connect a repository or Gmail to start the nervous system.
                </p>
              </div>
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
                            : (SOURCE_COLOR[signal.source] ?? "var(--muted-foreground)"),
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{signal.title}</p>
                      <p className="text-muted-foreground mt-0.5 line-clamp-2 text-[11px]">
                        {signal.summary}
                      </p>
                      <p className="text-muted-foreground mt-1 flex flex-wrap gap-2 font-mono text-[10px]">
                        <span className="capitalize">{signal.source}</span>
                        {signal.repository_full_name && <span>{signal.repository_full_name}</span>}
                        {signal.path && <span>{signal.path}</span>}
                        {signal.actor && <span>@{signal.actor}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void diagnose(signal.id)}
                      disabled={diagnosing === signal.id}
                      className="text-primary inline-flex shrink-0 items-center gap-1 text-[10px] hover:underline disabled:opacity-50"
                      title="Find the root cause from stored evidence"
                    >
                      {diagnosing === signal.id ? (
                        <Activity className="size-3 animate-spin" />
                      ) : (
                        <Activity className="size-3" />
                      )}
                      Diagnose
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
          <p className="text-muted-foreground text-[10px]">
            {feed.source === "rpc"
              ? "Live workspace signal feed"
              : "Derived from saved repository context — apply 20261127100000_workspace_signals.sql for the live feed."}
          </p>
        </>
      )}
    </div>
  );
}

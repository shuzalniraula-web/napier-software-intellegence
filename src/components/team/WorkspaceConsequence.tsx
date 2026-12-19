import { useEffect, useState } from "react";
import { ArrowUpRight, LoaderCircle, Search, Copy } from "lucide-react";
import { explainLesson } from "@/lib/consequence-explain";
import type { ConsequenceMemoryRecord } from "@/lib/consequence-records";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { clearConsequenceCache } from "@/lib/consequence-cache";

/** Short kind labels — the pill on every card. */
const KIND_LABEL: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Protected path",
  "blind-spot": "Blind spot",
  "over-guard": "Over-guarded",
  "stable-path": "Stable",
  unproven: "Still watching",
};

const KIND_DOT: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "bg-amber-400",
  "blind-spot": "bg-rose-400",
  "over-guard": "bg-sky-400",
  "stable-path": "bg-emerald-400",
  unproven: "bg-slate-400",
};

/**
 * The place a lesson is about, split for the card: the file (or repo) as
 * the big, scannable name, and the folder + repo as the small line under
 * it — the same name-and-number shape as a company picker.
 */
function placeParts(lesson: ConsequenceLesson): { name: string; where: string } {
  if (!lesson.path) return { name: lesson.repository, where: "Whole repository" };
  const segments = lesson.path.split("/").filter(Boolean);
  const name = segments[segments.length - 1] ?? lesson.path;
  const folder = segments.slice(0, -1).join("/");
  return { name, where: folder ? `${lesson.repository} · ${folder}` : lesson.repository };
}

type Summary = {
  lessons: number;
  learned: number;
  protectedPaths: number;
  blindSpots: number;
  overGuards: number;
  stablePaths: number;
  averageConfidence: number;
  reviewsExplained: number;
  outcomesExplained: number;
};

type Props = { workspaceId: string };

/**
 * Company consequence memory, Company-Lens style: a big title, one plain
 * sentence, then a grid of simple numbered cards. Pick a card and
 * everything you need about that place fits on the next one page.
 */
export function WorkspaceConsequence({ workspaceId }: Props) {
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [feedNote, setFeedNote] = useState<string | null>(null);
  const [liveFeed, setLiveFeed] = useState<Record<string, string> | null>(null);
  const [query, setQuery] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [kindFilter, setKindFilter] = useState("all");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [watchingOpen, setWatchingOpen] = useState(false);
  const [records, setRecords] = useState<ConsequenceMemoryRecord[]>([]);
  const [recordsNote, setRecordsNote] = useState<string | null>(null);
  const [webhookStatus, setWebhookStatus] = useState<{
    receiving: boolean;
    lastDeliveryAt: string | null;
    lastRepository: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        // Paged fetch: one page from storage (server-side search/kind),
        // never the whole memory — the tab stays fast at any scale.
        const params = new URLSearchParams({ limit: "25", offset: "0" });
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (kindFilter !== "all") params.set("kind", kindFilter);
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?${params}`,
          { signal: AbortSignal.timeout(30_000) },
        );
        const raw = await readJsonSafe(response);
        if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
        if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
        const data = raw as {
          lessons: ConsequenceLesson[];
          summary: Summary;
          total?: number;
          hasMore?: boolean;
          degraded?: boolean;
          note?: string;
          liveFeed?: Record<string, string>;
        };
        if (data.degraded && data.note) setLoadError(data.note);
        else setFeedNote(data.note ?? null);
        if (data.liveFeed) setLiveFeed(data.liveFeed);
        if (!active) return;
        const firstPage = Array.isArray(data.lessons) ? data.lessons : [];
        setLessons(firstPage);
        setSummary(data.summary ?? null);
        setTotal(typeof data.total === "number" ? data.total : firstPage.length);
        setHasMore(data.hasMore ?? false);
      } catch (cause) {
        if (!active) return;
        setLessons([]);
        setLoadError(cause instanceof Error ? cause.message : "Could not load consequence memory.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [workspaceId, retryNonce, debouncedQuery, kindFilter]);

  useEffect(() => {
    let active = true;
    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence-records?limit=25&offset=0`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as {
          records?: ConsequenceMemoryRecord[];
          note?: string;
        } | null;
        return data;
      })
      .then((data) => {
        if (!active) return;
        setRecords(Array.isArray(data?.records) ? data.records : []);
        setRecordsNote(data?.note ?? null);
      })
      .catch(() => active && setRecords([]));
    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/webhook-status`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as {
          receiving?: boolean;
          lastDeliveryAt?: string | null;
          lastRepository?: string | null;
        } | null;
        if (active && data)
          setWebhookStatus({
            receiving: data.receiving === true,
            lastDeliveryAt: data.lastDeliveryAt ?? null,
            lastRepository: data.lastRepository ?? null,
          });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspaceId, retryNonce]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  if (loading)
    return (
      <div className="text-muted-foreground mx-auto flex max-w-3xl items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" />
        Reading consequence memory…
      </div>
    );

  if (loadError)
    return (
      <div className="mx-auto max-w-3xl space-y-3 py-8">
        <h2 className="text-3xl font-semibold tracking-tight">Consequence Memory</h2>
        <p role="alert" className="text-sm text-rose-300">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => {
            clearConsequenceCache(workspaceId);
            setRetryNonce((n) => n + 1);
          }}
          className="rounded-full border border-border px-4 py-2 text-xs font-medium transition-colors hover:border-primary/40"
        >
          Try again
        </button>
      </div>
    );

  if (!lessons.length && total === 0 && records.length === 0 && !debouncedQuery && kindFilter === "all")
    return (
      <div className="mx-auto max-w-3xl py-8">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Consequence Memory</h2>
        <p className="text-muted-foreground mt-2 max-w-xl text-sm leading-relaxed sm:text-base">
          Pick a lesson. Everything you need fits on one page.
        </p>
        <p className="text-muted-foreground mt-3 max-w-xl text-xs leading-relaxed">
          No consequence history yet. Napier learns this from reviewed changes and the real CI or
          deploy outcome that follows. Connect a repository and review a change — the first lesson
          appears here as a card you can open.
        </p>
        {feedNote && (
          <p className="text-muted-foreground mt-3 max-w-xl text-[11px] leading-relaxed">
            {feedNote}
          </p>
        )}
      </div>
    );

  // Live-runtime telemetry from the server summary (global counts, correct
  // at any scale — the loaded page alone would undercount).
  const provenCount = summary?.learned ?? lessons.filter((l) => l.resolved > 0).length;
  const totalReviews = summary?.reviewsExplained ?? lessons.reduce((sum, l) => sum + l.reviews, 0);
  const totalOutcomes =
    summary?.outcomesExplained ?? lessons.reduce((sum, l) => sum + l.resolved, 0);
  const liveRegistered = liveFeed
    ? Object.values(liveFeed).filter((v) => v === "registered" || v === "already-present").length
    : 0;
  // Nothing proven yet: the preview carries the story; the watching cards
  // collapse behind one quiet toggle instead of flooding the first screen.
  // Explicit search/kind intent always shows cards directly.
  const collapseWatching =
    provenCount === 0 && !debouncedQuery && kindFilter === "all" && !watchingOpen;
  const watchingLoaded = lessons.filter((l) => l.resolved === 0).length;
  const visibleLessons = collapseWatching ? lessons.filter((l) => l.resolved > 0) : lessons;

  /** One clean lesson row: what broke, why, impact, solved status — no heavy boxes. */
  const lessonCard = (lesson: ConsequenceLesson, index: number) => {
    const place = placeParts(lesson);
    const watching = lesson.resolved === 0;
    const explain = explainLesson(lesson);
    const held = lesson.resolved - lesson.breaks;
    const solved = lesson.caught > 0 || lesson.breaks === 0;
    const breakPercent = lesson.resolved > 0 ? Math.round((lesson.breaks / lesson.resolved) * 100) : 0;

    return (
      <a
        key={lesson.id}
        href={`/team/${workspaceId}?lesson=${encodeURIComponent(lesson.id)}`}
        className="group border-b border-border/60 bg-background p-3 sm:p-4 transition-colors hover:bg-primary/5 focus-visible:border-primary/60 block"
      >
        <div className="flex items-start justify-between gap-3">
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[10px] font-medium">
            <span aria-hidden="true" className={`size-1.5 rounded-full ${KIND_DOT[lesson.kind]}`} />
            {KIND_LABEL[lesson.kind]}
          </span>
          <span className="text-muted-foreground/50 font-mono text-xs">
            {String(index + 1).padStart(2, "0")}
          </span>
        </div>

        <h3 className="mt-1.5 text-sm font-semibold text-foreground break-all">
          {place.name}
        </h3>
        <p className="text-muted-foreground mt-0.5 truncate font-mono text-[10px]">
          {place.where}
        </p>

        {/* What happened + why it came */}
        <div className="mt-2.5 space-y-1.5 text-sm leading-relaxed">
          <p className="text-foreground">
            {explain.what}
          </p>
          {explain.handled && (
            <p className="text-muted-foreground">
              {explain.handled}
            </p>
          )}
        </div>

        {/* Impact row: solved / affected / confidence */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm sm:justify-start">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm">
            <span className={`size-1.5 rounded-full ${solved ? "bg-emerald-500" : "bg-rose-500"}`} />
            <span className={`${solved ? "text-emerald-600" : "text-rose-600"} font-medium`}>
              {solved ? "Resolved" : "Open"}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span>Affected:</span>
            <span className="text-foreground font-medium">{lesson.resolved}</span>
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span>Confidence:</span>
            <span className="text-foreground font-medium">{Math.round(lesson.confidence * 100)}%</span>
          </div>
          {lesson.evidenceRefs.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                navigator.clipboard.writeText(lesson.evidenceRefs.join(", "));
              }}
              className="text-primary font-medium hover:underline flex items-center gap-1"
            >
              <Copy className="size-3" /> Copy refs
            </button>
          )}
        </div>
      </a>
    );
  };

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: "25", offset: String(lessons.length) });
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (kindFilter !== "all") params.set("kind", kindFilter);
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?${params}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      const raw = await readJsonSafe(response);
      if (!response.ok || raw === null) return;
      const data = raw as {
        lessons?: ConsequenceLesson[];
        total?: number;
        hasMore?: boolean;
      };
      setLessons((current) => [...current, ...(data.lessons ?? [])]);
      if (typeof data.total === "number") setTotal(data.total);
      setHasMore(data.hasMore ?? false);
    } catch {
      // Keep the loaded pages; Show more simply re-enables.
    } finally {
      setLoadingMore(false);
    }
  };

  const STATUS_DOT: Record<string, string> = {
    solved: "bg-emerald-500",
    open: "bg-rose-400",
    regressed: "bg-amber-400",
    mitigated: "bg-sky-400",
  };

  /** One line per incident. Click opens the full explanation page. */
  const recordRow = (record: ConsequenceMemoryRecord) => (
    <a
      key={record.id}
      href={`/team/${workspaceId}?record=${encodeURIComponent(record.id)}`}
      className="group flex items-baseline gap-2.5 border-b border-border/60 py-2.5 last:border-b-0"
    >
      <span aria-hidden="true" className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${STATUS_DOT[record.resolution_status] ?? "bg-slate-400"}`} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm group-hover:underline">
          {record.previous_error?.summary ?? `${record.repository} error`}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-[11px]">
          {record.resolution_status} · {record.repository} · impact {record.impact_count} ·{" "}
          {record.last_seen_at.slice(0, 10)}
        </span>
      </span>
      <ArrowUpRight className="text-muted-foreground size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
    </a>
  );

  return (
    <div className="animate-rise mx-auto max-w-3xl py-2">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Consequence Memory</h2>
      <p className="text-muted-foreground mt-2 text-sm sm:text-base">
        Pick anything. Everything you need fits on one page.
      </p>
      {webhookStatus && (
        <p className="text-muted-foreground mt-2 text-xs">
          {webhookStatus.receiving ? (
            <>
              CI webhook receiving · last delivery {webhookStatus.lastDeliveryAt?.slice(0, 10)}
              {webhookStatus.lastRepository ? ` · ${webhookStatus.lastRepository}` : ""}
            </>
          ) : (
            <>
              No CI webhook deliveries in the last 14 days — verify GitHub sends check_run /
              workflow_run events to /api/webhooks/github (repo or GitHub App webhook settings).
            </>
          )}
        </p>
      )}
      {(records.length > 0 || recordsNote) && (
        <section className="mt-5">
          <h3 className="text-sm font-semibold">Incidents</h3>
          {recordsNote && <p className="text-muted-foreground mt-1 text-xs">{recordsNote}</p>}
          {!recordsNote && records.length === 0 && (
            <p className="text-muted-foreground mt-1 text-xs">
              No recorded incidents yet. Failing check/workflow runs create a record here
              automatically; a later passing run marks it solved with the real fixing commit.
            </p>
          )}
          <div className="mt-2">{records.map((record) => recordRow(record))}</div>
        </section>
      )}
      {lessons.length > 0 && (
        <p className="text-muted-foreground mt-3 text-xs">
          {totalReviews} changes reviewed · {totalOutcomes} outcomes checked · {provenCount} proven
          lessons
          {liveRegistered > 0
            ? ` · feed on ${liveRegistered} repo${liveRegistered === 1 ? "" : "s"}`
            : ""}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", "All"],
              ["proven", "Proven"],
              ["watching", "Still watching"],
              ["protected-path", "Protected"],
              ["blind-spot", "Blind spots"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={kindFilter === id}
              onClick={() => setKindFilter(id)}
              className={`rounded-full border px-3 py-1.5 text-[11px] transition-colors ${
                kindFilter === id
                  ? "border-foreground bg-foreground text-background font-medium"
                  : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-60">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a file, folder or repo…"
            className="border-border bg-card focus-visible:border-primary/60 w-full rounded-full border py-2 pr-3 pl-9 text-xs outline-none transition-colors"
          />
        </div>
      </div>

      <div className="mt-5">
        {visibleLessons.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {visibleLessons.map((lesson, i) => lessonCard(lesson, i))}
          </div>
        ) : (
          !collapseWatching && (
            <p className="text-muted-foreground py-6 text-center text-xs">
              {debouncedQuery || kindFilter !== "all"
                ? "Nothing matches that search."
                : "No lessons match yet."}
            </p>
          )
        )}
        {collapseWatching && watchingLoaded > 0 && (
          <button
            type="button"
            onClick={() => setWatchingOpen(true)}
            className="border-border/70 hover:border-primary/40 flex w-full items-center justify-between gap-4 rounded-2xl border border-dashed px-5 py-4 text-left transition-colors"
          >
            <span className="text-muted-foreground text-xs">
              {watchingLoaded} place{watchingLoaded === 1 ? "" : "s"} still being watched — no
              outcome checked yet
            </span>
            <span className="text-foreground shrink-0 text-xs font-medium">Show them</span>
          </button>
        )}
        {total !== null && lessons.length > 0 && (
          <div className="mt-5 flex flex-col items-center gap-2">
            <p className="text-muted-foreground text-[11px]">
              Showing {lessons.length} of {total}
            </p>
            {hasMore && (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="rounded-full border border-border px-4 py-1.5 text-xs font-medium transition-colors hover:border-primary/40 disabled:opacity-50"
              >
                {loadingMore ? "Loading…" : "Show more lessons"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}



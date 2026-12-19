import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, LoaderCircle, Search, Copy } from "lucide-react";
import { explainLesson } from "@/lib/consequence-explain";
import {
  derivedStatusLabel,
  type ConsequenceMemoryRecord,
} from "@/lib/consequence-records";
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
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);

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

  const STATUS_BADGE: Record<string, string> = {
    solved: "border-emerald-400/40 text-emerald-400",
    open: "border-rose-400/40 text-rose-400",
    regressed: "border-amber-400/40 text-amber-400",
    mitigated: "border-sky-400/40 text-sky-400",
  };

  const recordSection = (label: string, body: React.ReactNode) => (
    <div>
      <p className="text-[11px] font-mono font-semibold text-primary">{label}</p>
      <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{body}</div>
    </div>
  );

  const recordCard = (record: ConsequenceMemoryRecord) => {
    const expanded = expandedRecordId === record.id;
    const badge = STATUS_BADGE[record.resolution_status] ?? STATUS_BADGE.open;
    const depLabels = (items: ConsequenceMemoryRecord["dependencies"]["upstream"]) =>
      items.length
        ? items.map((i) => (
            <span key={i.id} className="mr-1.5 inline-block rounded border border-border px-1.5 py-0.5 font-mono text-[10px]">
              {i.type}: {i.label}
            </span>
          ))
        : "none proven";
    return (
      <div key={record.id} className="border-b border-border/60 py-3 first:pt-0 last:border-b-0">
        <button
          type="button"
          onClick={() => setExpandedRecordId(expanded ? null : record.id)}
          className="flex w-full flex-wrap items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${badge}`}>
            {record.resolution_status}
          </span>
          <span className="text-sm font-medium">
            {record.previous_error?.summary ?? `${record.repository} error`}
          </span>
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium">
            Impact {record.impact_count}
          </span>
          <ChevronDown
            className={`text-muted-foreground ml-auto size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {record.repository} · <span className="font-mono">sig {record.error_signature.slice(0, 10)}</span> ·{" "}
          {record.severity} · first seen {record.first_seen_at.slice(0, 10)} · last{" "}
          {record.last_seen_at.slice(0, 10)}
          {record.recurrence_count > 1 ? ` · fired ×${record.recurrence_count}` : ""}
          {record.impact_engine ? ` · impact via ${record.impact_engine}` : ""}
        </p>

        {expanded && (
          <div className="mt-3 space-y-3.5">
            {recordSection(
              "PREVIOUS ERROR",
              record.previous_error ? (
                <>
                  <p className="text-foreground">{record.previous_error.summary}</p>
                  <p className="mt-0.5 font-mono text-[11px]">
                    {record.previous_error.event_type}
                    {record.previous_error.conclusion ? ` · ${record.previous_error.conclusion}` : ""}
                    {record.previous_error.commit_sha ? ` · ${record.previous_error.commit_sha}` : ""}
                    {record.previous_error.branch ? ` · ${record.previous_error.branch}` : ""} ·{" "}
                    {record.previous_error.at.slice(0, 19).replace("T", " ")}
                  </p>
                  {record.previous_error.run_url && (
                    <a href={record.previous_error.run_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      View run <ArrowUpRight className="inline size-3" />
                    </a>
                  )}
                </>
              ) : (
                derivedStatusLabel("unavailable")
              ),
            )}
            {recordSection(
              "WHY IT CAME",
              record.why_it_came ?? derivedStatusLabel(record.why_it_came_status),
            )}
            {recordSection(
              "ROOT CAUSE",
              record.root_cause ? (
                <>
                  <p className="text-foreground">{record.root_cause.summary}</p>
                  <p className="mt-0.5 font-mono text-[11px]">
                    {record.root_cause.path ?? "path unavailable"}
                    {record.root_cause.line ? `:${record.root_cause.line}` : ""}
                    {record.root_cause.condition ? ` · ${record.root_cause.condition}` : ""}
                  </p>
                </>
              ) : (
                derivedStatusLabel(record.root_cause_status)
              ),
            )}
            {recordSection(
              "DEPENDENCIES",
              <>
                <p>
                  <span className="text-foreground font-medium">Upstream:</span>{" "}
                  {depLabels(record.dependencies.upstream)}
                </p>
                <p className="mt-1">
                  <span className="text-foreground font-medium">Downstream:</span>{" "}
                  {depLabels(record.dependencies.downstream)}
                </p>
              </>,
            )}
            {recordSection(
              `AFFECTED ITEMS (${record.affected_items.length})`,
              record.affected_items.length ? (
                <ul className="space-y-1">
                  {record.affected_items.slice(0, 20).map((item) => (
                    <li key={item.id}>
                      <span className="font-mono text-[10px] text-primary uppercase">{item.type}</span>{" "}
                      <span className="text-foreground">{item.label}</span>
                      {item.repo_id ? <span> · {item.repo_id}</span> : null}
                    </li>
                  ))}
                  {record.affected_items.length > 20 && (
                    <li>…and {record.affected_items.length - 20} more</li>
                  )}
                </ul>
              ) : (
                derivedStatusLabel("unavailable")
              ),
            )}
            {recordSection(
              "HOW IT WAS SOLVED",
              record.how_it_was_solved ? (
                <>
                  <p className="text-foreground">{record.how_it_was_solved.summary}</p>
                  {record.how_it_was_solved.changed_files.length > 0 && (
                    <p className="mt-0.5 font-mono text-[11px]">
                      {record.how_it_was_solved.changed_files.slice(0, 10).join(", ")}
                    </p>
                  )}
                  <p className="mt-0.5 text-[11px]">
                    {record.fix_commit_sha && (
                      <a
                        href={`https://github.com/${record.repository}/commit/${record.fix_commit_sha}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline"
                      >
                        Fix commit {record.fix_commit_sha.slice(0, 7)}
                      </a>
                    )}
                    {record.how_it_was_solved.fix_pr_url && (
                      <>
                        {" · "}
                        <a href={record.how_it_was_solved.fix_pr_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          PR #{record.how_it_was_solved.fix_pr_number}
                        </a>
                      </>
                    )}
                    {record.resolved_at ? ` · resolved ${record.resolved_at.slice(0, 10)}` : ""}
                  </p>
                </>
              ) : record.is_solved ? (
                derivedStatusLabel(record.how_it_was_solved_status)
              ) : (
                "Not solved yet — this fills in from the real fixing commit when a later run passes."
              ),
            )}
            {recordSection(
              "LOGIC BEHIND FIX",
              record.logic_behind_fix ?? derivedStatusLabel(record.logic_behind_fix_status),
            )}
            {record.evidence_refs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {record.evidence_refs
                  .filter((url) => url.startsWith("http"))
                  .slice(0, 8)
                  .map((url) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="border-border bg-surface-2 hover:border-primary/40 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors"
                    >
                      Evidence <ArrowUpRight className="size-3" />
                    </a>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="animate-rise mx-auto max-w-3xl py-2">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Consequence Memory</h2>
      <p className="text-muted-foreground mt-2 text-sm sm:text-base">
        Pick a lesson. Everything you need fits on one page.
      </p>
      <p className="text-muted-foreground mt-1 max-w-xl text-xs leading-relaxed">
        What your company already paid for. Every lesson came from a reviewed change and a real CI
        or deploy outcome.
      </p>
      {(records.length > 0 || recordsNote) && (
        <section className="mt-5">
          <h3 className="text-sm font-semibold">Incidents — causal chains from real CI runs</h3>
          {recordsNote && <p className="text-muted-foreground mt-1 text-xs">{recordsNote}</p>}
          {!recordsNote && records.length === 0 && (
            <p className="text-muted-foreground mt-1 text-xs">
              No recorded incidents yet. Failing check/workflow runs create a record here
              automatically; a later passing run marks it solved with the real fixing commit.
            </p>
          )}
          <div className="mt-2">{records.map((record) => recordCard(record))}</div>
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



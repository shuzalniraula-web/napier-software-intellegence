import { useEffect, useMemo, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { ConsequencePanel } from "@/components/graph/ConsequencePanel";
import { ConsequencePreview } from "@/components/team/ConsequencePreview";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { fetchOrgCached } from "@/lib/org-cache";
import { clearConsequenceCache, fetchConsequenceCached } from "@/lib/consequence-cache";
import { explainLesson, lessonDisplay } from "@/lib/consequence-explain";
import { contractPathInScope } from "@/lib/contracts";
import type { BoundaryContract } from "@/lib/org-boundary";

type OrgView = {
  units: Array<{ id: string; name: string; leadLogin: string | null }>;
  repoToUnitId: Record<string, string>;
  boundaryContracts: BoundaryContract[];
};

function shortDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value.slice(0, 10) : d.toLocaleDateString();
}

function Eyebrow({ children }: { children: string }) {
  return (
    <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
      {children}
    </p>
  );
}

/** Titles are deterministic per kind, so the client renders them itself. */
const KIND_TITLE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Treat this path as protected",
  "blind-spot": "Our guard was too confident here",
  "over-guard": "Our guard cried wolf here",
  "stable-path": "This path has been stable",
  unproven: "Not enough outcomes yet",
};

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
 * Company consequence memory. Shows what every agent and human has actually
 * paid for, and lets a lead look up any path before a change is made.
 */
export function WorkspaceConsequence({ workspaceId }: Props) {
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [org, setOrg] = useState<OrgView | null>(null);
  const [feedNote, setFeedNote] = useState<string | null>(null);
  const [liveFeed, setLiveFeed] = useState<Record<string, string> | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ConsequenceLesson | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [kindFilter, setKindFilter] = useState("all");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [watchingOpen, setWatchingOpen] = useState(false);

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
          { signal: AbortSignal.timeout(15_000) },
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
        setSelected(null);
      } catch (cause) {
        if (!active) return;
        setLessons([]);
        setLoadError(cause instanceof Error ? cause.message : "Could not load consequence memory.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    // Org context for team impact (fail-soft: sections degrade to plain repo/path).
    fetchOrgCached<OrgView>(workspaceId, async () => {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`);
      return response.ok ? ((await readJsonSafe(response)) as OrgView | null) : null;
    })
      .then((data) => {
        if (active && data) setOrg(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [workspaceId, retryNonce, debouncedQuery, kindFilter]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  if (loading)
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" />
        Reading consequence memory…
      </div>
    );

  if (loadError)
    return (
      <div className="space-y-3 py-10">
        <h2 className="text-sm font-semibold">Consequence Memory</h2>
        <p role="alert" className="text-sm text-rose-300">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => {
            clearConsequenceCache(workspaceId);
            setRetryNonce((n) => n + 1);
          }}
          className="border-border hover:border-primary/40 rounded-lg border px-3 py-2 text-xs font-medium"
        >
          Try again
        </button>
      </div>
    );

  if (!lessons.length && total === 0 && !debouncedQuery && kindFilter === "all")
    return (
      <div className="py-10">
        <h2 className="text-sm font-semibold">Consequence Memory</h2>
        <p className="text-muted-foreground mt-1 text-xs">
          No consequence history yet. Napier learns this from reviewed changes and the real CI or
          deploy outcome that follows. Connect a repository and review a change — the first lesson
          appears here.
        </p>
        {feedNote && (
          <p className="text-muted-foreground mt-3 max-w-xl text-[11px] leading-relaxed">
            {feedNote}
          </p>
        )}
        <div className="mt-8 max-w-xl">
          <ConsequencePreview />
        </div>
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
  // Nothing proven yet: the preview carries the story; the watching rows
  // collapse behind one quiet toggle instead of flooding the first screen.
  // Explicit search/kind intent always shows rows directly.
  const collapseWatching =
    provenCount === 0 && !debouncedQuery && kindFilter === "all" && !watchingOpen;
  const watchingLoaded = lessons.filter((l) => l.resolved === 0).length;
  const visibleLessons = collapseWatching ? lessons.filter((l) => l.resolved > 0) : lessons;

  const clipCode = (code: string) => {
    const lines = code.split("\n");
    return lines.length > 14 ? [...lines.slice(0, 14), "…"].join("\n") : code;
  };

  /** One quiet row for a lesson with no checked outcomes — path + one sentence. */
  const watchingRow = (lesson: ConsequenceLesson) => (
    <li key={lesson.id}>
      <button
        type="button"
        onClick={() => setSelected(lesson)}
        className="hover:bg-surface-2 w-full px-1 py-3.5 text-left transition-colors"
      >
        <p className="text-foreground text-[13px] font-medium">
          {lesson.path ?? lesson.repository}
          {lesson.path && (
            <span className="text-muted-foreground ml-2 font-mono text-[11px] font-normal">
              {lesson.repository}
            </span>
          )}
        </p>
        <p className="text-muted-foreground mt-1 max-w-xl text-xs leading-relaxed">
          {lessonDisplay(lesson).summary}
        </p>
      </button>
    </li>
  );

  /** Full row for a lesson with checked outcomes. */
  const provenRow = (lesson: ConsequenceLesson) => (
    <li key={lesson.id} className="animate-rise">
      <button
        type="button"
        onClick={() => setSelected(lesson)}
        className="hover:bg-surface-2 w-full px-1 py-5 text-left transition-colors"
      >
        <div className="flex flex-wrap items-baseline gap-x-2.5">
          <span className="text-foreground text-[13px] font-medium">
            {KIND_TITLE[lesson.kind] ?? lesson.title}
          </span>
          <span className="text-muted-foreground font-mono text-[11px]">
            {lesson.repository}
            {lesson.path ? ` · ${lesson.path}` : ""}
          </span>
        </div>
        <p className="text-muted-foreground mt-1.5 max-w-xl text-xs leading-relaxed">
          {lessonDisplay(lesson).summary}
        </p>
      </button>
    </li>
  );

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: "25", offset: String(lessons.length) });
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (kindFilter !== "all") params.set("kind", kindFilter);
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?${params}`,
        { signal: AbortSignal.timeout(15_000) },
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

  return (
    <div className="space-y-5">
      <p className="text-muted-foreground max-w-xl text-[13px] leading-relaxed">
        What your company already paid for. Every lesson came from a reviewed change and a real CI
        or deploy outcome.
      </p>
      {lessons.length > 0 && (
        <p className="text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
          Live runtime · {totalReviews} reviewed · {totalOutcomes} outcomes joined · {provenCount}{" "}
          proven
          {liveRegistered > 0
            ? ` · feed on ${liveRegistered} repo${liveRegistered === 1 ? "" : "s"}`
            : ""}
        </p>
      )}
      {provenCount < 3 && <ConsequencePreview />}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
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
            className={`text-[11px] transition-colors ${
              kindFilter === id
                ? "text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="relative max-w-md">
        <Search className="text-muted-foreground pointer-events-none absolute top-2 left-0.5 size-3.5" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter lessons"
          className="border-border/60 focus-visible:border-primary/70 w-full border-b bg-transparent py-1.5 pr-3 pl-6 text-xs outline-none transition-colors"
        />
      </div>

      {selected ? (
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="text-muted-foreground hover:text-foreground text-xs"
          >
            ← All lessons
          </button>
          <div className="space-y-1">
            <p className="font-mono text-[11px] text-muted-foreground">
              {selected.repository}
              {selected.path ? ` · ${selected.path}` : ""}
            </p>
            <ConsequencePanel lesson={selected} />
          </div>

          {(() => {
            const explain = explainLesson(selected);
            const unitName = (id: string) => org?.units.find((u) => u.id === id)?.name ?? id;
            const ownerUnitId = org?.repoToUnitId[selected.repository];
            const ownerUnit = org?.units.find((u) => u.id === ownerUnitId);
            const publicForPath = (org?.boundaryContracts ?? []).filter(
              (c) =>
                c.visibility === "public" &&
                c.owner === selected.repository &&
                c.path &&
                selected.path &&
                contractPathInScope(c.path, [selected.path]),
            );
            const externalUnits = [
              ...new Set(publicForPath.flatMap((c) => c.externalConsumers.map((x) => x.unitId))),
            ].filter((u) => u !== ownerUnitId);
            const history: Array<[string, string]> = [
              ["Changes reviewed", String(selected.reviews)],
              ["Outcomes checked in CI", String(selected.resolved)],
              ["Broke", String(selected.breaks)],
              ["Caught before merge", String(selected.caught)],
              ["Missed (broke in CI)", String(selected.misses)],
              ["False alarms", String(selected.falseAlarms)],
            ];
            return (
              <>
                <section className="space-y-1.5">
                  <Eyebrow>What happened</Eyebrow>
                  <p className="max-w-2xl text-[13px] leading-relaxed">{explain.what}</p>
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>Impact on the team</Eyebrow>
                  {publicForPath.length > 0 ? (
                    <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                      This path is a public contract ({publicForPath.map((c) => c.name).join(", ")}
                      ). Other pods consume it:{" "}
                      {externalUnits.map(unitName).join(", ") || "its own pod"}. A break here does
                      not stay local — it reaches those pods.
                    </p>
                  ) : (
                    <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                      No public contract is recorded for this exact path in stored analysis, so the
                      impact stays inside {ownerUnit?.name ?? selected.repository} unless a consumer
                      outside it imports this code.
                    </p>
                  )}
                  {ownerUnit && (
                    <p className="text-muted-foreground text-[11px]">
                      Owning pod: {ownerUnit.name}
                      {ownerUnit.leadLogin ? ` · lead @${ownerUnit.leadLogin}` : ""}
                    </p>
                  )}
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>The history, in numbers</Eyebrow>
                  <div className="grid max-w-2xl grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
                    {history.map(([label, value]) => (
                      <p key={label} className="text-[11px]">
                        <span className="text-muted-foreground">{label}: </span>
                        <span className="font-mono font-medium">{value}</span>
                      </p>
                    ))}
                  </div>
                  <p className="text-muted-foreground text-[10px]">
                    First seen {shortDate(selected.firstAt)} · most recent{" "}
                    {shortDate(selected.lastAt)} · break rate {selected.breakRatePercent}% vs{" "}
                    {Math.round(selected.baseRate * 100)}% company baseline ({selected.lift}×)
                  </p>
                  {selected.evidenceRefs.length > 0 && (
                    <p className="text-muted-foreground font-mono text-[10px] leading-relaxed">
                      Evidence: {selected.evidenceRefs.join(" · ")}
                    </p>
                  )}
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>How it was handled</Eyebrow>
                  <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                    {explain.handled}
                  </p>
                </section>

                {(() => {
                  const fix = lessonDisplay(selected).fix;
                  if (!fix || (!fix.before && !fix.after)) return null;
                  return (
                    <section className="space-y-2.5">
                      <Eyebrow>The prepared fix</Eyebrow>
                      {fix.patternName && (
                        <p className="text-muted-foreground text-[12px]">
                          Pattern “{fix.patternName}”
                          {fix.filePath ? (
                            <>
                              {" "}
                              in <span className="font-mono">{fix.filePath}</span>
                            </>
                          ) : (
                            ""
                          )}
                          .
                        </p>
                      )}
                      {fix.before && (
                        <div className="space-y-1">
                          <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                            Before
                          </p>
                          <pre className="text-muted-foreground max-w-2xl overflow-x-auto font-mono text-[11px] leading-relaxed">
                            {clipCode(fix.before)}
                          </pre>
                        </div>
                      )}
                      {fix.after && (
                        <div className="space-y-1">
                          <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                            After
                          </p>
                          <pre className="text-foreground max-w-2xl overflow-x-auto font-mono text-[11px] leading-relaxed">
                            {clipCode(fix.after)}
                          </pre>
                        </div>
                      )}
                    </section>
                  );
                })()}
              </>
            );
          })()}
        </div>
      ) : (
        <div>
          <ul className="animate-rise divide-border divide-y">
            {visibleLessons.map((lesson) =>
              lesson.resolved > 0 ? provenRow(lesson) : watchingRow(lesson),
            )}
          </ul>
          {collapseWatching && watchingLoaded > 0 && (
            <button
              type="button"
              onClick={() => setWatchingOpen(true)}
              className="border-border/60 flex w-full items-center justify-between gap-4 border-t px-1 py-4 text-left"
            >
              <span className="text-muted-foreground text-xs">
                {watchingLoaded} being watched — outcomes pending
              </span>
              <span className="text-muted-foreground shrink-0 text-xs">Show</span>
            </button>
          )}
          {lessons.length === 0 && (
            <p className="text-muted-foreground py-6 text-center text-xs">
              {debouncedQuery || kindFilter !== "all"
                ? "Nothing matches that filter."
                : "No lessons match yet."}
            </p>
          )}
          {total !== null && lessons.length > 0 && (
            <div className="border-border/60 flex items-center justify-between gap-4 border-t pt-4">
              <p className="text-muted-foreground text-[11px]">
                Showing {lessons.length} of {total}
              </p>
              {hasMore && (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="border-border hover:border-primary/40 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  {loadingMore ? "Loading…" : "Show more"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

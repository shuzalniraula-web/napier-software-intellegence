import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { bucketFor } from "@/lib/industry-memory";
import {
  contributeIndustryPriors,
  industryLayerHealth,
  industryPriorFor,
  topIndustryPriors,
} from "@/lib/industry-memory.server";
import {
  buildConsequenceLessons,
  consequenceSummary,
  forecastConsequence,
  pageLessons,
  type ConsequenceForecast,
  type ConsequenceLesson,
  type LessonPageQuery,
} from "@/lib/neural-consequence";
import {
  joinOutcomes,
  outcomeBreak,
  type LedgerEntry,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import { wilsonInterval } from "@/lib/consequence-calibration";
import type { HealthSignal } from "@/lib/part-health";

/**
 * The Neural Consequence Layer server side.
 *
 * Reads the real review/outcome stream, derives lessons, persists them, and
 * serves a forecast for any path so every human and every agent starts from
 * the same consequence history.
 */

const WINDOW_MS = 90 * 24 * 3_600_000;

/**
 * False once the consequence memory table is known to be missing, so the
 * Worker stops querying it and derives lessons from the raw ledger instead.
 * The layer keeps working before the migration is applied.
 */
let memoryTableAvailable = true;

/** Only a missing table disables the store. A transient error must not. */
export function tableMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /could not find the table|does not exist/i.test(error.message ?? "")
  );
}

type ActivationRow = {
  event: string;
  props: Record<string, unknown>;
  created_at: string;
  session_id?: string | null;
  workspace_id?: string | null;
  github_user_id?: string | null;
};

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

type EventsPage = {
  data: ActivationRow[] | null;
  error: { message: string; code?: string } | null;
};

type EventsBuilder = {
  gte(column: string, value: string): EventsBuilder;
  in(column: string, values: string[]): EventsBuilder;
  eq(column: string, value: string): EventsBuilder;
  or(filters: string): EventsBuilder;
  order(column: string, options: { ascending: boolean }): EventsBuilder;
  limit(count: number): Promise<EventsPage>;
  range(from: number, to: number): Promise<EventsPage>;
};

type LedgerClient = {
  from(name: string): {
    select(columns: string): EventsBuilder;
  };
};

function eventsQuery() {
  const client = supabaseAdmin as unknown as LedgerClient;
  return client
    .from("nykst_activation_events")
    .select("event, props, created_at, session_id, workspace_id, github_user_id");
}

/**
 * PostgREST caps any single response at 1,000 rows (server-side max-rows),
 * regardless of .limit(5000) — that silent truncation is why CI outcomes
 * read exactly "1000" while resolutions stayed 0 (older predictions were
 * cut off). Always page with .range() until a short page arrives.
 */
const EVENTS_PAGE_SIZE = 1000;
const EVENTS_MAX_PAGES = 20;

async function fetchAllEventPages(build: () => EventsBuilder): Promise<EventsPage> {
  const all: ActivationRow[] = [];
  for (let page = 0; page < EVENTS_MAX_PAGES; page++) {
    const res = await build().range(page * EVENTS_PAGE_SIZE, page * EVENTS_PAGE_SIZE + EVENTS_PAGE_SIZE - 1);
    if (res.error) {
      if (page === 0) return { data: null, error: res.error };
      console.error("[consequence] ledger page read failed, using partial pages", res.error.message);
      break;
    }
    const rows = res.data ?? [];
    all.push(...rows);
    if (rows.length < EVENTS_PAGE_SIZE) break;
  }
  return { data: all, error: null };
}

/**
 * Global newest-first read. Retained only as the fallback when the
 * workspace-scoped read errors — as a primary read its 5,000-row cap is
 * shared by every workspace on the deployment, so a busy table starves
 * any one workspace's events out of the window entirely.
 */
async function loadEvents(since: string): Promise<EventsPage> {
  return fetchAllEventPages(() =>
    eventsQuery()
      .gte("created_at", since)
      .in("event", ["change_reviewed", "change_outcome"])
      .order("created_at", { ascending: false }),
  );
}

const REPOSITORY_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * One workspace's ledger events (chronological) plus its linked
 * repositories, read with the 5,000-row cap applied *inside* the
 * workspace instead of globally. Gate/webhook rows carry no
 * `workspace_id` (their workspace is implied by the repository), so the
 * scope is: rows stamped for this workspace, OR rows whose repository is
 * linked to it. Any scoped-read failure falls back to the global read
 * above (still repo-filtered by callers) rather than failing the tab.
 */
export async function loadWorkspaceActivationEvents(
  workspaceId: string,
  since: string,
): Promise<{ rows: ActivationRow[]; repositories: Set<string>; error: EventsPage["error"] }> {
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("repository_full_name")
    .eq("workspace_id", workspaceId)
    .limit(200);
  if (links.error) {
    // Visible in worker logs: a failed links read scopes the ledger to
    // nothing, which reads to users as "memory lost everything".
    console.error("[consequence] repository links read failed", links.error.message);
  }
  const repositories = new Set(
    (links.data ?? []).map((row) => String(row.repository_full_name ?? "")).filter(Boolean),
  );
  const safeRepos = [...repositories].filter((name) => REPOSITORY_NAME.test(name));

  const fallback = async (): Promise<EventsPage> => {
    const page = await loadEvents(since).catch(() => ({
      data: null,
      error: { message: "global ledger read failed" },
    }));
    return page;
  };

  let page: EventsPage;
  try {
    page = await fetchAllEventPages(() => {
      const base = eventsQuery().gte("created_at", since);
      const scoped = safeRepos.length
        ? base.or(
            `workspace_id.eq.${workspaceId},props->>repository.in.(${safeRepos.join(",")})`,
          )
        : base.eq("workspace_id", workspaceId);
      return scoped
        .in("event", ["change_reviewed", "change_outcome"])
        .order("created_at", { ascending: false });
    });
  } catch (cause) {
    console.error(
      "[consequence] scoped ledger read failed, falling back to global read",
      cause instanceof Error ? cause.message : "unknown error",
    );
    page = await fallback();
    return { rows: (page.data ?? []).slice().reverse(), repositories, error: page.error };
  }
  if (page.error) {
    console.error(
      "[consequence] scoped ledger read failed, falling back to global read",
      page.error.message,
    );
    const globalPage = await fallback();
    return {
      rows: (globalPage.data ?? []).slice().reverse(),
      repositories,
      error: globalPage.error,
    };
  }
  // Restore chronological order (the scoped read is newest-first).
  return { rows: (page.data ?? []).slice().reverse(), repositories, error: null };
}

/**
 * One repository's ledger events, tenant-scoped for the caller: rows for
 * this repo stamped with the caller's GitHub id, rows with no user stamp
 * (PR-gate/webhook rows are repo-scoped evidence, included only after the
 * caller passed the repo-access check), or rows stamped for one of the
 * caller's workspaces. Paginated (PostgREST 1,000-row page cap) and
 * strictly repo-filtered before any rollup — no cross-tenant rows.
 */
export async function loadRepoActivationEvents(opts: {
  repository: string;
  userId: string;
  workspaceIds: string[];
  since: string;
}): Promise<ActivationRow[]> {
  const repository = opts.repository.trim();
  if (!REPOSITORY_NAME.test(repository)) return [];
  const page = await fetchAllEventPages(() =>
    eventsQuery()
      .gte("created_at", opts.since)
      .or(`props->>repository.eq.${repository}`)
      .in("event", ["change_reviewed", "change_outcome"])
      .order("created_at", { ascending: false }),
  ).catch(() => ({ data: [] as ActivationRow[] | null, error: { message: "repo ledger read failed" } }));
  const rows = page.data ?? [];
  const wanted = repository.toLowerCase();
  return rows
    .filter((row) => {
      const repo = object(row.props)["repository"];
      if (typeof repo !== "string" || repo.toLowerCase() !== wanted) return false;
      const uid = row.github_user_id ? String(row.github_user_id) : null;
      if (uid === opts.userId || uid === null) return true;
      return Boolean(row.workspace_id && opts.workspaceIds.includes(String(row.workspace_id)));
    })
    .reverse();
}

/** Reads the workspace's real review/outcome stream. */
export async function loadConsequenceLedger(workspaceId: string): Promise<LedgerEntry[]> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { rows: chronological, repositories, error } = await loadWorkspaceActivationEvents(
    workspaceId,
    since,
  );
  if (error) {
    console.error("[consequence] ledger events read failed", error.message);
    return [];
  }
  const scoped = chronological.filter((row) => {
    const repository = object(row.props)["repository"];
    return typeof repository !== "string" || !repository || repositories.has(repository);
  });

  const predictions = scoped
    .filter((row) => row.event === "change_reviewed")
    .map((row) => {
      const props = object(row.props);
      return {
        at: row.created_at,
        props: {
          ...(props as unknown as PredictionProps),
          ...(Array.isArray(props["paths"]) ? { paths: asPaths(props["paths"]) } : {}),
        } as PredictionProps & { paths?: string[] },
        sessionId: row.session_id ?? null,
      };
    });
  const outcomes = scoped
    .filter((row) => row.event === "change_outcome")
    .map((row) => {
      const props = object(row.props);
      return {
        at: row.created_at,
        props: {
          ...(props as unknown as OutcomeProps),
          paths: asPaths(props["paths"]),
        },
        sessionId: row.session_id ?? null,
      };
    });

  const joined = joinOutcomes(predictions, outcomes);
  return joined;
}

/** Derives lessons from the ledger, using health signals as supporting evidence. */
export async function loadConsequenceLessons(workspaceId: string): Promise<ConsequenceLesson[]> {
  const entries = await loadConsequenceLedger(workspaceId);
  return buildConsequenceLessons(entries);
}

/** Persists lessons so the memory survives restarts and is shared by every tool. */
export async function persistConsequenceLessons(
  workspaceId: string,
  lessons: ConsequenceLesson[],
): Promise<number> {
  if (!lessons.length) return 0;
  const now = new Date().toISOString();
  const rows = lessons.map((lesson) => ({
    id: `${workspaceId}:${lesson.id}`,
    workspace_id: workspaceId,
    repository: lesson.repository,
    path: lesson.path,
    kind: lesson.kind,
    title: lesson.title,
    lesson: lesson.lesson,
    confidence: lesson.confidence,
    reviews: lesson.reviews,
    resolved: lesson.resolved,
    breaks: lesson.breaks,
    caught: lesson.caught,
    misses: lesson.misses,
    false_alarms: lesson.falseAlarms,
    break_rate: lesson.breakRate,
    base_rate: lesson.baseRate,
    lift: lesson.lift,
    risk_multiplier: lesson.riskMultiplier,
    first_at: lesson.firstAt,
    last_at: lesson.lastAt,
    evidence_refs: lesson.evidenceRefs,
    created_at: now,
    updated_at: now,
  }));
  try {
    const { error } = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          upsert(
            values: Record<string, unknown>[],
            options: { onConflict: string },
          ): Promise<{ error: { message: string } | null }>;
        };
      }
    )
      .from("nykst_consequence_memory")
      .upsert(rows, { onConflict: "id" });
    if (error) {
      console.error("[consequence-memory] upsert failed", error.message);
      return 0;
    }
    return rows.length;
  } catch {
    // The layer still works in-memory when the migration is not applied yet.
    return 0;
  }
}

const STORED_COLUMNS =
  "id, repository, path, kind, title, lesson, confidence, reviews, resolved, breaks, caught, misses, false_alarms, break_rate, base_rate, lift, risk_multiplier, first_at, last_at, evidence_refs";

function storedNum(value: unknown) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function storedRowToLesson(row: Record<string, unknown>): ConsequenceLesson {
  const resolved = storedNum(row["resolved"]);
  const breaks = storedNum(row["breaks"]);
  const caught = storedNum(row["caught"]);
  const misses = storedNum(row["misses"]);
  const falseAlarms = storedNum(row["false_alarms"]);
  return {
    id: String(row["id"]).slice(String(row["id"]).indexOf(":") + 1) || String(row["id"]),
    repository: String(row["repository"]),
    path: typeof row["path"] === "string" ? row["path"] : null,
    kind: row["kind"] as ConsequenceLesson["kind"],
    title: String(row["title"]),
    lesson: String(row["lesson"]),
    confidence: storedNum(row["confidence"]),
    reviews: storedNum(row["reviews"]),
    resolved,
    breaks,
    caught,
    misses,
    falseAlarms,
    breakRate: storedNum(row["break_rate"]),
    breakRatePercent: Math.round(storedNum(row["break_rate"]) * 100),
    baseRate: storedNum(row["base_rate"]),
    lift: storedNum(row["lift"]) || 1,
    riskMultiplier: storedNum(row["risk_multiplier"]) || 1,
    firstAt: String(row["first_at"] ?? row["last_at"] ?? ""),
    lastAt: String(row["last_at"] ?? ""),
    evidenceRefs: Array.isArray(row["evidence_refs"]) ? (row["evidence_refs"] as string[]) : [],
    // The durable row stores counts, not per-entry verdicts, so accuracy and
    // Brier cannot be recomputed from it. Those stay null rather than being
    // reconstructed from the very numbers they are supposed to check.
    calibration: {
      resolved,
      breaks,
      accuracy: null,
      precision: caught + falseAlarms > 0 ? caught / (caught + falseAlarms) : null,
      recall: breaks > 0 ? caught / breaks : null,
      brier: null,
      gateRightPercent: breaks + falseAlarms > 0 ? (caught / (breaks + falseAlarms)) * 100 : null,
      misses,
      falseAlarms,
      breakRate: resolved > 0 ? wilsonInterval(breaks, resolved) : null,
      attribution: { exact: 0, causal: 0, repository: 0 },
    },
  } as ConsequenceLesson;
}

/** Reads persisted lessons; falls back to deriving them from the raw ledger. */
export async function loadStoredLessons(workspaceId: string): Promise<ConsequenceLesson[]> {
  if (!memoryTableAvailable) return loadConsequenceLessons(workspaceId);
  try {
    const { data, error } = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          select(columns: string): {
            eq(
              column: string,
              value: string,
            ): {
              order(
                column: string,
                options: { ascending: boolean },
              ): {
                limit(count: number): Promise<{
                  data: Array<Record<string, unknown>> | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
        };
      }
    )
      .from("nykst_consequence_memory")
      .select(STORED_COLUMNS)
      .eq("workspace_id", workspaceId)
      .order("last_at", { ascending: false })
      .limit(500);
    if (error || !data?.length) {
      if (tableMissing(error)) memoryTableAvailable = false;
      return loadConsequenceLessons(workspaceId);
    }
    return data.map(storedRowToLesson);
  } catch {
    return loadConsequenceLessons(workspaceId);
  }
}

/**
 * One page of stored lessons for the tab: server-side search/kind filters
 * and range paging, proven-first order — the same semantics `pageLessons`
 * applies to the derivation fallback, so both paths answer identically.
 * At thousands of lessons the tab loads a page, not the whole memory.
 */
export async function loadStoredLessonsPage(
  workspaceId: string,
  query: LessonPageQuery,
): Promise<{ page: ConsequenceLesson[]; total: number; hasMore: boolean }> {
  const derived = async () => pageLessons(await loadConsequenceLessons(workspaceId), query);
  if (!memoryTableAvailable) return derived();
  try {
    type PageResult = Promise<{
      data: Array<Record<string, unknown>> | null;
      error: { message: string; code?: string } | null;
      count: number | null;
    }>;
    type PageBuilder = PageResult & {
      eq(column: string, value: unknown): PageBuilder;
      neq(column: string, value: unknown): PageBuilder;
      or(filters: string): PageBuilder;
      order(column: string, options: { ascending: boolean }): PageBuilder;
      range(from: number, to: number): PageBuilder;
    };
    const client = supabaseAdmin as unknown as {
      from(name: string): {
        select(columns: string, options?: { count: string }): PageBuilder;
      };
    };
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit) || 25));
    const offset = Math.max(0, Math.floor(query.offset) || 0);
    let builder = client
      .from("nykst_consequence_memory")
      .select(STORED_COLUMNS, { count: "exact" })
      .eq("workspace_id", workspaceId);
    const kind = (query.kind ?? "").trim();
    if (kind === "proven") builder = builder.neq("kind", "unproven");
    else if (kind === "watching") builder = builder.eq("kind", "unproven");
    else if (kind && kind !== "all") builder = builder.eq("kind", kind);
    // Search needle: strip PostgREST or-filter metacharacters and spaces so
    // user input can never break out of the filter grammar.
    const needle = (query.q ?? "")
      .replace(/[%_,()*\s\\]/g, "")
      .trim()
      .slice(0, 80);
    if (needle)
      builder = builder.or(
        `path.ilike.%${needle}%,repository.ilike.%${needle}%,title.ilike.%${needle}%`,
      );
    const { data, error, count } = await builder
      .order("resolved", { ascending: false })
      .order("last_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) {
      if (tableMissing(error)) memoryTableAvailable = false;
      return derived();
    }
    if (!data?.length && !count) return derived();
    const total = count ?? 0;
    return {
      page: (data ?? []).map(storedRowToLesson),
      total,
      hasMore: offset + limit < total,
    };
  } catch {
    return derived();
  }
}

/**
 * One lesson by id — stored row first (exact id), then the stored list,
 * then ledger derivation. The dedicated lesson page's single lookup;
 * returns null when the lesson genuinely does not exist.
 */
export async function loadStoredLessonById(
  workspaceId: string,
  lessonId: string,
): Promise<ConsequenceLesson | null> {
  if (memoryTableAvailable) {
    try {
      const client = supabaseAdmin as unknown as {
        from(name: string): {
          select(columns: string): {
            eq(
              column: string,
              value: unknown,
            ): {
              eq(
                column: string,
                value: unknown,
              ): Promise<{
                data: Record<string, unknown> | null;
                error: { message: string; code?: string } | null;
              }>;
            };
          };
        };
      };
      const { data, error } = await client
        .from("nykst_consequence_memory")
        .select(STORED_COLUMNS)
        .eq("workspace_id", workspaceId)
        .eq("id", `${workspaceId}:${lessonId}`);
      if (!error && data) return storedRowToLesson(data);
      if (error && tableMissing(error)) memoryTableAvailable = false;
    } catch {
      // Fall through to the scans below.
    }
  }
  const stored = await loadStoredLessons(workspaceId).catch(() => [] as ConsequenceLesson[]);
  const hit = stored.find((l) => l.id === lessonId);
  if (hit) return hit;
  const derived = await loadConsequenceLessons(workspaceId).catch(() => [] as ConsequenceLesson[]);
  return derived.find((l) => l.id === lessonId) ?? null;
}

/** The single question every caller asks: what does history say about this path? */
export async function consequenceForecast(
  workspaceId: string,
  repository: string,
  path: string,
): Promise<ConsequenceForecast> {
  const lessons = await loadStoredLessons(workspaceId);
  const forecast = forecastConsequence(lessons, repository, path);
  // The industry layer speaks only when the company has nothing to say.
  if (forecast.matched) return forecast;
  const prior = await industryPriorFor(bucketFor(path, "unproven")).catch(() => null);
  const protectedPrior =
    prior ?? (await industryPriorFor(bucketFor(path, "protected-path")).catch(() => null));
  const blended = protectedPrior ?? prior;
  if (!blended) return forecast;
  return {
    ...forecast,
    industry: {
      headline: blended.headline,
      detail: blended.detail,
      breakRatePercent: blended.breakRatePercent,
      catchRatePercent: blended.catchRatePercent,
      samples: blended.samples,
      outcomes: blended.outcomes,
      companies: blended.companies,
    },
  };
}

/**
 * Everything the Report tab needs that the lesson list alone can't say:
 * how the evidence was attributed, what is still unanswered, and what the
 * industry layer says next to it.
 */
type ReportResult = Awaited<ReturnType<typeof consequenceReportInner>>;

// Same 60s memo discipline as the overview: the Scorecard tab and the
// consequence route ask for this on every mount.
const reportCache = new Map<string, { at: number; promise: Promise<ReportResult> }>();

export async function consequenceReport(workspaceId: string): Promise<ReportResult> {
  const hit = reportCache.get(workspaceId);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = consequenceReportInner(workspaceId).catch((cause) => {
    reportCache.delete(workspaceId);
    throw cause;
  });
  reportCache.set(workspaceId, { at: Date.now(), promise });
  return promise;
}

async function consequenceReportInner(workspaceId: string) {
  const [overview, industryModule, industry, ledger] = await Promise.all([
    consequenceOverview(workspaceId),
    import("@/lib/industry-memory.server"),
    import("@/lib/industry-memory.server").then((mod) => mod.topIndustryPriors(8)),
    loadConsequenceLedger(workspaceId).catch(() => []),
  ]);
  // industryLayerHealth is an async function, so its result has to be awaited
  // before `.available` means anything. Destructuring the function and reading a
  // property off it always produced undefined, which silently reported the
  // industry layer as unavailable no matter how much data it held.
  const industryHealth = await industryModule.industryLayerHealth();
  const resolved = ledger.filter((entry) => outcomeBreak(entry.outcome) !== null);
  const attribution = {
    exact: ledger.filter((entry) => entry.attribution === "exact").length,
    causal: ledger.filter((entry) => entry.attribution === "path").length,
    repository: ledger.filter((entry) => entry.attribution === "repository").length,
  };
  const outstanding = ledger.filter((entry) => entry.outcome === null).length;
  const verdicts = ledger
    .filter((entry) => entry.prediction.ref)
    .slice(-12)
    .reverse()
    .map((entry) => ({
      ref: String(entry.prediction.ref ?? "").slice(0, 7),
      path: entry.prediction.path ?? null,
      verdict: entry.prediction.verdict ?? "clear",
      at: entry.at,
      outcome: outcomeBreak(entry.outcome),
      attribution: entry.attribution,
    }));
  // Median measured verdict latency across gated PRs that recorded it —
  // the speed claim, computed from timestamps Napier actually measured.
  const latencies = ledger
    .map((entry) => entry.prediction.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const verdictLatency = {
    medianMs: latencies.length ? latencies[Math.floor(latencies.length / 2)]! : null,
    samples: latencies.length,
  };
  return {
    lessons: overview.lessons,
    summary: {
      ...overview.summary,
      verifiedOutcomes: overview.summary.outcomesExplained,
    },
    calibration: overview.summary.calibration,
    attribution,
    outstanding,
    verdicts,
    verdictLatency,
    industry,
    industryAvailable: industryHealth.available && Boolean(industry.length),
    generatedAt: overview.generatedAt,
  };
}

type OverviewResult = {
  lessons: ConsequenceLesson[];
  summary: ReturnType<typeof consequenceSummary>;
  generatedAt: string;
};

// Per-isolate 60s memo: the overview is requested by the consequence route
// AND again inside consequenceReport, plus the org route — one ledger read
// per workspace per minute instead of three. Cleared when refresh writes.
const overviewCache = new Map<string, { at: number; promise: Promise<OverviewResult> }>();

async function consequenceOverviewInner(workspaceId: string): Promise<OverviewResult> {
  const lessons = await loadStoredLessons(workspaceId);
  const summary = consequenceSummary(lessons);
  return { lessons, summary, generatedAt: new Date().toISOString() };
}

/** Company-level view of what the layer has learned. */
export async function consequenceOverview(workspaceId: string): Promise<OverviewResult> {
  const hit = overviewCache.get(workspaceId);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = consequenceOverviewInner(workspaceId).catch((cause) => {
    overviewCache.delete(workspaceId);
    throw cause;
  });
  overviewCache.set(workspaceId, { at: Date.now(), promise });
  return promise;
}

/**
 * Predictions on this path whose real CI outcome never arrived. This is the
 * honest debt list: changes someone proposed that nobody has verified. It is
 * returned with every gate verdict so no agent treats an unverified path as
 * a proven one.
 */
export async function consequenceOutstanding(
  workspaceId: string,
  repository: string,
  path: string,
): Promise<{ pending: number; oldestAt: string | null }> {
  const entries = await loadConsequenceLedger(workspaceId);
  const pending = entries.filter((entry) => {
    if (entry.outcome) return false;
    const prediction = entry.prediction;
    if (prediction.repository && prediction.repository !== repository) return false;
    if (!prediction.path) return true;
    const target = prediction.path.replace(/\/+$/, "");
    return path === target || path.startsWith(`${target}/`);
  });
  return { pending: pending.length, oldestAt: pending[0]?.at ?? null };
}

/** Recomputes and stores lessons after a real outcome arrives. */
export async function refreshConsequenceMemory(repository: string): Promise<number> {
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("workspace_id")
    .eq("repository_full_name", repository)
    .limit(200);
  const workspaceIds = [...new Set((links.data ?? []).map((row) => String(row.workspace_id)))];
  let stored = 0;
  for (const workspaceId of workspaceIds) {
    try {
      const lessons = await loadConsequenceLessons(workspaceId);
      stored += await persistConsequenceLessons(workspaceId, lessons);
      overviewCache.delete(workspaceId);
      reportCache.delete(workspaceId);
    } catch {
      // Learning must never break the webhook that delivered the outcome.
    }
  }
  return stored;
}

/**
 * The industry layer's contribution: the workspace's lessons are merged into
 * the shared anonymous table. Called after a real outcome so every company's
 * new evidence makes the benchmark better for all the others.
 */
export async function contributeIndustryMemory(repository: string): Promise<number> {
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("workspace_id")
    .eq("repository_full_name", repository)
    .limit(200);
  const workspaceIds = [...new Set((links.data ?? []).map((row) => String(row.workspace_id)))];
  let contributed = 0;
  for (const workspaceId of workspaceIds) {
    try {
      contributed += await contributeIndustryPriors(workspaceId);
    } catch {
      // A failed contribution is silent: the company's own product never changes.
    }
  }
  return contributed;
}

export type ConsequenceHealthSignal = HealthSignal;

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import { joinOutcomes, outcomeBreak } from "@/lib/consequence-ledger";

/**
 * "It measurably gets safer every week."
 *
 * This module turns stored events into a week-by-week measurement of the only
 * thing that matters: how often a change broke something after Napier checked
 * it. No target lines, no projections — the measured rate, with the number of
 * outcomes behind it so a thin week is visibly thin rather than flattering.
 */

export type TrendWeek = {
  weekStart: string;
  checked: number;
  outcomes: number;
  resolved: number;
  breaks: number;
  /** null when too few resolved outcomes to say anything honest */
  breakRate: number | null;
  thin: boolean;
};

export type SafetyTrend = {
  repository: string;
  weeks: TrendWeek[];
  firstWeekRate: number | null;
  latestWeekRate: number | null;
  /** percentage-point change, positive means safer */
  improvement: number | null;
  saferWeeks: number;
  totalResolved: number;
  totalBreaks: number;
  lessonsNow: number;
  loopFirings: number;
  /** outcomes that matched a change only by repository — not causal evidence */
  unattributed: number;
  /** every resolved lesson is a repeat failure the company can no longer make silently */
  impossibleToRepeat: Array<{ path: string | null; lesson: string; breaks: number; resolved: number }>;
  honest: string;
};

type EventRow = { event: string; props: Record<string, unknown>; created_at: string };

const WEEK_MS = 7 * 86_400_000;
const WEEKS = 12;

function startOfWeek(at: number) {
  const date = new Date(at);
  const day = (date.getUTCDay() + 6) % 7; // Monday as the first day
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
}

/** Plain words for the outcomes that are deliberately not counted. */
function excludedNote(unattributed: number) {
  if (unattributed === 0) return "";
  return ` ${unattributed === 1 ? "One repo-wide outcome is" : `${unattributed} repo-wide outcomes are`} excluded, because a whole-repository failure does not describe one file.`;
}

export async function loadSafetyTrend(repository: string): Promise<SafetyTrend> {
  const client = supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): any;
        order(column: string, options: { ascending: boolean }): { limit(count: number): any };
      };
    };
  };

  const { data } = await client
    .from("nykst_activation_events")
    .select("event, props, created_at")
    .order("created_at", { ascending: false })
    .limit(2_000);

  const rows = ((data ?? []) as EventRow[]).filter((row) =>
    repository ? String(row.props["repository"] ?? "") === repository : true,
  );
  const now = Date.now();
  const cutoff = now - WEEKS * WEEK_MS;
  const inWindow = rows.filter((row) => Date.parse(row.created_at) >= cutoff);

  const predictions = inWindow
    .filter((row) => row.event === "change_reviewed")
    .map((row) => ({
      at: row.created_at,
      props: {
        repository: String(row.props["repository"] ?? ""),
        path: (row.props["path"] as string | undefined) ?? undefined,
        ref: (row.props["ref"] as string | undefined) ?? undefined,
        verdict: "clear" as const,
        score: 0,
      },
    }));
  const outcomes = inWindow
    .filter((row) => row.event === "change_outcome")
    .map((row) => ({
      at: row.created_at,
      props: {
        repository: String(row.props["repository"] ?? ""),
        eventType: String(row.props["eventType"] ?? ""),
        severity: String(row.props["severity"] ?? ""),
        summary: String(row.props["summary"] ?? ""),
        ref: (row.props["ref"] as string | null) ?? undefined,
        paths: Array.isArray(row.props["paths"]) ? (row.props["paths"] as string[]) : [],
      },
    }));
  const joined = joinOutcomes(predictions, outcomes);

  // Bucket by the week the real outcome arrived — that is when the truth was
  // learned, so it is the honest place to measure it.
  const buckets = new Map<number, { checked: number; outcomes: number; resolved: number; breaks: number }>();
  let unattributed = 0;
  for (let index = 0; index < WEEKS; index += 1) {
    const start = startOfWeek(now - index * WEEK_MS).getTime();
    buckets.set(start, { checked: 0, outcomes: 0, resolved: 0, breaks: 0 });
  }
  for (const row of inWindow) {
    const start = startOfWeek(Date.parse(row.created_at)).getTime();
    const bucket = buckets.get(start);
    if (!bucket) continue;
    if (row.event === "change_reviewed") bucket.checked += 1;
    if (row.event === "change_outcome") bucket.outcomes += 1;
  }
  // Only causal evidence measures safety. A repository-level match ("CI failed
  // somewhere in this repo") says nothing about the file that was checked, so
  // counting it would publish a number that is not about the change. Those are
  // reported separately as unattributed instead of being silently dropped.
  for (const entry of joined) {
    if (outcomeBreak(entry.outcome) === null) continue;
    if (entry.attribution !== "exact" && entry.attribution !== "path") {
      unattributed += 1;
      continue;
    }
    const start = startOfWeek(Date.parse(entry.outcome ? entry.at : new Date().toISOString())).getTime();
    const bucket = buckets.get(start);
    if (!bucket) continue;
    bucket.resolved += 1;
    if (outcomeBreak(entry.outcome)) bucket.breaks += 1;
  }

  const weeks: TrendWeek[] = [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, bucket]) => ({
      weekStart: new Date(start).toISOString(),
      checked: bucket.checked,
      outcomes: bucket.outcomes,
      resolved: bucket.resolved,
      breaks: bucket.breaks,
      breakRate: bucket.resolved >= 3 ? Math.round((bucket.breaks / bucket.resolved) * 100) : null,
      thin: bucket.resolved > 0 && bucket.resolved < 3,
    }));

  const measured = weeks.filter((week) => week.breakRate !== null);
  const firstWeekRate = measured[0]?.breakRate ?? null;
  const latestWeekRate = measured[measured.length - 1]?.breakRate ?? null;
  // A comparison needs two measured weeks. With one, reporting "+0 pts" would
  // imply a change that has not been observed.
  const improvement =
    measured.length >= 2 && firstWeekRate !== null && latestWeekRate !== null
      ? firstWeekRate - latestWeekRate
      : null;
  let saferWeeks = 0;
  for (let index = 1; index < measured.length; index += 1)
    if (measured[index]!.breakRate! < measured[index - 1]!.breakRate!) saferWeeks += 1;

  const workspaceIds = [
    ...new Set(
      (
        await supabaseAdmin
          .from("team_workspace_repositories")
          .select("workspace_id")
          .eq("repository_full_name", repository)
          .limit(6)
      ).data?.map((row) => String(row.workspace_id)) ?? [],
    ),
  ];
  const lessons = (
    await Promise.all(workspaceIds.map((id) => loadConsequenceLessons(id).catch(() => [])))
  )
    .flat()
    .filter((lesson) => lesson.resolved > 0)
    .sort((a, b) => b.resolved - a.resolved);

  const totalResolved = weeks.reduce((sum, week) => sum + week.resolved, 0);
  const totalBreaks = weeks.reduce((sum, week) => sum + week.breaks, 0);

  const honest =
    totalResolved === 0
      ? `No change has been verified by CI yet that can be attributed to a specific file. ${
          unattributed > 0
            ? `There ${unattributed === 1 ? "is" : "are"} ${unattributed} outcome(s) that only match by repository — a repo-wide failure says nothing about the file that was checked, so it is not counted here.`
            : "Gate a change, merge it, and let CI tell Napier what happened."
        }`
      : measured.length < 2
        ? `Only one week has enough file-attributed outcomes to measure (${totalResolved}). A trend needs two${excludedNote(unattributed)}.`
        : improvement !== null && improvement > 0
          ? `Measured over ${totalResolved} file-attributed outcomes: the rate fell from ${firstWeekRate}% to ${latestWeekRate}%.${excludedNote(unattributed)}`
          : `Measured over ${totalResolved} file-attributed outcomes: the rate is ${latestWeekRate}% this week. It has not fallen yet — and Napier is not going to pretend it has.${excludedNote(unattributed)}`;

  return {
    repository,
    weeks,
    firstWeekRate,
    latestWeekRate,
    improvement,
    saferWeeks,
    totalResolved,
    totalBreaks,
    lessonsNow: lessons.length,
    unattributed,
    loopFirings:
      inWindow.filter((row) => row.event === "guard_retuned").length +
      inWindow.filter((row) => row.event === "lesson_inherited").length,
    impossibleToRepeat: lessons.slice(0, 6).map((lesson) => ({
      path: lesson.path,
      lesson: lesson.lesson,
      breaks: lesson.breaks,
      resolved: lesson.resolved,
    })),
    honest,
  };
}
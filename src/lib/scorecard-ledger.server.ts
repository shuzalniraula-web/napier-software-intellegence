import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { calibrateRisk } from "@/lib/calibrated-risk";
import {
  loadRepoActivationEvents,
  persistConsequenceLessons,
} from "@/lib/consequence-memory.server";
import {
  outcomeBreak,
  predictedBreakOf,
  refKey,
  repoKey,
  repoLedgerRollup,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import { buildConsequenceLessons, consequenceSummary } from "@/lib/neural-consequence";
import { loadWorkspaceContext } from "@/lib/team-workspaces.server";
import type { ActivitySnapshotInput } from "@/lib/scorecard-explorer";

export const REPOSITORY_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const WINDOW_MS = 90 * 24 * 3_600_000;

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Repo access for one signed-in user: they analyzed this repo themselves
 * (personal ingestion), or they belong to a workspace that links it.
 * Returns the caller's workspace ids for ledger scoping. This is the
 * boundary that keeps User A's metrics out of User B's Scorecard.
 */
export async function authorizeRepoAccess(
  userId: string,
  repository: string,
): Promise<{ ok: true; workspaceIds: string[] } | { ok: false }> {
  const { data: owned } = await supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name")
    .eq("provider", "github")
    .eq("provider_user_id", userId)
    .eq("repository_full_name", repository)
    .limit(1);
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("workspace_id")
    .eq("repository_full_name", repository)
    .limit(200);
  const linkedIds = [...new Set((links.data ?? []).map((r) => String(r.workspace_id ?? "")).filter(Boolean))];
  let memberIds: string[] = [];
  if (linkedIds.length) {
    const memberships = await supabaseAdmin
      .from("team_workspace_members")
      .select("workspace_id")
      .eq("github_user_id", userId)
      .in("workspace_id", linkedIds);
    memberIds = [...new Set((memberships.data ?? []).map((r) => String(r.workspace_id ?? "")).filter(Boolean))];
  }
  if (!owned?.length && !memberIds.length) return { ok: false };
  return { ok: true, workspaceIds: memberIds };
}

export type RepoScorecardData = {
  repository: string;
  rollup: ReturnType<typeof repoLedgerRollup>;
  predictions: Array<{ at: string; props: PredictionProps; sessionId: string | null }>;
  outcomes: Array<{ at: string; props: OutcomeProps; sessionId: string | null }>;
  lessons: ReturnType<typeof buildConsequenceLessons>;
  summary: ReturnType<typeof consequenceSummary>;
  risk: ReturnType<typeof calibrateRisk>;
  primaryWorkspaceId: string | null;
};

/** Per-(user, repo) ledger: paginated events → normalized join → lessons. */
export async function loadRepoScorecard(
  userId: string,
  repository: string,
  workspaceIds: string[],
  sinceDays: number = WINDOW_MS / 86_400_000,
): Promise<RepoScorecardData> {
  const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const rows = await loadRepoActivationEvents({ repository, userId, workspaceIds, since });
  const predictions = rows
    .filter((row) => row.event === "change_reviewed")
    .map((row) => ({
      at: row.created_at,
      props: object(row.props) as unknown as PredictionProps,
      sessionId: row.session_id ?? null,
    }));
  const outcomes = rows
    .filter((row) => row.event === "change_outcome")
    .map((row) => ({
      at: row.created_at,
      props: object(row.props) as unknown as OutcomeProps,
      sessionId: row.session_id ?? null,
    }));
  // The same landed change can be predicted twice (blast gate with a ref,
  // then the change loop's verify with the same ref/PR). Exact-ref/PR
  // duplicates are one prediction for the ledger — keeping both would count
  // one CI outcome twice in lessons and accuracy.
  const seenExact = new Set<string>();
  const dedupedPredictions = predictions.filter((p) => {
    const ref = p.props.ref;
    const pr = p.props.prNumber;
    if (!ref && typeof pr !== "number") return true;
    const key = `${repoKey(p.props.repository)}|${p.props.path ?? ""}|${ref ? refKey(ref) : ""}|${typeof pr === "number" ? pr : ""}`;
    if (seenExact.has(key)) return false;
    seenExact.add(key);
    return true;
  });
  const rollup = repoLedgerRollup(dedupedPredictions, outcomes, repository);
  const lessons = buildConsequenceLessons(rollup.joined);
  return {
    repository,
    rollup,
    predictions: dedupedPredictions,
    outcomes,
    lessons,
    summary: consequenceSummary(lessons),
    risk: calibrateRisk(rollup.joined, []),
    primaryWorkspaceId: workspaceIds[0] ?? null,
  };
}

/** Normalize any stored snapshot payload shape into activity lists. */
export function normalizeActivitySnapshot(payload: Record<string, unknown>): ActivitySnapshotInput {
  const list = (value: unknown): Array<Record<string, unknown>> =>
    Array.isArray(value)
      ? value.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object")
      : [];
  const analysis = object(payload["analysis"]);
  const history = object(payload["history"]);
  return {
    files: list(analysis["files"]).length ? list(analysis["files"]) : list(payload["files"]),
    commits: list(history["commits"]).length ? list(history["commits"]) : list(payload["commits"]),
    pullRequests: list(history["pullRequests"]).length
      ? list(history["pullRequests"])
      : list(payload["pull_requests"]).length
        ? list(payload["pull_requests"])
        : list(payload["pullRequests"]),
    issues: list(payload["issues"]),
  };
}

/**
 * Latest snapshot payload for a repo the caller may read: their own
 * ingestion first, else the workspace context row. Null when neither
 * exists (activity metrics then honestly render empty).
 */
export async function loadRepoSnapshot(
  userId: string,
  repository: string,
  workspaceIds: string[],
): Promise<ActivitySnapshotInput | null> {
  const { data } = await supabaseAdmin
    .from("repository_ingestions")
    .select("payload")
    .eq("provider", "github")
    .eq("provider_user_id", userId)
    .eq("repository_full_name", repository)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data?.payload) return normalizeActivitySnapshot(object(data.payload));
  const workspaceId = workspaceIds[0];
  if (!workspaceId) return null;
  try {
    const rows = await loadWorkspaceContext(workspaceId, [repository]);
    const row = rows?.[0] as Record<string, unknown> | undefined;
    const context = object(object(row)["context"]);
    return Object.keys(context).length ? normalizeActivitySnapshot(context) : null;
  } catch {
    return null;
  }
}

export function evidencePage(data: RepoScorecardData, limit: number, offset: number) {
  const entries = data.rollup.joined;
  const resolved = entries.filter((e) => outcomeBreak(e.outcome) !== null);
  const page = resolved.slice(offset, offset + limit);
  return {
    repository: data.repository,
    total: resolved.length,
    limit,
    offset,
    entries: page.map((entry) => ({
      at: entry.at,
      prediction: {
        repository: entry.prediction.repository ?? data.repository,
        path: entry.prediction.path ?? null,
        paths: entry.prediction.paths ?? [],
        verdict: entry.prediction.verdict ?? null,
        predictedBreak: predictedBreakOf(entry.prediction),
        ref: entry.prediction.ref ?? null,
        prNumber: entry.prediction.prNumber ?? null,
      },
      outcome: entry.outcome
        ? {
            at: entry.outcomeAt ?? entry.at,
            repository: entry.outcome.repository ?? null,
            eventType: entry.outcome.eventType ?? null,
            severity: entry.outcome.severity ?? null,
            summary: entry.outcome.summary ?? "",
            ref: entry.outcome.ref ?? null,
            prNumber: entry.outcome.prNumber ?? null,
            broke: outcomeBreak(entry.outcome),
          }
        : null,
      attribution: entry.attribution,
      broke: outcomeBreak(entry.outcome),
    })),
  };
}

export async function persistRepoLessons(data: RepoScorecardData): Promise<number> {
  if (!data.primaryWorkspaceId) return 0;
  return persistConsequenceLessons(data.primaryWorkspaceId, data.lessons);
}

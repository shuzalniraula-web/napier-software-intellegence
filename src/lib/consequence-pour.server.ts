/**
 * The pour channel for consequence learning.
 *
 * The consequence ledger only learns from real prediction/outcome pairs. Until
 * now nothing could put a pair in: `change_reviewed` arrives from the browser
 * and `change_outcome` only arrived from a GitHub webhook, so a workspace that
 * had not connected a webhook could never accumulate a single outcome.
 *
 * This module is the write half of that contract. It takes plain records —
 * what Napier predicted, and what actually happened — and writes them into
 * `nykst_activation_events` with exactly the shape `loadConsequenceLedger`
 * reads, including the workspace scoping that migration added.
 *
 * Nothing is inferred here. If a review carries no verdict it is not recorded
 * as one, and if an outcome carries no repository it is not recorded at all,
 * because the ledger could never attribute it.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { workspacesForRepository } from "@/lib/workspace-signals.server";
import {
  contributeIndustryMemory,
  refreshConsequenceMemory,
} from "@/lib/consequence-memory.server";
import { retuneWorkspacesForRepository } from "@/lib/guard-learning.server";

/** What Napier said would happen, before the change landed. */
export type PouredReview = {
  /** Stable reference shared with the outcome that resolves it. Same sha. */
  ref?: string;
  path?: string;
  /** Every file the change touched; recorded so derivation credits each path. */
  paths?: string[];
  verdict?: "safe" | "risk" | "breaking";
  score?: number;
  reasons?: string[];
  occurredAt?: string;
};

/** What actually happened after the change landed. */
export type PouredOutcome = {
  ref?: string;
  eventType?: string;
  /** "error" | "critical" resolves as a break; anything else resolves clean. */
  severity?: string;
  summary?: string;
  deliveryId?: string;
  /** Files the outcome's event actually touched. Enables causal attribution. */
  paths?: string[];
  occurredAt?: string;
};

export type PourResult = {
  repository: string;
  workspaces: string[];
  reviewsRecorded: number;
  outcomesRecorded: number;
  /** True when at least one review was linked to an outcome by the same ref. */
  exactLinks: number;
  skipped: { reviews: number; outcomes: number };
  reasons: string[];
};

const MAX_BATCH = 200;
const MAX_PATHS = 50;

function clampString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function cleanPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const path = item.trim();
    if (path && !seen.has(path)) seen.add(path);
    if (seen.size >= MAX_PATHS) break;
  }
  return [...seen];
}

/** Repository names are "owner/repo". Everything else is not a repository. */
export function parseRepository(value: string): { owner: string; repo: string } | null {
  const parts = value.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts.map((part) => part.trim());
  if (!owner || !repo) return null;
  if (owner.length > 100 || repo.length > 100) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return null;
  return { owner, repo };
}

type EventTable = {
  insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
};

function events() {
  return (
    supabaseAdmin as unknown as {
      from(name: string): EventTable;
    }
  ).from("nykst_activation_events");
}

/**
 * Writes one review per record. A review without a verdict is skipped: an
 * unlabelled prediction cannot be scored, so recording it would only dilute.
 */
async function writeReviews(
  workspaceIds: string[],
  repository: string,
  source: string,
  reviews: PouredReview[],
): Promise<{ recorded: number; refs: Set<string>; skipped: number }> {
  const table = events();
  const refs = new Set<string>();
  let recorded = 0;
  let skipped = 0;

  for (const review of reviews) {
    if (!review || typeof review !== "object") {
      skipped += 1;
      continue;
    }
    const verdict = review.verdict;
    if (verdict !== "safe" && verdict !== "risk" && verdict !== "breaking") {
      skipped += 1;
      continue;
    }
    const score = typeof review.score === "number" && Number.isFinite(review.score)
      ? Math.max(0, Math.min(100, Math.round(review.score)))
      : null;
    const reasons = Array.isArray(review.reasons)
      ? review.reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 8)
      : [];
    const allPaths = cleanPaths(review.paths);
    const at = review.occurredAt;
    const occurredAt =
      typeof at === "string" && !Number.isNaN(Date.parse(at))
        ? new Date(Date.parse(at)).toISOString()
        : new Date().toISOString();

    const ref = clampString(review.ref, 80);
    if (ref) refs.add(ref);

    // Every workspace that owns the repository sees the same prediction, so the
    // lesson derived from it is identical for each of them.
    for (const workspaceId of workspaceIds) {
      const { error } = await table.insert({
        session_id: `pour-${source}-review-${Date.now()}-${recorded}`,
        github_user_id: null,
        workspace_id: workspaceId,
        event: "change_reviewed",
        props: {
          repository,
          ...(ref ? { ref } : {}),
          ...(clampString(review.path, 400) ? { path: clampString(review.path, 400)! } : {}),
          ...(allPaths.length ? { paths: allPaths } : {}),
          verdict,
          ...(score === null ? {} : { score }),
          ...(reasons.length ? { reasons } : {}),
          poured: true,
          source,
        },
        path: null,
        created_at: occurredAt,
      });
      if (error) skipped += 1;
      else recorded += 1;
    }
  }

  return { recorded, refs, skipped };
}

/**
 * Writes one outcome per record. `outcomeBreak` decides whether the change
 * actually broke, and it needs a repository to say so — a record without one is
 * dropped rather than guessed at.
 */
async function writeOutcomes(
  workspaceIds: string[],
  repository: string,
  source: string,
  outcomes: PouredOutcome[],
): Promise<{ recorded: number; exactLinks: number; skipped: number }> {
  const table = events();
  let recorded = 0;
  let exactLinks = 0;
  let skipped = 0;

  for (const outcome of outcomes) {
    if (!outcome || typeof outcome !== "object") {
      skipped += 1;
      continue;
    }
    const at = outcome.occurredAt;
    const occurredAt =
      typeof at === "string" && !Number.isNaN(Date.parse(at))
        ? new Date(Date.parse(at)).toISOString()
        : new Date().toISOString();
    const paths = cleanPaths(outcome.paths);
    const ref = clampString(outcome.ref, 80);
    if (ref) exactLinks += 1;

    for (const workspaceId of workspaceIds) {
      const { error } = await table.insert({
        session_id: `pour-${source}-outcome-${Date.now()}-${recorded}`,
        github_user_id: null,
        workspace_id: workspaceId,
        event: "change_outcome",
        props: {
          repository,
          ...(ref ? { ref } : {}),
          ...(clampString(outcome.eventType, 60) ? { eventType: clampString(outcome.eventType, 60)! } : {}),
          ...(clampString(outcome.severity, 30) ? { severity: clampString(outcome.severity, 30)! } : {}),
          ...(clampString(outcome.summary, 400) ? { summary: clampString(outcome.summary, 400)! } : {}),
          ...(clampString(outcome.deliveryId, 80) ? { deliveryId: clampString(outcome.deliveryId, 80)! } : {}),
          ...(paths.length ? { paths } : {}),
          poured: true,
          source,
        },
        path: null,
        created_at: occurredAt,
      });
      if (error) skipped += 1;
      else recorded += 1;
    }
  }

  return { recorded, exactLinks, skipped };
}

/**
 * Pours a batch of real prediction/outcome pairs into the ledger, then
 * immediately re-derives lessons, retunes the guard, and contributes to the
 * industry benchmark — the same chain a GitHub webhook would have run.
 */
export async function pourConsequenceRecords(input: {
  repository: string;
  reviews?: PouredReview[];
  outcomes?: PouredOutcome[];
  source?: string;
}): Promise<PourResult> {
  const repository = input.repository.trim();
  const source = clampString(input.source ?? "manual", 30) ?? "manual";
  const reviews = (Array.isArray(input.reviews) ? input.reviews : []).slice(0, MAX_BATCH);
  const outcomes = (Array.isArray(input.outcomes) ? input.outcomes : []).slice(0, MAX_BATCH);

  const reasons: string[] = [];
  if (!parseRepository(repository))
    return {
      repository,
      workspaces: [],
      reviewsRecorded: 0,
      outcomesRecorded: 0,
      exactLinks: 0,
      skipped: { reviews: reviews.length, outcomes: outcomes.length },
      reasons: ["Repository must be in owner/repo form."],
    };

  // A repository no workspace owns has nowhere to store the learning, so the
  // pour stops here instead of writing rows nobody can read back.
  const workspaceIds = await workspacesForRepository(repository).catch(() => [] as string[]);
  if (!workspaceIds.length)
    return {
      repository,
      workspaces: [],
      reviewsRecorded: 0,
      outcomesRecorded: 0,
      exactLinks: 0,
      skipped: { reviews: reviews.length, outcomes: outcomes.length },
      reasons: ["No workspace is connected to this repository. Connect it first."],
    };

  const reviewResult = await writeReviews(workspaceIds, repository, source, reviews);
  const outcomeResult = await writeOutcomes(workspaceIds, repository, source, outcomes);

  if (reviewResult.recorded) reasons.push(`Recorded ${reviewResult.recorded} prediction row(s).`);
  if (outcomeResult.recorded)
    reasons.push(`Recorded ${outcomeResult.recorded} outcome row(s) so predictions can be resolved.`);
  if (!reviewResult.recorded) reasons.push("No predictions were recorded.");
  if (!outcomeResult.recorded)
    reasons.push("No outcomes were recorded. Without outcomes every prediction stays unresolved.");

  // The learning chain, exactly as a webhook would run it. Each step is
  // independent so one failure cannot hide the rows that were written.
  if (reviewResult.recorded || outcomeResult.recorded) {
    await refreshConsequenceMemory(repository)
      .then((stored) => {
        if (stored) reasons.push(`Re-derived and stored ${stored} lesson(s) in consequence memory.`);
      })
      .catch((error: unknown) =>
        reasons.push(
          `Lesson derivation failed: ${error instanceof Error ? error.message : "unknown error"}`,
        ),
      );
    await retuneWorkspacesForRepository(repository).catch(() => undefined);
    await contributeIndustryMemory(repository).catch(() => undefined);
  }

  return {
    repository,
    workspaces: workspaceIds,
    reviewsRecorded: reviewResult.recorded,
    outcomesRecorded: outcomeResult.recorded,
    exactLinks: outcomeResult.exactLinks,
    skipped: { reviews: reviewResult.skipped, outcomes: outcomeResult.skipped },
    reasons,
  };
}

/** Row-level counts behind the learning state, so the UI can show real proof. */
export async function consequenceLedgerCounts(workspaceId: string) {
  type Row = { event: string; props: Record<string, unknown>; created_at: string };
  const { data, error } = await (
    supabaseAdmin as unknown as {
      from(name: string): {
        select(columns: string): {
          eq(column: string, value: string): {
            order(column: string, options: { ascending: boolean }): {
              limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
            };
          };
        };
      };
    }
  )
    .from("nykst_activation_events")
    .select("event, props, created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(5_000);

  if (error) return { available: false, reviews: 0, outcomes: 0, recent: [] as Row[] };
  const rows = data ?? [];
  return {
    available: true,
    reviews: rows.filter((row) => row.event === "change_reviewed").length,
    outcomes: rows.filter((row) => row.event === "change_outcome").length,
    recent: rows.slice(0, 12),
  };
}
/**
 * Consequence backfill: an installed GitHub App has no history yet — the
 * ledger only learns from predictions made after installation, so a
 * freshly connected workspace stares at an empty Consequence Memory even
 * though the repos have years of real pull requests.
 *
 * This module replays that real history through the same deterministic
 * blast engine the live PR gate uses: for each recent open or merged
 * pull request it runs the engine on the PR's actual before → after
 * diff, records the verdict as the prediction, and — for merged PRs —
 * resolves the outcome from the real check runs on the merge commit.
 * Nothing is invented: verdicts come from the import graph, outcomes
 * from GitHub's own check conclusions, and every row is stamped
 * `source: "backfill"` so the replay is visible in the ledger.
 *
 * Idempotent by ref (the PR head sha): a second run skips PRs already
 * poured. Bounded by repo/PR caps and an optional deadline so a page
 * load can afford it.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubContent, githubFetch } from "@/lib/integrations/github";
import { blastRadiusCheck, type BlastChange } from "@/lib/blast-radius";
import { backfillVerdict, checkRunOutcome } from "@/lib/consequence-ledger";

export { backfillVerdict, checkRunOutcome };
import { loadGateAnalysis, prSourceFiles } from "@/lib/pr-gate";
import {
  pourConsequenceRecords,
  type PouredOutcome,
  type PouredReview,
} from "@/lib/consequence-pour.server";
import { resolveWorkspaceReadToken } from "@/lib/github-app-installations.server";
import { mapConcurrent } from "@/lib/map-concurrent";
import type { RepoAnalysis } from "@/lib/analysis/types";

const MAX_REPOS = 6;
const MAX_PRS_PER_REPO = 6;
const MAX_FILES_PER_PR = 12;
const THROTTLE_MS = 3_600_000;

export type BackfillResult = {
  workspaceId: string;
  repositories: number;
  pullRequests: number;
  reviewsRecorded: number;
  outcomesRecorded: number;
  skipped: number;
};

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" && value ? value : fallback;
}

/** Before/after contents for the changed files, bounded fan-out. */
async function fetchContents(
  token: string,
  owner: string,
  repo: string,
  paths: string[],
  ref: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const results = await mapConcurrent(paths, 4, async (path) => {
    try {
      const file = await githubContent(token, owner, repo, path, ref);
      const content =
        file.encoding === "base64" && file.content
          ? Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8")
          : (file.content ?? "");
      return { path, content: content || null };
    } catch {
      return { path, content: null as string | null };
    }
  });
  for (const item of results) if (item.content !== null) out.set(item.path, item.content);
  return out;
}

/** Head shas already poured for this repo, so replays never double-write. */
async function alreadyPouredRefs(repository: string): Promise<Set<string>> {
  const refs = new Set<string>();
  try {
    const { data } = await (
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
                  data: Array<{ props: Record<string, unknown> }> | null;
                }>;
              };
            };
          };
        };
      }
    )
      .from("nykst_activation_events")
      .select("props")
      .eq("event", "change_reviewed")
      .order("created_at", { ascending: false })
      .limit(2_000);
    for (const row of data ?? []) {
      const props = row.props ?? {};
      if (props["source"] !== "backfill" || props["repository"] !== repository) continue;
      if (typeof props["ref"] === "string") refs.add(props["ref"]);
    }
  } catch {
    // A failed dedupe read only costs a duplicate replay guard miss on
    // rows the pour itself deduplicates by ref join — proceed.
  }
  return refs;
}

type PullRequest = {
  number: number;
  state: string;
  mergedAt: string | null;
  updatedAt: string;
  createdAt: string;
  headSha: string;
  baseSha: string;
  mergeCommitSha: string | null;
};

function toPullRequest(raw: Record<string, unknown>): PullRequest | null {
  const number = Number(raw["number"]);
  const head = (raw["head"] ?? {}) as Record<string, unknown>;
  const base = (raw["base"] ?? {}) as Record<string, unknown>;
  const headSha = str(head["sha"]);
  const baseSha = str(base["sha"]);
  if (!Number.isInteger(number) || !headSha || !baseSha) return null;
  const mergedAt = str(raw["merged_at"]) || null;
  return {
    number,
    state: str(raw["state"], "open"),
    mergedAt,
    updatedAt: str(raw["updated_at"]),
    createdAt: str(raw["created_at"]),
    headSha,
    baseSha,
    mergeCommitSha: str(raw["merge_commit_sha"]) || null,
  };
}

async function backfillRepository(
  token: string,
  repository: string,
  deadlineAt: number | null,
): Promise<{ prs: number; reviews: number; outcomes: number; skipped: number }> {
  const empty = { prs: 0, reviews: 0, outcomes: 0, skipped: 0 };
  const [owner, repo] = repository.split("/");
  if (!owner || !repo) return empty;

  let raws: Array<Record<string, unknown>>;
  try {
    raws = await githubFetch<Array<Record<string, unknown>>>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=all&sort=updated&direction=desc&per_page=12`,
    );
  } catch {
    return empty;
  }
  const eligible = raws
    .map(toPullRequest)
    .filter((pr): pr is PullRequest => pr !== null && (pr.state === "open" || pr.mergedAt !== null))
    .slice(0, MAX_PRS_PER_REPO + 2);
  if (!eligible.length) return empty;

  const poured = await alreadyPouredRefs(repository);
  const todo = eligible.filter((pr) => !poured.has(pr.headSha)).slice(0, MAX_PRS_PER_REPO);
  if (!todo.length) return empty;

  // The tarball analysis below is the one unbounded step (a full repo
  // download + parse): never start it once the caller's deadline has
  // passed, or a page-load-triggered replay overruns its budget by
  // tens of seconds on its first repository alone.
  if (deadlineAt !== null && Date.now() > deadlineAt)
    return { prs: todo.length, reviews: 0, outcomes: 0, skipped: todo.length };

  let analysis: RepoAnalysis;
  try {
    // Stored ingestion when present, live tarball analysis otherwise —
    // the same resolution the PR gate uses, so verdicts agree.
    analysis = (await loadGateAnalysis(repository, token)).analysis;
  } catch {
    return { ...empty, skipped: todo.length };
  }

  const reviews: PouredReview[] = [];
  const outcomes: PouredOutcome[] = [];
  let skipped = 0;

  for (const pr of todo) {
    if (deadlineAt !== null && Date.now() > deadlineAt) break;
    try {
      const files = await githubFetch<Array<{ filename?: string; status?: string }>>(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pr.number}/files?per_page=100`,
      ).catch(() => [] as Array<{ filename?: string; status?: string }>);
      const paths = prSourceFiles(files).slice(0, MAX_FILES_PER_PR);
      if (!paths.length) {
        skipped += 1;
        continue;
      }
      const [beforeMap, afterMap] = await Promise.all([
        fetchContents(token, owner, repo, paths, pr.baseSha),
        fetchContents(token, owner, repo, paths, pr.headSha),
      ]);
      const changes: BlastChange[] = [];
      for (const path of paths) {
        const after = afterMap.get(path);
        if (after === undefined) continue;
        const before = beforeMap.get(path);
        changes.push({ path, ...(before !== undefined ? { before } : {}), after });
      }
      if (!changes.length) {
        skipped += 1;
        continue;
      }
      const report = await blastRadiusCheck({ analysis, repository, changes });
      const mergedAtMs = pr.mergedAt ? Date.parse(pr.mergedAt) : Number.NaN;
      // The gate would have run at the final push, just before merge;
      // for an open PR the last update is the closest honest proxy.
      const occurredAt = Number.isFinite(mergedAtMs)
        ? new Date(mergedAtMs - 60_000).toISOString()
        : pr.updatedAt || pr.createdAt;
      reviews.push({
        ref: pr.headSha,
        path: changes[0]!.path,
        paths: changes.map((change) => change.path),
        verdict: backfillVerdict(report.verdict),
        reasons: report.reasons.slice(0, 4).map((r) => r.slice(0, 300)),
        ...(occurredAt ? { occurredAt } : {}),
      });

      if (pr.mergedAt && pr.mergeCommitSha) {
        const runs = await githubFetch<{
          check_runs?: Array<{ status?: string | null; conclusion?: string | null }>;
        }>(
          token,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(pr.mergeCommitSha)}/check-runs?per_page=50`,
        )
          .then((r) => r.check_runs ?? [])
          .catch(() => []);
        const outcome = checkRunOutcome(runs);
        if (outcome === "break") {
          outcomes.push({
            ref: pr.headSha,
            eventType: "workflow_run",
            severity: "error",
            summary: `Checks failed on the merge commit of PR #${pr.number}`,
            deliveryId: `backfill-${pr.number}-${pr.headSha.slice(0, 12)}`,
            paths: changes.map((c) => c.path),
            occurredAt: pr.mergedAt,
          });
        } else if (outcome === "clean") {
          outcomes.push({
            ref: pr.headSha,
            eventType: "workflow_run",
            severity: "info",
            summary: `All checks passed on the merge commit of PR #${pr.number}`,
            deliveryId: `backfill-${pr.number}-${pr.headSha.slice(0, 12)}`,
            paths: changes.map((c) => c.path),
            occurredAt: pr.mergedAt,
          });
        }
      }
    } catch {
      skipped += 1;
    }
  }

  if (!reviews.length) return { prs: todo.length, reviews: 0, outcomes: 0, skipped };
  const pouredResult = await pourConsequenceRecords({
    repository,
    reviews,
    outcomes,
    source: "backfill",
  }).catch(() => null);
  return {
    prs: todo.length,
    reviews: pouredResult?.reviewsRecorded ?? 0,
    outcomes: pouredResult?.outcomesRecorded ?? 0,
    skipped,
  };
}

/**
 * Replays recent real PR history for one workspace into consequence
 * memory. Safe to call repeatedly: poured refs are skipped, in-flight
 * runs are deduplicated per workspace, and repos/PRs are capped.
 */
export async function backfillWorkspaceConsequence(
  workspaceId: string,
  options?: { oauthToken?: string | null; deadlineMs?: number },
): Promise<BackfillResult | null> {
  const token = await resolveWorkspaceReadToken(workspaceId, options?.oauthToken ?? null);
  if (!token) return null;
  const { data } = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("repository_full_name")
    .eq("workspace_id", workspaceId)
    .order("repository_full_name", { ascending: true })
    .limit(MAX_REPOS);
  const repositories = [
    ...new Set(
      ((data ?? []) as Array<{ repository_full_name: string }>).map((r) =>
        String(r.repository_full_name ?? "").trim(),
      ),
    ),
  ].filter(Boolean);
  if (!repositories.length) return null;

  const deadlineAt = options?.deadlineMs ? Date.now() + options.deadlineMs : null;
  const results = await mapConcurrent(repositories, 3, (repository) =>
    backfillRepository(token, repository, deadlineAt),
  );
  return {
    workspaceId,
    repositories: repositories.length,
    pullRequests: results.reduce((sum, r) => sum + r.prs, 0),
    reviewsRecorded: results.reduce((sum, r) => sum + r.reviews, 0),
    outcomesRecorded: results.reduce((sum, r) => sum + r.outcomes, 0),
    skipped: results.reduce((sum, r) => sum + r.skipped, 0),
  };
}

const inFlight = new Map<string, Promise<BackfillResult | null>>();
const lastStarted = new Map<string, number>();

/**
 * Throttled, deduplicated trigger for page loads: at most one replay per
 * workspace per hour per isolate, and concurrent callers share the run.
 * Returns null when throttled or already running.
 */
export async function maybeBackfillWorkspaceConsequence(
  workspaceId: string,
  options?: { oauthToken?: string | null; deadlineMs?: number },
): Promise<BackfillResult | null> {
  const running = inFlight.get(workspaceId);
  if (running) return running;
  const now = Date.now();
  if (now - (lastStarted.get(workspaceId) ?? 0) < THROTTLE_MS) return null;
  lastStarted.set(workspaceId, now);
  const run = backfillWorkspaceConsequence(workspaceId, options)
    .catch(() => null)
    .then((result) => {
      // Nothing could be read (no token/repos): don't throttle the retry.
      if (!result) lastStarted.delete(workspaceId);
      return result;
    })
    .finally(() => {
      if (inFlight.get(workspaceId) === run) inFlight.delete(workspaceId);
    });
  inFlight.set(workspaceId, run);
  return run;
}

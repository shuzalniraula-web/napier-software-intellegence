import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ingestGithubRepository, saveIngestion } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";

/**
 * Freshness loop: a push to the default branch re-runs server-side
 * analysis and stores a fresh ingestion for every user who has this repo
 * analyzed, so Graph/Scorecard/Issues never silently run on a stale
 * snapshot. Uses the GitHub App installation token (via the workspace
 * clone-token path) — when no token can read the repo, it skips honestly
 * (logged) instead of pretending; the watchdog sync + manual re-analyze
 * remain the fallbacks. Bursts coalesce: at most one run per minute/repo.
 */

export type PushTarget = {
  repository: string;
  branch: string;
  sha: string;
  defaultBranch: string;
};

const ZERO_SHA = /^0+$/;

export function extractPushTarget(payload: Record<string, unknown>): PushTarget | null {
  const repository = payload["repository"] as { full_name?: unknown; default_branch?: unknown } | undefined;
  const fullName = typeof repository?.full_name === "string" ? repository.full_name : "";
  const ref = typeof payload["ref"] === "string" ? payload["ref"] : "";
  const sha = typeof payload["after"] === "string" ? payload["after"] : "";
  if (!fullName || !ref.startsWith("refs/heads/") || !sha || ZERO_SHA.test(sha)) return null;
  return {
    repository: fullName,
    branch: ref.slice("refs/heads/".length),
    sha,
    defaultBranch:
      typeof repository?.default_branch === "string" && repository.default_branch
        ? repository.default_branch
        : "main",
  };
}

export function shouldAutoReanalyze(
  target: PushTarget,
  lastIngestedAt: string | null,
  now: number = Date.now(),
  coalesceMs = 60_000,
): boolean {
  if (target.branch !== target.defaultBranch) return false;
  if (!target.sha || ZERO_SHA.test(target.sha)) return false;
  if (!lastIngestedAt) return true;
  const last = Date.parse(lastIngestedAt);
  return Number.isNaN(last) || now - last > coalesceMs;
}

type IngestionClient = {
  from(name: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        order(column: string, options: { ascending: boolean }): {
          limit(count: number): Promise<{ data: Array<Record<string, unknown>> | null; error: unknown }>;
        } & {
          limit(count: number): Promise<{ data: Array<Record<string, unknown>> | null; error: unknown }>;
        };
      };
    };
  };
};

const ingestionClient = () =>
  supabaseAdmin as unknown as IngestionClient;

export async function latestIngestionAt(repository: string): Promise<string | null> {
  try {
    const { data } = await ingestionClient()
      .from("repository_ingestions")
      .select("created_at")
      .eq("repository_full_name", repository)
      .order("created_at", { ascending: false })
      .limit(1);
    const at = data?.[0]?.["created_at"];
    return typeof at === "string" ? at : null;
  } catch {
    return null;
  }
}

export async function runAutoReanalysis(
  repository: string,
): Promise<{ skipped?: string; updatedUsers?: number; sha?: string }> {
  const [owner, repo] = repository.split("/");
  if (!owner || !repo) return { skipped: "invalid-repository" };
  const { data: owners } = await ingestionClient()
    .from("repository_ingestions")
    .select("provider_user_id, provider_username")
    .eq("repository_full_name", repository)
    .order("created_at", { ascending: false })
    .limit(100);
  const byUser = new Map<string, string>();
  for (const row of data ?? []) {
    const id = String(row["provider_user_id"] ?? "");
    if (id && !byUser.has(id)) byUser.set(id, String(row["provider_username"] ?? ""));
  }
  if (!byUser.size) return { skipped: "no-ingestions" };

  const token = await cloneTokenForRepository(repository).catch(() => null);
  if (!token) return { skipped: "no-installation-token" };

  const payload = await ingestGithubRepository(token, owner, repo);
  let updated = 0;
  for (const [userId, login] of byUser) {
    try {
      await saveIngestion(
        { id: Number(userId), login } as Parameters<typeof saveIngestion>[0],
        payload,
      );
      updated += 1;
    } catch (cause) {
      console.error(
        "[auto-reanalysis] save failed",
        repository,
        cause instanceof Error ? cause.message : cause,
      );
    }
  }
  return { updatedUsers: updated, sha: payload.analysis?.ref };
}

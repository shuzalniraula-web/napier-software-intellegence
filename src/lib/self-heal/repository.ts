/**
 * Reads a repository's own source, so the self-heal loop can walk it.
 *
 * The obvious way to fetch N files is N requests, and that is the way that
 * breaks: Cloudflare caps subrequests per invocation, GitHub rate-limits the
 * contents API, and a 400-file repository never finishes. So this downloads the
 * repository tarball once — the same request ingestion already makes — and
 * parses it in memory. One fetch, every file.
 *
 * What it will not do is read everything. Vitest snapshots, generated output and
 * vendored bundles are dropped before parsing, files above the engine's own size
 * ceiling are dropped with a count, and the run is bounded by `maxFiles` with
 * the total reported. A bounded, honest run beats an unbounded one that times
 * out and reports nothing.
 */

import { fetchRepositoryTarball } from "@/lib/analysis/tarball.server";
import { MAX_SOURCE_BYTES, wantsContent } from "@/lib/analysis/engine.server";
import { isSourcePath } from "@/lib/analysis/resolve";
import { isGeneratedPath } from "@/lib/detection/rules";
import { githubFetch, requireGithubToken } from "@/lib/integrations/github";
import { parseRepository } from "@/lib/consequence-pour.server";
import type { HealFile } from "./orchestrator";

/**
 * Napier's GitHub helpers signal "not connected" by throwing a Response, not an
 * Error. Collapsing that into a generic message would replace an actionable
 * "Connect GitHub first." with "something went wrong", so it is unwrapped into a
 * real Error carrying the reason the API actually produced.
 *
 * Exported because every route that reaches GitHub hits this: the guard, the
 * self-heal walk and self-analysis all need the same conversion, and each one
 * rediscovering it is how three different generic messages end up in production.
 */
export async function asError(cause: unknown): Promise<Error> {
  if (cause instanceof Response) {
    try {
      const payload = (await cause.json()) as { error?: string };
      return new Error(payload.error || `GitHub access failed with status ${cause.status}.`);
    } catch {
      return new Error(`GitHub access failed with status ${cause.status}.`);
    }
  }
  if (cause instanceof Error) return cause;
  return new Error("The repository could not be read.");
}

/**
 * Files one request reads.
 *
 * The ceiling here is memory and the reply size, not subrequests: the whole
 * repository arrives as one tarball request, and the loop's own per-run ceiling
 * already counts what was read. This repository parses to 437 eligible files,
 * so the default covers most of it in one pass while leaving headroom for a
 * repository several times larger. `maxFiles` raises it to MAX_RUN_FILES.
 */
export const DEFAULT_MAX_FILES = 150;
export const MAX_RUN_FILES = 200;

export type RepositoryRead = {
  files: HealFile[];
  branch: string;
  /** The commit the tarball was built from, so the result is pinned to a state. */
  commitSha: string | null;
  /** Source files the repository has in total. */
  available: number;
  /** True when `available` exceeded the ceiling and the rest were left for a later run. */
  truncated: boolean;
  /** Files the walker dropped, counted by the reason. */
  omitted: { generated: number; tooLarge: number; notSource: number };
};

/**
 * Fetches and selects the files worth scanning.
 *
 * `request` carries the GitHub session, so an unauthenticated caller is told to
 * connect rather than being shown an error about a token it cannot see.
 */
export async function readRepositorySources(
  request: Request,
  repositoryFullName: string,
  options: { maxFiles?: number; paths?: string[] } = {},
): Promise<RepositoryRead> {
  const parsed = parseRepository(repositoryFullName);
  if (!parsed) {
    throw new Error("Repository must be in owner/repo form, for example owner/repository.");
  }
  // An unauthenticated caller must be told to connect, not shown a token error.
  // requireGithubToken throws a Response carrying that exact instruction, and it
  // is unwrapped rather than replaced with a generic failure.
  let token: string;
  try {
    token = requireGithubToken(request);
  } catch (cause) {
    throw await asError(cause);
  }
  const { owner, repo } = parsed;

  const repository = await githubFetch<{ default_branch?: string }>(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  const branch = repository.default_branch?.trim() || "main";

  // One request for the whole tree. `wantsContent` is the same flag ingestion
  // uses to decide whether to keep the bytes, and it does keep them: the loop
  // reads source, so source is what has to arrive.
  const archive = await fetchRepositoryTarball(token, owner, repo, branch, wantsContent);
  const paths = archive.paths ?? [];

  const only = new Set((options.paths ?? []).map((p) => p.trim()).filter(Boolean));
  const maxFiles = Math.max(1, Math.min(options.maxFiles ?? DEFAULT_MAX_FILES, MAX_RUN_FILES));

  let generated = 0;
  let tooLarge = 0;
  let notSource = 0;
  const selected: HealFile[] = [];
  let available = 0;

  // Sorted so a bounded run is reproducible: the same repository at the same
  // commit always yields the same first N files, rather than archive order.
  const ordered = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const path of ordered) {
    if (only.size && !only.has(path)) continue;
    if (!isSourcePath(path)) {
      notSource += 1;
      continue;
    }
    if (isGeneratedPath(path)) {
      generated += 1;
      continue;
    }
    const size = archive.sizes.get(path) ?? 0;
    if (size > MAX_SOURCE_BYTES) {
      tooLarge += 1;
      continue;
    }
    const content = archive.contents.get(path);
    if (typeof content !== "string" || !content.trim()) {
      notSource += 1;
      continue;
    }
    if (content.length > 200_000) {
      tooLarge += 1;
      continue;
    }
    available += 1;
    if (selected.length < maxFiles) selected.push({ path, source: content });
  }

  return {
    files: selected,
    branch,
    commitSha: archive.commitSha ?? null,
    available,
    truncated: available > selected.length,
    omitted: { generated, tooLarge, notSource },
  };
}
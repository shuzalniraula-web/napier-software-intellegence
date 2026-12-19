/**
 * Consequence memory records — webhook-driven causal chains for CI/deploy
 * errors, stored in `consequence_memories` (see migration
 * 20261219000000_consequence_memories.sql).
 *
 * Real-data contract (the whole point of this module):
 *  - Failures are recorded only from real GitHub `check_run` /
 *    `workflow_run` webhook payloads.
 *  - `why_it_came` / `root_cause` are derived only from fields actually in
 *    the payload (head sha, linked PRs, output annotations). Anything
 *    else stays `null` with status `pending_analysis` / `unavailable`.
 *  - Impact is computed from the repo's stored compiler analysis —
 *    preferably by the Rust `/depth` engine, otherwise by graph traversal
 *    over the same stored edges, labelled `impact_engine`.
 *  - `solved` is set only when a later passing run matches the same error
 *    signature. `how_it_was_solved` / `logic_behind_fix` are built only
 *    from the real fixing commit's changed files (fetched from GitHub);
 *    without a diff they stay null + `unverified`/`unavailable`.
 *  - A failure after a solve creates a NEW `regressed` record — past
 *    resolutions are never overwritten.
 */

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fetchRustWorker } from "@/lib/rust-worker.server";
import { resolveWorkspaceReadToken } from "@/lib/github-app-installations.server";
import { githubFetch } from "@/lib/integrations/github";
import {
  impactBreakdown,
  normalizeSignatureText,
  type AffectedItem,
  type ConsequenceMemoryRecord,
  type DerivedStatus,
  type PreviousError,
  type ResolutionStatus,
  type RootCause,
} from "@/lib/consequence-records";
import type { RepositorySnapshot } from "@/lib/repository-graph";

// The new table is not in the generated Supabase types yet; access it
// through a narrow untyped client (same pattern as the webhook ledger).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as unknown as { from(table: string): any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function dedupe(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

type ParsedRun = {
  repository: string;
  eventType: string;
  runName: string;
  conclusion: string;
  status: string;
  runId: string | null;
  runUrl: string | null;
  headSha: string | null;
  branch: string | null;
  triggerPr: { number: number; url: string | null } | null;
  annotations: Array<{ path: string | null; message: string; line: number | null }>;
  headCommitMessage: string | null;
  occurredAt: string;
};

function parseRun(event: string, payload: Record<string, unknown>): ParsedRun | null {
  const repository = asText(asRecord(payload["repository"])["full_name"]);
  if (!repository) return null;
  const isWorkflow = event === "workflow_run";
  const run = asRecord(payload[isWorkflow ? "workflow_run" : "check_run"]);
  const output = asRecord(run["output"]);
  const annotations = asList(output["annotations"])
    .map((raw) => {
      const a = asRecord(raw);
      return {
        path: asText(a["path"]) || null,
        message: asText(a["message"]),
        line: typeof a["start_line"] === "number" ? a["start_line"] : null,
      };
    })
    .filter((a) => a.message || a.path);
  const prs = asList(run["pull_requests"])
    .map((raw) => asRecord(raw))
    .map((p) => ({
      number: typeof p["number"] === "number" ? p["number"] : null,
      url: asText(p["html_url"]) || null,
    }))
    .filter((p): p is { number: number; url: string | null } => p.number !== null);
  const headCommit = asRecord(run["head_commit"]);
  const checkSuite = asRecord(run["check_suite"]);
  return {
    repository,
    eventType: event,
    runName: asText(run["name"]) || event.replace(/_/g, " "),
    conclusion: asText(run["conclusion"]).toLowerCase(),
    status: asText(run["status"]).toLowerCase(),
    runId: run["id"] !== undefined ? String(run["id"]) : null,
    runUrl: asText(run["html_url"]) || null,
    headSha: asText(run["head_sha"]) || asText(headCommit["id"]) || null,
    branch: asText(run["head_branch"]) || asText(checkSuite["head_branch"]) || null,
    triggerPr: prs[0] ?? null,
    annotations,
    headCommitMessage: asText(headCommit["message"]) || null,
    occurredAt: asText(headCommit["timestamp"]) || new Date().toISOString(),
  };
}

function isFailure(run: ParsedRun): boolean {
  return ["failure", "timed_out", "cancelled", "startup_failure", "action_required"].includes(
    run.conclusion,
  );
}
function isPass(run: ParsedRun): boolean {
  return (
    run.status === "completed" &&
    ["success", "passed", "neutral"].includes(run.conclusion)
  );
}

export function errorSignatureFor(repository: string, run: ParsedRun): string {
  const source = run.annotations[0]?.message || run.runName;
  return createHash("sha256")
    .update(`${repository}|${normalizeSignatureText(source)}`)
    .digest("hex")
    .slice(0, 32);
}

async function latestAnalysis(repository: string): Promise<RepositorySnapshot | null> {
  const { data } = await supabaseAdmin
    .from("repository_ingestions")
    .select("payload")
    .eq("provider", "github")
    .eq("repository_full_name", repository)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const payload = data?.payload as RepositorySnapshot | undefined;
  return payload?.analysis?.files?.length ? payload : null;
}

type ImpactResult = {
  affected: AffectedItem[];
  upstream: AffectedItem[];
  downstream: AffectedItem[];
  engine: string;
};

/**
 * Impact from the stored compiler analysis. Rust `/depth` first (real
 * engine, cross-repo reach included); TypeScript graph traversal over the
 * same stored edges as a labelled fallback when Rust is unreachable.
 */
async function computeImpact(args: {
  context: unknown;
  workspaceId: string;
  repository: string;
  seeds: string[];
  severity: string;
  run: ParsedRun;
}): Promise<ImpactResult> {
  const { repository, seeds } = args;
  const seedFiles = dedupe(seeds);
  const snapshot = seedFiles.length ? await latestAnalysis(repository) : null;
  const files = snapshot?.analysis?.files ?? [];
  const fileSet = new Set(files.map((f) => f.path));
  const seedInRepo = seedFiles.filter((p) => fileSet.has(p));

  const upstream: AffectedItem[] = [];
  for (const file of files) {
    if (!seedInRepo.includes(file.path)) continue;
    for (const imp of file.imports ?? []) {
      if (imp.kind === "internal" && imp.target && fileSet.has(imp.target)) {
        upstream.push({
          type: "file",
          id: `${repository}::${imp.target}`,
          label: imp.target,
          repo_id: repository,
          path: imp.target,
          severity: args.severity,
        });
      }
    }
  }

  const downstream: AffectedItem[] = [];
  let engine = "unavailable";

  if (snapshot && seedInRepo.length) {
    // Rust depth engine over the stored analysis + team repos.
    try {
      const { data: teamRepos } = await supabaseAdmin
        .from("team_workspace_repositories")
        .select("repository_full_name")
        .eq("workspace_id", args.workspaceId)
        .limit(6);
      const teamNames = ((teamRepos ?? []) as Array<{ repository_full_name: string }>)
        .map((r) => r.repository_full_name)
        .filter((name) => name !== repository);
      const teamRepositories = [];
      for (const name of teamNames.slice(0, 5)) {
        const other = await latestAnalysis(name);
        if (!other?.analysis?.files) continue;
        const otherPaths = new Set(other.analysis.files.map((f) => f.path));
        teamRepositories.push({
          fullName: name,
          edges: (other.analysis.files ?? []).flatMap((f) =>
            (f.imports ?? [])
              .filter((i) => i.kind === "internal" && i.target && otherPaths.has(i.target))
              .map((i) => ({ from: f.path, to: i.target as string, kind: "internal" })),
          ),
          serviceNames: (other.analysis.services ?? []).map((s) => s.name),
        });
      }
      const response = await fetchRustWorker(args.context, "/depth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repository,
          nodeLabel: args.run.runName,
          nodePath: seedInRepo[0],
          nodeBlastLevel: "High",
          nodeBlastTeams: 0,
          nodeBlastServices: 0,
          analyzedFiles: files.slice(0, 2000).map((f) => ({
            path: f.path,
            role: f.role,
            imports: (f.imports ?? []).map((i) => ({ target: i.target ?? null, kind: i.kind, names: i.names ?? [] })),
            services: f.services ?? [],
          })),
          dependencyEdges: (snapshot.dependency_graph?.edges ?? [])
            .filter((e) => e.kind === "internal" && e.from && e.to)
            .slice(0, 10000)
            .map((e) => ({ from: e.from as string, to: e.to as string, kind: "internal" })),
          teamRepositories,
          openIssues: [
            {
              id: `consequence:${args.run.runId ?? "run"}`,
              title: args.run.runName,
              likelyFiles: seedInRepo,
            },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) {
        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        const depths = asList(payload?.["depths"]);
        const depth = depths.length ? asRecord(asRecord(depths[0])["depth"]) : {};
        const deps = asRecord(depth["dependencies"]);
        const impacted = new Set<string>();
        for (const raw of asList(deps["direct"])) impacted.add(asText(asRecord(raw)["path"]));
        for (const raw of asList(deps["transitive"])) impacted.add(asText(asRecord(raw)["path"]));
        for (const orgRepo of asList(asRecord(depth["organization"])["repositories"])) {
          const reach = asRecord(orgRepo);
          const repoName = asText(reach["repository"]);
          if (!repoName || repoName === repository) continue;
          const importers = asList(reach["importers"]).map((i) => asText(i)).filter(Boolean);
          if (importers.length) {
            downstream.push({
              type: "repo",
              id: repoName,
              label: `${repoName} (${importers.length} importer file(s) in Rust reach)`,
              repo_id: repoName,
              path: null,
              severity: args.severity,
            });
          }
        }
        for (const path of impacted) {
          if (path && !seedInRepo.includes(path)) {
            downstream.push({
              type: "file",
              id: `${repository}::${path}`,
              label: path,
              repo_id: repository,
              path,
              severity: args.severity,
            });
          }
        }
        engine = "rust-depth";
      }
    } catch {
      // Fall through to the labelled TypeScript graph traversal.
    }

    if (engine === "unavailable") {
      // Same stored edges, honest label: reverse-import BFS, depth 8.
      const reverse = new Map<string, string[]>();
      for (const file of files) {
        for (const imp of file.imports ?? []) {
          if (imp.kind === "internal" && imp.target && fileSet.has(imp.target)) {
            reverse.set(imp.target, [...(reverse.get(imp.target) ?? []), file.path]);
          }
        }
      }
      const seen = new Set(seedInRepo);
      let frontier = [...seedInRepo];
      const impacted = new Set<string>();
      for (let hop = 0; hop < 8 && frontier.length; hop += 1) {
        const next: string[] = [];
        for (const current of frontier) {
          for (const dependent of reverse.get(current) ?? []) {
            if (!seen.has(dependent)) {
              seen.add(dependent);
              impacted.add(dependent);
              next.push(dependent);
            }
          }
        }
        frontier = next;
      }
      for (const path of impacted) {
        downstream.push({
          type: "file",
          id: `${repository}::${path}`,
          label: path,
          repo_id: repository,
          path,
          severity: args.severity,
        });
      }
      engine = "typescript-graph-fallback";
    }
  }

  const seedItems: AffectedItem[] = seedInRepo.map((path) => ({
    type: "file",
    id: `${repository}::${path}`,
    label: path,
    repo_id: repository,
    path,
    severity: args.severity,
  }));
  const affected = dedupeItems([
    ...seedItems,
    ...downstream,
    {
      type: "repo" as const,
      id: repository,
      label: repository,
      repo_id: repository,
      path: null,
      severity: args.severity,
    },
  ]);
  return { affected, upstream: dedupeItems(upstream), downstream: dedupeItems(downstream), engine };
}

function dedupeItems(items: AffectedItem[]): AffectedItem[] {
  const map = new Map<string, AffectedItem>();
  for (const item of items) map.set(item.id, item);
  return [...map.values()];
}

/** Advisory validation through the Rust consequences engine (fail-soft log). */
async function validateWithRust(context: unknown, record: Record<string, unknown>) {
  try {
    await fetchRustWorker(context, "/consequences/record", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ record }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error(
      "[consequence-records] rust validation unavailable",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function latestRecord(workspaceId: string, repository: string, signature: string) {
  const { data, error } = await db
    .from("consequence_memories")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("repository", repository)
    .eq("error_signature", signature)
    .order("last_seen_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0] ?? null) as Record<string, unknown> | null;
}

export async function recordGithubRunConsequence(args: {
  context: unknown;
  event: string;
  payload: Record<string, unknown>;
  workspaceIds: string[];
}): Promise<void> {
  const run = parseRun(args.event, args.payload);
  if (!run || (!isFailure(run) && !isPass(run))) return;
  const signature = errorSignatureFor(run.repository, run);
  const severity =
    run.conclusion === "startup_failure" || run.conclusion === "timed_out" ? "critical" : "high";

  for (const workspaceId of args.workspaceIds) {
    try {
      await recordForWorkspace({ ...args, workspaceId, run, signature, severity });
    } catch (error) {
      // The table may not exist yet (migration pending) or the DB hiccuped:
      // log and move on — the webhook must still answer 200.
      console.error(
        "[consequence-records] record failed",
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

async function recordForWorkspace(args: {
  context: unknown;
  workspaceId: string;
  run: ParsedRun;
  signature: string;
  severity: string;
}) {
  const { context, workspaceId, run, signature, severity } = args;
  const latest = await latestRecord(workspaceId, run.repository, signature);
  const now = new Date().toISOString();

  if (isPass(run)) {
    if (!latest || latest["is_solved"] === true) return; // nothing open to solve
    const fixSha = run.headSha;
    let changedFiles: string[] = [];
    let fixToken: string | null = null;
    if (fixSha) {
      try {
        fixToken = await resolveWorkspaceReadToken(workspaceId, null);
        if (fixToken) {
          const commit = await githubFetch<{ files?: Array<{ filename?: string }> }>(
            fixToken,
            `/repos/${run.repository}/commits/${fixSha}`,
          );
          changedFiles = (commit.files ?? []).map((f) => f.filename ?? "").filter(Boolean);
        }
      } catch {
        changedFiles = [];
      }
    }
    const rootPath = asText(asRecord(latest["root_cause"])["path"]) || null;
    const seedPaths = asList(latest["affected_items"])
      .map((i) => asText(asRecord(i)["path"]))
      .filter(Boolean);
    const overlap = changedFiles.filter(
      (f) => f === rootPath || seedPaths.includes(f),
    );
    const how = fixSha && changedFiles.length
      ? {
          fix_commit_sha: fixSha,
          fix_pr_number: run.triggerPr?.number ?? null,
          fix_pr_url: run.triggerPr?.url ?? null,
          changed_files: changedFiles.slice(0, 50),
          summary: `Passing ${run.runName} run on ${fixSha.slice(0, 7)} changed ${changedFiles.length} file(s): ${changedFiles.slice(0, 5).join(", ")}${changedFiles.length > 5 ? ` (+${changedFiles.length - 5} more)` : ""}.`,
        }
      : null;
    const logic = overlap.length
      ? `The passing fix ${fixSha?.slice(0, 7)} touched ${overlap.join(", ")}, which overlaps the failing path(s) recorded for this signature — the change that makes the run pass sits on the same surface that failed.`
      : null;
    const evidence = dedupe([
      ...((latest["evidence_refs"] as string[] | undefined) ?? []),
      ...(run.runUrl ? [run.runUrl] : []),
      ...(fixSha ? [`https://github.com/${run.repository}/commit/${fixSha}`] : []),
    ]);
    const { error } = await db
      .from("consequence_memories")
      .update({
        is_solved: true,
        resolution_status: "solved",
        resolved_at: now,
        last_seen_at: now,
        fix_commit_sha: fixSha,
        fix_pr_number: run.triggerPr?.number ?? null,
        how_it_was_solved: how,
        how_it_was_solved_status: how ? "derived" : fixSha ? "unavailable" : "pending_analysis",
        logic_behind_fix: logic,
        logic_behind_fix_status: logic ? "derived" : how ? "unverified" : "unavailable",
        evidence_refs: evidence,
        updated_at: now,
      })
      .eq("id", latest["id"]);
    if (error) throw new Error(error.message);
    return;
  }

  // Failure path.
  const annotation = run.annotations[0] ?? null;
  const rootCause: RootCause | null = annotation
    ? {
        summary: annotation.message,
        path: annotation.path,
        symbol: null,
        line: annotation.line,
        condition: `${run.runName} concluded ${run.conclusion || "failure"}`,
      }
    : null;
  const triggerSha = run.headSha;
  const why = triggerSha || run.triggerPr
    ? `First failure followed ${run.triggerPr ? `PR #${run.triggerPr.number}` : "a push"} at ${triggerSha?.slice(0, 7) ?? "unknown sha"}${run.branch ? ` on ${run.branch}` : ""}${run.headCommitMessage ? ` ("${run.headCommitMessage.slice(0, 120)}")` : ""}.`
    : null;

  if (latest && latest["is_solved"] !== true) {
    // Same open signature firing again: keep the original chain, count it.
    const evidence = dedupe([
      ...((latest["evidence_refs"] as string[] | undefined) ?? []),
      ...(run.runUrl ? [run.runUrl] : []),
    ]);
    const { error } = await db
      .from("consequence_memories")
      .update({
        last_seen_at: now,
        recurrence_count: Number(latest["recurrence_count"] ?? 1) + 1,
        evidence_refs: evidence,
        updated_at: now,
      })
      .eq("id", latest["id"]);
    if (error) throw new Error(error.message);
    return;
  }

  const seeds = dedupe(run.annotations.map((a) => a.path ?? "").filter(Boolean));
  const impact = await computeImpact({
    context,
    workspaceId,
    repository: run.repository,
    seeds,
    severity,
    run,
  });
  const workflowItem: AffectedItem = {
    type: "workflow",
    id: run.runId ? `${run.repository}::run:${run.runId}` : `${run.repository}::${run.runName}`,
    label: `${run.runName} (${run.conclusion || run.status || "failed"})`,
    repo_id: run.repository,
    path: null,
    severity,
  };
  const affected = dedupeItems([workflowItem, ...impact.affected]);
  const recurrence = latest ? Number(latest["recurrence_count"] ?? 1) + 1 : 1;
  const isRegressed = Boolean(latest && latest["is_solved"] === true);
  const resolution: ResolutionStatus = isRegressed ? "regressed" : "open";
  const previousError: PreviousError = {
    signature,
    summary: `${run.runName} ${run.conclusion || "failed"} in ${run.repository}`,
    conclusion: run.conclusion || null,
    event_type: run.eventType,
    run_name: run.runName,
    run_id: run.runId,
    run_url: run.runUrl,
    commit_sha: triggerSha,
    branch: run.branch,
    at: run.occurredAt,
  };
  const evidence = dedupe([
    ...(run.runUrl ? [run.runUrl] : []),
    ...(triggerSha ? [`https://github.com/${run.repository}/commit/${triggerSha}`] : []),
    ...(run.triggerPr?.url ? [run.triggerPr.url] : []),
  ]);
  const row = {
    workspace_id: workspaceId,
    repository: run.repository,
    error_signature: signature,
    severity,
    previous_error: previousError,
    why_it_came: why,
    why_it_came_status: (why ? "derived" : "pending_analysis") as DerivedStatus,
    root_cause: rootCause,
    root_cause_status: (rootCause ? "derived" : "unavailable") as DerivedStatus,
    dependencies: { upstream: impact.upstream, downstream: impact.downstream },
    affected_items: affected,
    impact_count: affected.length,
    impact_breakdown: impactBreakdown(affected, recurrence),
    impact_engine: impact.engine,
    is_solved: false,
    resolution_status: resolution,
    how_it_was_solved: null,
    how_it_was_solved_status: "unavailable" as DerivedStatus,
    logic_behind_fix: null,
    logic_behind_fix_status: "unavailable" as DerivedStatus,
    trigger_commit_sha: triggerSha,
    trigger_pr_number: run.triggerPr?.number ?? null,
    fix_commit_sha: null,
    fix_pr_number: null,
    first_seen_at: now,
    last_seen_at: now,
    resolved_at: null,
    recurrence_count: recurrence,
    evidence_refs: evidence,
  };
  const { error } = await db.from("consequence_memories").insert(row);
  if (error) throw new Error(error.message);

  await validateWithRust(context, {
    sourceKind: "incident",
    sourceRef: triggerSha ?? run.runId ?? run.runName,
    repository: run.repository,
    path: rootCause?.path ?? null,
    dependencies: impact.upstream.map((i) => i.label).slice(0, 20),
    severity: severity === "critical" ? "critical" : "high",
    outcome: "broke",
    occurredAt: run.occurredAt,
    lesson: why ?? previousError.summary,
    evidenceRefs: evidence,
  });
}

export async function listConsequenceRecords(args: {
  workspaceId: string;
  id?: string | undefined;
  repository?: string | undefined;
  isSolved?: boolean | undefined;
  resolutionStatus?: string | undefined;
  severity?: string | undefined;
  limit: number;
  offset: number;
}): Promise<{ records: ConsequenceMemoryRecord[]; total: number; note?: string }> {
  let query = db
    .from("consequence_memories")
    .select("*", { count: "exact" })
    .eq("workspace_id", args.workspaceId)
    .order("impact_count", { ascending: false })
    .order("last_seen_at", { ascending: false });
  if (args.id) query = query.eq("id", args.id);
  if (args.repository) query = query.eq("repository", args.repository);
  if (args.isSolved !== undefined) query = query.eq("is_solved", args.isSolved);
  if (args.resolutionStatus) query = query.eq("resolution_status", args.resolutionStatus);
  if (args.severity) query = query.eq("severity", args.severity);
  query = query.range(args.offset, args.offset + args.limit - 1);
  const { data, error, count } = await query;
  if (error) {
    return {
      records: [],
      total: 0,
      note: `consequence_memories unavailable: ${error.message} (apply migration 20261219000000_consequence_memories.sql)`,
    };
  }
  const records = ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row["id"] ?? ""),
    team_id: String(row["workspace_id"] ?? args.workspaceId),
    repo_id: String(row["repository"] ?? ""),
    repository: String(row["repository"] ?? ""),
    error_signature: String(row["error_signature"] ?? ""),
    severity: String(row["severity"] ?? "high"),
    previous_error: (row["previous_error"] as ConsequenceMemoryRecord["previous_error"]) ?? null,
    why_it_came: (row["why_it_came"] as string | null) ?? null,
    why_it_came_status: (row["why_it_came_status"] as DerivedStatus) ?? "pending_analysis",
    root_cause: (row["root_cause"] as ConsequenceMemoryRecord["root_cause"]) ?? null,
    root_cause_status: (row["root_cause_status"] as DerivedStatus) ?? "unavailable",
    dependencies: (row["dependencies"] as ConsequenceMemoryRecord["dependencies"]) ?? {
      upstream: [],
      downstream: [],
    },
    affected_items: (row["affected_items"] as AffectedItem[]) ?? [],
    impact_count: Number(row["impact_count"] ?? 0),
    impact_breakdown: (row["impact_breakdown"] as ConsequenceMemoryRecord["impact_breakdown"]) ?? {
      files: 0,
      modules: 0,
      endpoints: 0,
      repos: 0,
      prs: 0,
      ci_runs: 0,
    },
    impact_engine: (row["impact_engine"] as string | null) ?? null,
    is_solved: row["is_solved"] === true,
    resolution_status: (row["resolution_status"] as ResolutionStatus) ?? "open",
    how_it_was_solved:
      (row["how_it_was_solved"] as ConsequenceMemoryRecord["how_it_was_solved"]) ?? null,
    how_it_was_solved_status:
      (row["how_it_was_solved_status"] as DerivedStatus) ?? "unavailable",
    logic_behind_fix: (row["logic_behind_fix"] as string | null) ?? null,
    logic_behind_fix_status:
      (row["logic_behind_fix_status"] as DerivedStatus) ?? "unavailable",
    trigger_commit_sha: (row["trigger_commit_sha"] as string | null) ?? null,
    trigger_pr_number: (row["trigger_pr_number"] as number | null) ?? null,
    fix_commit_sha: (row["fix_commit_sha"] as string | null) ?? null,
    fix_pr_number: (row["fix_pr_number"] as number | null) ?? null,
    first_seen_at: String(row["first_seen_at"] ?? ""),
    last_seen_at: String(row["last_seen_at"] ?? ""),
    resolved_at: (row["resolved_at"] as string | null) ?? null,
    recurrence_count: Number(row["recurrence_count"] ?? 1),
    evidence_refs: (row["evidence_refs"] as string[]) ?? [],
  }));
  return { records, total: count ?? records.length };
}

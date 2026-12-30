import { githubAppConfigured, installationToken } from "@/lib/github-app-auth";
import { buildGuardComment, COMMENT_MARKER, LEGACY_COMMENT_MARKER } from "@/lib/pr-gate-comment";
import {
  checkForReport,
  postCheckRun,
  type CheckAnnotation,
  type GateCheck,
} from "@/lib/github-checks";
import {
  blastRadiusCheck,
  gateSummary,
  type BlastChange,
  type BlastReport,
  type GateVerdict,
} from "@/lib/blast-radius";
import { typeImpactOf, type TypeImpactReport } from "@/lib/type-impact";
import { shapeFromVerdict } from "@/lib/consequence-calibration";
import { loadParser, parseSource } from "@/lib/analysis/parse";
import { analyzeRepositoryLive, githubContent } from "@/lib/integrations/github";
import { consequenceForecast } from "@/lib/consequence-memory.server";
import { hashGraphSlice } from "@/lib/graph-slice-hash";
import { workspacesForRepository } from "@/lib/workspace-signals.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { indexAnalysis } from "@/lib/analysis/impact";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * The pull-request gate: when GitHub tells Napier a PR opened or updated, the
 * blast-radius check runs on the real diff and the verdict is posted back as
 * a check run — which branch protection can require. This is enforcement
 * inside the merge path itself, with zero repository configuration.
 */

const MAX_FILES = 18;
const MAX_DEPENDENTS = 10;
const SOURCE_EXTENSIONS = /\.(tsx?|mts|cts|jsx?|mjs|cjs)$/;

/** The strictness options that decide whether a nullability error is real. */
const STRICT_OPTIONS = [
  "strict",
  "strictNullChecks",
  "noImplicitAny",
  "strictFunctionTypes",
  "strictBindCallApply",
  "noImplicitThis",
  "alwaysStrict",
  "noUncheckedIndexedAccess",
  "exactOptionalPropertyTypes",
] as const;

function strictOptionsFrom(tsconfig: Record<string, unknown> | null) {
  const compilerOptions =
    tsconfig && typeof tsconfig["compilerOptions"] === "object"
      ? (tsconfig["compilerOptions"] as Record<string, unknown>)
      : null;
  if (!compilerOptions) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of STRICT_OPTIONS)
    if (typeof compilerOptions[key] === "boolean") out[key] = compilerOptions[key] as boolean;
  // Path aliases (@/…) must resolve or every aliased import is a false error.
  if (compilerOptions["paths"] && typeof compilerOptions["paths"] === "object")
    out["paths"] = compilerOptions["paths"];
  if (typeof compilerOptions["baseUrl"] === "string") out["baseUrl"] = compilerOptions["baseUrl"];
  return Object.keys(out).length ? out : undefined;
}

export type PrEvent = {
  action: string;
  repositoryFullName: string;
  installationId: string;
  pullNumber: number;
  headSha: string;
  baseSha: string;
  baseRef?: string;
};

/** Reads the parts of a pull_request webhook payload the gate needs. */
export function readPrEvent(payload: Record<string, unknown>): PrEvent | null {
  const repo = payload["repository"] as Record<string, unknown> | undefined;
  const pull = payload["pull_request"] as Record<string, unknown> | undefined;
  const installation = payload["installation"] as Record<string, unknown> | undefined;
  if (!repo || !pull || !installation) return null;
  const fullName = String(repo["full_name"] ?? "");
  const installationId = String(installation["id"] ?? "");
  const pullNumber = Number(pull["number"]);
  const head = (pull["head"] ?? {}) as Record<string, unknown>;
  const base = (pull["base"] ?? {}) as Record<string, unknown>;
  const headSha = String(head["sha"] ?? "");
  const baseSha = String(base["sha"] ?? "");
  if (!fullName || !installationId || !pullNumber || !headSha || !baseSha) return null;
  return {
    action: String(payload["action"] ?? ""),
    repositoryFullName: fullName,
    installationId,
    pullNumber,
    headSha,
    baseSha,
    baseRef: String(base["ref"] ?? "") || undefined,
  };
}

/** Only source files can carry an export surface worth gating. */
export function prSourceFiles(
  files: Array<{ filename?: string; status?: string; patch?: string }>,
) {
  return files
    .filter(
      (file) =>
        typeof file.filename === "string" &&
        SOURCE_EXTENSIONS.test(file.filename) &&
        file.status !== "removed",
    )
    .map((file) => file.filename as string)
    .slice(0, MAX_FILES);
}

type AnalysisRow = {
  repository_full_name: string;
  created_at: string;
  payload: { analysis?: RepoAnalysis; history?: RepoHistory } | null;
};

type GateAnalysis = { analysis: RepoAnalysis; history?: RepoHistory | undefined };

// Live analyses are tarball downloads (expensive); cache per isolate for
// ten minutes, same pattern the org route uses.
const liveGateAnalysisCache = new Map<string, { at: number; value: GateAnalysis }>();
const LIVE_GATE_ANALYSIS_TTL_MS = 10 * 60_000;

/**
 * The analysis the gate resolves dependents against: the latest stored
 * ingestion when one exists, otherwise a live analysis of the repository
 * with the installation token. App-installed repositories never pass
 * through the OAuth ingestion flow, so before this fallback the gate
 * threw "no analysis yet" on every PR — no verdict, no recorded
 * prediction, and consequence memory stayed empty forever.
 */
export async function loadGateAnalysis(
  repositoryFullName: string,
  token: string,
): Promise<GateAnalysis> {
  const { data, error } = await supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name, created_at, payload")
    .eq("repository_full_name", repositoryFullName)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error)
    throw new Error(`Could not load the analysis of ${repositoryFullName}: ${error.message}`);
  const row = (data ?? null) as AnalysisRow | null;
  if (row?.payload?.analysis?.files?.length) {
    return {
      analysis: row.payload.analysis,
      ...(row.payload.history ? { history: row.payload.history } : {}),
    };
  }
  const cached = liveGateAnalysisCache.get(repositoryFullName);
  if (cached && Date.now() - cached.at < LIVE_GATE_ANALYSIS_TTL_MS) return cached.value;
  const live = await analyzeRepositoryLive(token, repositoryFullName);
  if (!live.analysis?.files?.length)
    throw new Error(`Napier has no analysis of ${repositoryFullName} yet.`);
  const value: GateAnalysis = { analysis: live.analysis as RepoAnalysis };
  liveGateAnalysisCache.set(repositoryFullName, { at: Date.now(), value });
  return value;
}

async function fetchContents(
  token: string,
  owner: string,
  repo: string,
  paths: string[],
  ref: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const results = await Promise.all(
    paths.map(async (path) => {
      try {
        const file = await githubContent(token, owner, repo, path, ref);
        const content =
          file.encoding === "base64" && file.content
            ? Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8")
            : (file.content ?? "");
        return { path, content };
      } catch {
        return { path, content: null as string | null };
      }
    }),
  );
  for (const item of results) if (item.content !== null) out.set(item.path, item.content);
  return out;
}

/** tsconfig.json tolerantly: comments and trailing commas are legal there. */
function parseTsconfig(text: string): Record<string, unknown> | null {
  try {
    const stripped = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"'\\])\/\/.*$/gm, "$1")
      .replace(/,(\s*[}\]])/g, "$1");
    const parsed = JSON.parse(stripped) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The deep pass: does everything that used to compile still compile?
 * Fetches the repository's own tsconfig strictness and the unchanged
 * dependents of the changed files, then type-checks the before/after
 * difference against them. Returns null when nothing deep can be checked.
 */
async function deepTypeCheck(input: {
  token: string;
  owner: string;
  repo: string;
  headSha: string;
  analysis: RepoAnalysis;
  changes: BlastChange[];
}): Promise<TypeImpactReport | null> {
  let compilerOptions: Record<string, unknown> | undefined;
  let requestedPaths: string[] = [];
  try {
    const tsconfig = await githubContent(
      input.token,
      input.owner,
      input.repo,
      "tsconfig.json",
      input.headSha,
    );
    const text =
      tsconfig.encoding === "base64" && tsconfig.content
        ? Buffer.from(tsconfig.content.replace(/\n/g, ""), "base64").toString("utf8")
        : (tsconfig.content ?? "");
    compilerOptions = compilerOptionsFor({
      analysis: input.analysis,
      tsconfig: text ? parseTsconfig(text) : null,
    });
  } catch {
    // Without tsconfig the deep check uses a permissive default and says so.
    compilerOptions = compilerOptionsFor({ analysis: input.analysis, tsconfig: null });
  }

  const index = indexAnalysis(input.analysis);
  const changed = new Set(input.changes.map((change) => change.path));
  const wanted = new Set<string>();
  // The changed files' own imports come first: without them the changed
  // files themselves cannot resolve, and the whole check would be noise.
  for (const path of await importsOfChanges(input.changes))
    if (!changed.has(path)) wanted.add(path);
  // Then who imports the changed files, from the stored graph.
  for (const change of input.changes) {
    for (const edge of index.dependents.get(change.path) ?? [])
      if (!changed.has(edge.path) && !wanted.has(edge.path)) wanted.add(edge.path);
  }
  const paths = [...wanted].slice(0, MAX_DEPENDENTS);
  if (!paths.length) return null;

  const contextFiles = (
    await Promise.all(
      paths.map(async (path) => {
        try {
          const file = await githubContent(
            input.token,
            input.owner,
            input.repo,
            path,
            input.headSha,
          );
          const content =
            file.encoding === "base64" && file.content
              ? Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8")
              : (file.content ?? "");
          return content ? { path, content } : null;
        } catch {
          return null;
        }
      }),
    )
  ).filter((item): item is { path: string; content: string } => item !== null);
  if (!contextFiles.length) return null;
  requestedPaths = paths.slice(0, 12);

  return typeImpactOf({
    changes: input.changes,
    contextFiles,
    ...(compilerOptions ? { compilerOptions } : {}),
    repoPaths: (input.analysis.files ?? []).map((file) => file.path),
    budgetMs: 9_000,
    diagnostics: {
      aliasMap: compilerOptions?.["paths"] ? "loaded" : "missing",
      strictness: compilerOptions
        ? Object.keys(compilerOptions).length > 1
          ? "loaded"
          : "default"
        : "default",
      read: contextFiles.map((file) => file.path).join(" | "),
      wanted: requestedPaths.join(" | "),
    },
  });
}

/** Deep type-check evidence escalates the verdict and lands on the check run. */
function typecheckReason(deep: TypeImpactReport) {
  const runWith = deep.runWith ?? {};
  const read = runWith["read"] ? ` Read: ${runWith["read"]}.` : "";
  return `Type check ran with alias map ${runWith["aliasMap"] ?? "unknown"}, strictness ${runWith["strictness"] ?? "unknown"}, cwd ${runWith["cwd"] ?? "unknown"}, ${deep.compared.changes} change(s) against ${deep.compared.contextFiles} dependent(s).${read}`;
}
function escalateWithTypecheck(report: BlastReport, deep: TypeImpactReport): BlastReport {
  let verdict: GateVerdict = report.verdict;
  if (deep.introduced.length) verdict = "block";
  else if (
    report.verdict === "clear" &&
    (deep.changedFileErrors.length || deep.signatureChanges.length)
  )
    verdict = "warn";
  const reasons = [...report.reasons];
  reasons.push(`NOTE · ${typecheckReason(deep)}`);
  for (const item of deep.introduced.slice(0, 6))
    reasons.push(
      `BLOCK · ${item.path}:${item.line} no longer compiles: ${item.message} (type check)`,
    );
  for (const item of deep.changedFileErrors.slice(0, 4))
    reasons.push(
      `WARN · ${item.path}:${item.line} the changed file no longer compiles: ${item.message} (type check)`,
    );
  for (const item of deep.signatureChanges.slice(0, 6))
    reasons.push(
      `WARN · ${item.path} · ${item.export} changed type: ${item.before} → ${item.after} (behaviour may change while still compiling)`,
    );
  return { ...report, verdict, reasons };
}

/** Type-check findings become annotations on the exact lines that break. */
function typeAnnotations(deep: TypeImpactReport): CheckAnnotation[] {
  const annotations: CheckAnnotation[] = [];
  for (const item of deep.introduced.slice(0, 20))
    annotations.push({
      path: item.path,
      start_line: Math.max(1, item.line),
      end_line: Math.max(1, item.line),
      annotation_level: "failure",
      message: `${item.message} (type check)`,
    });
  for (const item of deep.changedFileErrors.slice(0, 10))
    annotations.push({
      path: item.path,
      start_line: Math.max(1, item.line),
      end_line: Math.max(1, item.line),
      annotation_level: "warning",
      message: `${item.message} (type check)`,
    });
  return annotations;
}

/**
 * The strictness and alias options for the deep check. When the repository's
 * own tsconfig cannot be read, the alias map is derived from the analysis —
 * a repo whose files live under src/ follows the "@/x → src/x" convention —
 * so a missing file never manufactures module errors.
 */
function compilerOptionsFor(input: {
  analysis: RepoAnalysis;
  tsconfig: Record<string, unknown> | null;
}) {
  const fromTsconfig = strictOptionsFrom(input.tsconfig);
  if (fromTsconfig?.["paths"]) return fromTsconfig;
  const hasSrc = (input.analysis.files ?? []).some((file) => file.path.startsWith("src/"));
  return {
    ...(fromTsconfig ?? {}),
    ...(hasSrc ? { paths: { "@/*": ["./src/*"] } } : {}),
  };
}

/**
 * The changed files' own imports, as repository paths. Parsed from the diff
 * itself — never from the stored analysis, which may predate the changed
 * file — so the deep check is never starved of the modules it depends on.
 * Candidates that do not exist fail the fetch harmlessly.
 */
async function importsOfChanges(changes: BlastChange[]) {
  await loadParser();
  const join = (base: string, relative: string) => {
    const parts = base ? base.split("/") : [];
    for (const segment of relative.split("/")) {
      if (segment === "." || segment === "") continue;
      if (segment === "..") parts.pop();
      else parts.push(segment);
    }
    return parts.join("/");
  };
  const out = new Set<string>();
  for (const change of changes) {
    const content = change.before ?? change.after;
    if (!content) continue;
    try {
      const parsed = parseSource(change.path, content);
      for (const ref of parsed.imports) {
        if (!ref.specifier.startsWith(".") && !ref.specifier.startsWith("@/")) continue;
        const dir = change.path.includes("/")
          ? change.path.slice(0, change.path.lastIndexOf("/"))
          : "";
        const raw = ref.specifier.startsWith("@/")
          ? `src/${ref.specifier.slice(2)}`
          : join(dir, ref.specifier.replace(/^\.\.?\//, ""));
        out.add(`${raw}.ts`);
        out.add(`${raw}/index.ts`);
      }
    } catch {
      // A file that cannot be parsed contributes no imports; the rest still runs.
    }
  }
  return [...out];
}

/**
 * The value, delivered where the person already is: in the pull request itself.
 * A reviewer never has to open Napier to learn what this change will break —
 * the evidence is a comment on the diff they are already reading. One comment
 * per pull request is updated in place, so it never becomes noise.
 */
async function postPullRequestComment(
  token: string,
  owner: string,
  repo: string,
  pullNumber: number,
  body: string,
) {
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "napier-software-intelligence",
  };
  const existing = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${pullNumber}/comments?per_page=100`,
    { headers },
  ).then((response) =>
    response.ok
      ? (response.json() as Promise<Array<{ id: number; body?: string }>>)
      : ([] as Array<{ id: number; body?: string }>),
  );
  const prior = existing.find(
    (comment) =>
      (comment.body ?? "").includes(COMMENT_MARKER) ||
      (comment.body ?? "").includes(LEGACY_COMMENT_MARKER),
  );

  if (prior)
    await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/comments/${prior.id}`,
      {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ body }),
      },
    ).catch(() => undefined);
  else
    await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${pullNumber}/comments`,
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ body }),
      },
    ).catch(() => undefined);
}

/** Runs the gate on a pull request and posts the verdict as a check run. */
export async function gatePullRequest(event: PrEvent): Promise<{ skipped: boolean }> {
  if (!githubAppConfigured()) return { skipped: true };
  if (!["opened", "synchronize", "reopened"].includes(event.action)) return { skipped: true };
  const startedAt = Date.now();
  const [owner, repo] = event.repositoryFullName.split("/");
  if (!owner || !repo) return { skipped: true };
  const token = await installationToken(event.installationId);
  const files = await (async () => {
    const response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${event.pullNumber}/files?per_page=100`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "napier-software-intelligence",
        },
      },
    );
    if (!response.ok)
      throw new Error(`Could not read the pull request files (${response.status}).`);
    return (await response.json()) as Array<{ filename?: string; status?: string }>;
  })();

  const paths = prSourceFiles(files);
  const posting = async (check: GateCheck) =>
    postCheckRun(token.token, owner, repo, event.headSha, check);

  if (!paths.length) {
    await posting(
      checkForReport({
        verdict: "clear",
        reasons: ["No gated source files changed in this pull request."],
        changes: [],
        breaks: [],
        impact: {
          level: "Low",
          runtimeDependents: 0,
          typeOnlyDependents: 0,
          entrypoints: [],
          tests: [],
        },
        crossRepo: {
          importers: [],
          contractsTouched: 0,
          crossRepoConsumers: [],
          services: [],
          resources: [],
        },
        consequence: null,
        verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
        needsReanalysis: false,
        limitations: [],
      }),
    );
    return { skipped: false };
  }

  const [beforeMap, afterMap] = await Promise.all([
    fetchContents(token.token, owner, repo, paths, event.baseSha),
    fetchContents(token.token, owner, repo, paths, event.headSha),
  ]);
  const changes: BlastChange[] = [];
  for (const path of paths) {
    const after = afterMap.get(path);
    if (after === undefined) continue; // deleted in this PR: nothing to gate
    const before = beforeMap.get(path);
    changes.push({ path, ...(before !== undefined ? { before } : {}), after });
  }
  if (!changes.length) throw new Error("The changed files could not be read from either ref.");

  const gateAnalysis = await loadGateAnalysis(event.repositoryFullName, token.token);
  const workspaceIds = await workspacesForRepository(event.repositoryFullName).catch(() => []);
  const firstPath = changes[0]!.path;
  const consequence = workspaceIds[0]
    ? await consequenceForecast(workspaceIds[0], event.repositoryFullName, firstPath).catch(
        () => null,
      )
    : null;

  const report = await blastRadiusCheck({
    analysis: gateAnalysis.analysis,
    history: gateAnalysis.history,
    repository: event.repositoryFullName,
    changes,
    consequence: consequence?.lesson
      ? {
          headline: consequence.headline,
          riskMultiplier: consequence.riskMultiplier,
          confidence: consequence.confidence,
        }
      : null,
  });

  // The verdict also lands on the pull request itself, where the reviewer
  // already is, so nobody has to come to Napier to get the value.
  try {
    await postPullRequestComment(
      token.token,
      owner,
      repo,
      event.pullNumber,
      buildGuardComment({
        verdict: report.verdict,
        reasons: report.reasons,
        breaks: report.breaks.map((item) => item.path),
        impact: { tests: report.impact.tests },
        consequence: consequence?.lesson
          ? {
              headline: consequence.headline,
              lesson: consequence.lesson.lesson,
              breaks: consequence.lesson.breaks,
              resolved: consequence.lesson.resolved,
              confidence: consequence.lesson.confidence,
            }
          : null,
      }),
    );
  } catch (error) {
    console.error("[pr-gate] comment failed", error instanceof Error ? error.message : error);
  }

  // The check itself is a prediction on this exact commit; CI on the same sha
  // resolves it in the consequence ledger.
  if (workspaceIds[0])
    try {
      await (
        supabaseAdmin as unknown as {
          from(name: string): {
            insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
          };
        }
      )
        .from("nykst_activation_events")
        .insert({
          session_id: `gate-${event.repositoryFullName}-${event.headSha.slice(0, 40)}`,
          github_user_id: null,
          event: "change_reviewed",
          props: {
            repository: event.repositoryFullName,
            path: firstPath,
            paths: changes.map((change) => change.path).slice(0, 10),
            ref: event.headSha,
            prNumber: event.pullNumber,
            ...(event.baseRef ? { branch: event.baseRef } : {}),
            ...(() => {
              const graphSliceHash = hashGraphSlice(
                gateAnalysis.analysis,
                changes.map((c) => c.path),
              );
              return graphSliceHash ? { graphSliceHash } : {};
            })(),
            verdict: report.verdict,
            source: "pr-gate",
            // Measured webhook-to-verdict latency: the speed proof the
            // Scorecard publishes (median across gated PRs), never estimated.
            latencyMs: Date.now() - startedAt,
            // The calibrated-predictor instrumentation: what the gate claimed,
            // in the shape the calibration reads back out.
            ...(() => {
              const shape = shapeFromVerdict({
                verdict: report.verdict,
                blastLevel: report.impact.level,
                breaks: report.breaks.length,
                certain: report.breaks.filter((item) => item.certainty === "certain").length,
                evidenced: report.breaks.filter((item) => item.certainty === "evidenced").length,
                possible: report.breaks.filter((item) => item.certainty === "possible").length,
                typed: report.breaks.filter((item) => item.certainty === "type-only").length,
              });
              return {
                predictedBreak: shape.predictedBreak,
                confidence: shape.confidence,
                blastLevel: shape.blastLevel,
                breaks: shape.breaks,
                certain: shape.certain,
                evidenced: shape.evidenced,
                possible: shape.possible,
                typed: shape.typed,
              };
            })(),
          },
          path: "/api/webhooks/github",
          created_at: new Date().toISOString(),
        });
    } catch {
      // Recording a prediction must never fail the gate.
    }

  await posting(checkForReport(report));
  console.info(
    `[pr-gate] ${event.repositoryFullName}#${event.pullNumber} -> ${report.verdict} (${gateSummary(report)})`,
  );

  // The deep pass: the symbol-level verdict is already on the PR; type-check
  // evidence is merged into the same check run so nothing is posted twice.
  try {
    await posting({
      conclusion: "neutral",
      title: "type check running…",
      summary: "Napier is diffing this change against the import graph and the TypeScript checker.",
      annotations: [],
    });
    const deep = await deepTypeCheck({
      token: token.token,
      owner,
      repo,
      headSha: event.headSha,
      analysis: gateAnalysis.analysis,
      changes,
    });
    if (!deep) {
      // Honesty: a silent skip would read as "the deep check found nothing".
      await posting({
        conclusion: "neutral",
        title: "deep check could not run",
        summary:
          "The blast-radius check passed at symbol level, but no dependents or imports could be read for the deep type check — so type breakage was not assessed on this pull request.",
        annotations: [],
      });
      return { skipped: false };
    }
    const escalated = escalateWithTypecheck(report, deep);
    await posting(checkForReport(escalated, typeAnnotations(deep)));
    console.info(
      `[pr-gate] ${event.repositoryFullName}#${event.pullNumber} -> ${escalated.verdict} after type check (${deep.introduced.length} call-site error(s), ${deep.signatureChanges.length} signature change(s))`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[pr-gate] type check failed", message);
    // A deep check that cannot run must be visible, never a silent downgrade.
    try {
      await posting({
        conclusion: "neutral",
        title: "type check unavailable",
        summary: `The blast-radius check passed at symbol level, but the deeper type check could not run: ${message.slice(0, 500)}. Treat this verdict as symbol-level only.`,
        annotations: [],
      });
    } catch {
      // Reporting the failure must never break the gate itself.
    }
  }
  return { skipped: false };
}

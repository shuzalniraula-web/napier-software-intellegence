/**
 * Three-Stage Change Intelligence Loop — the server core.
 *
 * Stage 1 (pre-write): build a deterministic packet for candidate targets —
 * blast radius (imports + HTTP routes + GraphQL fields, via the dependency
 * model), recorded lessons touching those paths, invariants, and guardrails.
 * Stage 2 (during write): the packet is handed to whatever agent edits next
 * (MCP tool, Build Space, or a human) with its packet id + graph slice hash.
 * Stage 3 (post-write): the actual diff is verified against that packet and
 * the deterministic blast gate, scored 0–100 with explicit sub-scores, and
 * fitted artifacts are persisted. A bounded repair loop (max 2 attempts)
 * re-scores revised diffs and escalates to a human instead of looping.
 *
 * Every number here is derived from stored analysis or the blast gate over
 * exact before/after contents. Nothing is invented: a path with no recorded
 * lesson is reported as unmeasured, a stale packet (graph slice moved since
 * it was issued) is rejected and regenerated, never silently reused.
 */
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { blastRadiusCheck, type BlastChange, type BlastReport } from "@/lib/blast-radius";
import { buildDependencyModel, type DepItem } from "@/lib/dependency-model";
import type { GraphNode } from "@/lib/graph-data";
import { hashGraphSlice } from "@/lib/graph-slice-hash";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { pathMatches } from "@/lib/part-health";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";
import { loadWorkspaceContext } from "@/lib/team-workspaces.server";
import { consequenceOverview } from "@/lib/consequence-memory.server";
import { loadRepoScorecard } from "@/lib/scorecard-ledger.server";

export type LoopAnalysis = { repository: string; analysis: RepoAnalysis; history?: RepoHistory };

export type PacketFileRef = { path: string; repository?: string; via?: string };

export type PreWritePacket = {
  packetId: string;
  version: 1;
  createdAt: string;
  repository: string;
  targets: string[];
  analyzedRef: string | null;
  graphSliceHash: string | null;
  blast: {
    structuralLevel: "Low" | "Moderate" | "High" | "Critical";
    dependents: PacketFileRef[];
    dependentCount: number;
    dependencies: PacketFileRef[];
  };
  memory: {
    hits: Array<{
      path: string | null;
      kind: ConsequenceLesson["kind"];
      title: string;
      headline: string;
      breakRatePercent: number;
      resolved: number;
      breaks: number;
    }>;
    headline: string;
  };
  invariants: string[];
  guardrails: { allowedPaths: string[]; maxAttempts: number };
  limits: string[];
};

export type FitStatus = "fit" | "marginal" | "unfit" | "repairing" | "resolved" | "escalated";

export type FitResult = {
  fitId: string;
  packetId: string;
  repository: string;
  changedPaths: string[];
  overall: number;
  partial: boolean;
  scores: {
    dependencyFit: number | null;
    memoryAlignment: number;
    invariantCompliance: number;
    blastRadiusContainment: number;
  };
  verdict: "clear" | "warn" | "block" | null;
  breaks: Array<{ path: string; importing: string; exports: string[] }>;
  unexpectedPaths: string[];
  repairInstructions: string[];
  status: FitStatus;
  attempt: number;
  maxAttempts: number;
  scoreBefore: number | null;
  scoreAfter: number | null;
  previousFitId: string | null;
  limits: string[];
};

const MAX_ATTEMPTS = 2;
export const REPAIR_FIT_THRESHOLD = 80;

function shaId(prefix: string, data: unknown): string {
  return `${prefix}-${createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16)}`;
}

const clampScore = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function safePaths(raw: unknown, limit = 20): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const p = typeof item === "string" ? item.trim().replace(/\\/g, "/").replace(/^\.\//, "") : "";
    if (!p || p.includes("..") || p.startsWith("/") || p.length > 400) continue;
    if (!out.includes(p)) out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

export function parseBlastChanges(raw: unknown): BlastChange[] {
  if (!Array.isArray(raw)) return [];
  const out: BlastChange[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const paths = safePaths([row["path"]], 1);
    if (!paths.length) continue;
    const before = typeof row["before"] === "string" ? row["before"] : undefined;
    const after = typeof row["after"] === "string" ? row["after"] : undefined;
    if (before !== undefined && before.length > 200_000) throw new Error("A changed file exceeds the 200KB check limit.");
    if (after !== undefined && after.length > 200_000) throw new Error("A changed file exceeds the 200KB check limit.");
    out.push({ path: paths[0]!, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
  }
  return out;
}

function lessonHitsFor(
  lessons: ConsequenceLesson[],
  repository: string,
  targets: string[],
): PreWritePacket["memory"]["hits"] {
  return lessons
    .filter((l) => l.repository === repository)
    .filter(
      (l) =>
        !l.path ||
        targets.some((t) => pathMatches(t, l.path!) || pathMatches(l.path!, t)),
    )
    .slice(0, 10)
    .map((l) => ({
      path: l.path,
      kind: l.kind,
      title: l.title,
      headline: l.lesson,
      breakRatePercent: l.breakRatePercent,
      resolved: l.resolved,
      breaks: l.breaks,
    }));
}

function packetFileRefs(items: DepItem[]): PacketFileRef[] {
  return items.slice(0, 30).map((item) => {
    const sep = item.id.indexOf("\0");
    const repo = item.repoFull ?? (sep > 0 ? item.id.slice(0, sep) : undefined);
    const ref: PacketFileRef = { path: item.label };
    if (repo) ref.repository = repo;
    if (item.sub) ref.via = item.sub;
    return ref;
  });
}

export function buildPreWritePacket(input: {
  repository: string;
  targets: string[];
  analyses: LoopAnalysis[];
  lessons: ConsequenceLesson[];
}): PreWritePacket {
  const targets = [...new Set(input.targets)].slice(0, 20);
  const primary = input.analyses.find((a) => a.repository === input.repository) ?? input.analyses[0];
  const node: GraphNode =
    targets.length === 1
      ? {
          id: "packet-target",
          label: targets[0]!,
          kind: "file",
          summary: "",
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { services: 0, modules: 0, files: 1, teams: 0, level: "Low" },
          expandable: false,
          repo: input.repository,
          detail: {
            path: targets[0]!,
            language: "",
            loc: 0,
            classes: [],
            functions: [],
            tests: [],
            history: [],
          },
        }
      : {
          id: "packet-targets",
          label: targets[0] ?? input.repository,
          kind: "module",
          summary: "",
          owners: [],
          dependencies: [],
          dependents: [],
          blast: { services: 0, modules: 0, files: targets.length, teams: 0, level: "Low" },
          expandable: true,
          repo: input.repository,
          analysisRef: { type: "file", key: targets[0] ?? "", paths: targets },
        };
  const model = buildDependencyModel(node, {
    contextRows: input.analyses.map((a) => ({
      repository_full_name: a.repository,
      context: { analysis: a.analysis },
    })),
  });
  const dependents = packetFileRefs(model.usedBy);
  const dependencies = packetFileRefs(model.groups.flatMap((g) => g.items));
  const hits = lessonHitsFor(input.lessons, input.repository, targets);
  const dependentCount = model.usedBy.length;
  const structuralLevel: PreWritePacket["blast"]["structuralLevel"] =
    dependentCount > 25 ? "Critical" : dependentCount > 6 ? "High" : dependentCount > 0 ? "Moderate" : "Low";
  const graphSliceHash = primary ? hashGraphSlice(primary.analysis, targets) : null;
  const allowedPaths = [
    ...new Set([
      ...targets,
      ...dependents.map((d) => d.path),
      ...dependencies.filter((d) => !d.repository || d.repository === input.repository).map((d) => d.path),
    ]),
  ];
  const invariants: string[] = [];
  for (const hit of hits) {
    if (hit.kind === "protected-path" || hit.kind === "blind-spot")
      invariants.push(`${hit.kind} ${hit.path ?? input.repository}: ${hit.headline}`);
  }
  if (dependentCount > 0)
    invariants.push(
      `Preserve the export surface used by ${dependentCount} dependent file(s) — dependents break on removed or re-shaped exports.`,
    );
  const packetId = shaId("packet", {
    repository: input.repository,
    targets: [...targets].sort(),
    graphSliceHash,
    dependents: dependents.map((d) => `${d.repository ?? input.repository}\0${d.path}`).sort(),
  });
  return {
    packetId,
    version: 1,
    createdAt: new Date().toISOString(),
    repository: input.repository,
    targets,
    analyzedRef: primary?.analysis.ref ?? null,
    graphSliceHash,
    blast: { structuralLevel, dependents, dependentCount, dependencies },
    memory: {
      hits,
      headline: hits.length
        ? `${hits.length} recorded lesson(s) touch these paths — read them before editing.`
        : "No recorded lesson touches these paths yet — history here is unmeasured, not clean.",
    },
    invariants: invariants.slice(0, 8),
    guardrails: { allowedPaths, maxAttempts: MAX_ATTEMPTS },
    limits: [
      "Blast radius is structural, from the stored analysis: imports, HTTP caller→route matches and GraphQL operation→field matches.",
      "Memory hits come only from observed prediction→CI outcome pairs. Absence means unmeasured, never safe.",
      ...(input.analyses.length <= 1
        ? ["Single-repository packet: cross-repository chains appear when this work is loaded in a team workspace with the other repositories analyzed."]
        : []),
      ...(graphSliceHash ? [] : ["No graph slice hash could be computed for these targets — the packet is anchored to the analyzed ref only."]),
    ],
  };
}

export function scoreFit(input: {
  packet: PreWritePacket;
  changes: BlastChange[];
  blastReport: BlastReport | null;
  lessons: ConsequenceLesson[];
  attempt: number;
  fitSeed: string;
  previousFitId?: string | null;
  scoreBefore?: number | null;
}): FitResult {
  const changedPaths = [...new Set(input.changes.map((c) => c.path))];
  const allowed = new Set(input.packet.guardrails.allowedPaths);
  const unexpectedPaths = changedPaths.filter((p) => !allowed.has(p));
  const report = input.blastReport;
  const breaks = (report?.breaks ?? []).map((b) => ({ path: b.path, importing: b.importing, exports: b.exports }));

  const dependencyFit = report
    ? clampScore((report.verdict === "clear" ? 100 : report.verdict === "warn" ? 60 : 10) - breaks.length * 3)
    : null;

  const conflicts = input.lessons.filter(
    (l) =>
      l.repository === input.packet.repository &&
      (l.kind === "protected-path" || l.kind === "blind-spot") &&
      (!l.path || changedPaths.some((p) => pathMatches(p, l.path!) || pathMatches(l.path!, p))),
  );
  const memoryAlignment = clampScore(100 - conflicts.length * 20);
  const invariantCompliance = clampScore(
    100 -
      unexpectedPaths.length * 15 -
      (report?.verdict === "block" ? 40 : report?.verdict === "warn" ? 15 : 0),
  );
  const blastRadiusContainment = clampScore(100 - unexpectedPaths.length * 20);

  const weighted: Array<[number | null, number]> = [
    [dependencyFit, 0.4],
    [memoryAlignment, 0.25],
    [invariantCompliance, 0.2],
    [blastRadiusContainment, 0.15],
  ];
  const weightSum = weighted.reduce((sum, [v, w]) => sum + (v === null ? 0 : w), 0);
  const overall =
    weightSum > 0
      ? clampScore(weighted.reduce((sum, [v, w]) => sum + (v === null ? 0 : v * w), 0) / weightSum)
      : 0;

  const repairInstructions: string[] = [];
  const seenInstr = new Set<string>();
  const instruct = (s: string) => {
    if (!seenInstr.has(s)) {
      seenInstr.add(s);
      repairInstructions.push(s);
    }
  };
  for (const b of breaks.slice(0, 5))
    instruct(
      b.exports.length
        ? `Keep or restore export(s) ${b.exports.join(", ")} used by ${b.path} — or update that importer in the same change.`
        : `Update importer ${b.path} for the export surface this change reshapes.`,
    );
  for (const p of unexpectedPaths)
    instruct(`Changes outside the packet guardrail: ${p}. Either fold it into the target set (regenerate the packet) or revert it.`);
  for (const l of conflicts.slice(0, 3))
    instruct(`Recorded lesson on ${l.path ?? input.packet.repository} (${l.kind}): ${l.title} — ${l.lesson}`);
  if (report?.verdict === "warn")
    for (const r of report.reasons.slice(0, 2)) instruct(`Gate warning: ${r}`);

  const status: FitStatus = overall >= REPAIR_FIT_THRESHOLD ? "fit" : overall >= 50 ? "marginal" : "unfit";
  return {
    fitId: shaId("fit", {
      packetId: input.packet.packetId,
      attempt: input.attempt,
      seed: input.fitSeed,
      changedPaths: [...changedPaths].sort(),
      overall,
      breaks: breaks.map((b) => b.path).sort(),
    }),
    packetId: input.packet.packetId,
    repository: input.packet.repository,
    changedPaths,
    overall,
    partial: dependencyFit === null,
    scores: { dependencyFit, memoryAlignment, invariantCompliance, blastRadiusContainment },
    verdict: report?.verdict ?? null,
    breaks,
    unexpectedPaths,
    repairInstructions,
    status,
    attempt: input.attempt,
    maxAttempts: input.packet.guardrails.maxAttempts,
    scoreBefore: input.scoreBefore ?? null,
    scoreAfter: overall,
    previousFitId: input.previousFitId ?? null,
    limits: [
      "Fit is scored against this packet's guardrails, recorded lessons, and the deterministic blast gate over the exact before/after contents.",
      ...(dependencyFit === null
        ? ["No before/after contents were scored, so dependency fit is unmeasured and the overall score is partial — it is not a pass."]
        : []),
      "Napier did not run tests or deploy. CI remains authoritative for the outcome that will confirm or refute this fit.",
    ],
  };
}

/** Bounded repair decision: a revised diff that reaches the fit threshold is
 *  resolved; exhausting maxAttempts below it escalates to a human. */
export function repairDecision(input: {
  previous: { fitId: string; overall: number; attempt: number };
  nextOverall: number;
  maxAttempts: number;
}): { status: FitStatus; attempt: number; scoreBefore: number; scoreAfter: number; previousFitId: string } {
  const attempt = input.previous.attempt + 1;
  const status: FitStatus =
    input.nextOverall >= REPAIR_FIT_THRESHOLD
      ? "resolved"
      : attempt >= input.maxAttempts
        ? "escalated"
        : "repairing";
  return {
    status,
    attempt,
    scoreBefore: input.previous.overall,
    scoreAfter: input.nextOverall,
    previousFitId: input.previous.fitId,
  };
}

/* --------------------------- loading & persistence --------------------------- */

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function loadOwnAnalysis(userId: string, repository: string): Promise<LoopAnalysis> {
  const { data, error } = await supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name, payload")
    .eq("provider", "github")
    .eq("provider_user_id", userId)
    .eq("repository_full_name", repository)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not load repository analysis: ${error.message}`);
  const payload = (data?.payload ?? {}) as { analysis?: RepoAnalysis; history?: RepoHistory };
  if (!data || !payload.analysis?.files)
    throw new Error(`No analysis found for ${repository}. Connect and analyze it in Napier first.`);
  return { repository: String(data.repository_full_name), analysis: payload.analysis, ...(payload.history ? { history: payload.history } : {}) };
}

export type LoopContext = {
  analyses: LoopAnalysis[];
  lessons: ConsequenceLesson[];
  workspaceId: string | null;
};

export async function loadLoopContext(input: {
  userId: string;
  repository: string;
  workspaceId?: string | null;
}): Promise<LoopContext> {
  if (input.workspaceId) {
    const rows = await loadWorkspaceContext(input.workspaceId);
    const analyses: LoopAnalysis[] = [];
    for (const row of rows ?? []) {
      const r = recordOf(row);
      const repo = String(r["repository_full_name"] ?? "");
      const analysis = recordOf(recordOf(r["context"])["analysis"]) as unknown as RepoAnalysis;
      if (repo && analysis?.files?.length) analyses.push({ repository: repo, analysis });
    }
    if (!analyses.some((a) => a.repository === input.repository))
      throw new Error(`No analysis found for ${input.repository} in this workspace. Connect and analyze it first.`);
    let lessons: ConsequenceLesson[] = [];
    try {
      lessons = (await consequenceOverview(input.workspaceId)).lessons;
    } catch {
      lessons = [];
    }
    return { analyses, lessons, workspaceId: input.workspaceId };
  }
  const primary = await loadOwnAnalysis(input.userId, input.repository);
  let lessons: ConsequenceLesson[] = [];
  try {
    lessons = (await loadRepoScorecard(input.userId, input.repository, [])).lessons;
  } catch {
    lessons = [];
  }
  return { analyses: [primary], lessons, workspaceId: null };
}

async function persistLoopEvent(input: {
  sessionId: string;
  userId: string;
  event: string;
  props: Record<string, unknown>;
}): Promise<boolean> {
  try {
    const { error } = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
        };
      }
    )
      .from("nykst_activation_events")
      .insert({
        session_id: input.sessionId,
        github_user_id: input.userId,
        event: input.event,
        props: input.props,
        path: "/api/change-intelligence",
        created_at: new Date().toISOString(),
      });
    return !error;
  } catch {
    return false;
  }
}

async function loadStoredLoopEvent(
  sessionId: string,
): Promise<{ props: Record<string, unknown>; userId: string | null } | null> {
  const { data } = await (
    supabaseAdmin as unknown as {
      from(name: string): {
        select(cols: string): {
          eq(col: string, val: string): {
            order(col: string, opts: { ascending: boolean }): {
              limit(n: number): Promise<{ data: Array<Record<string, unknown>> | null }>;
            };
          };
        };
      }
    }
  )
    .from("nykst_activation_events")
    .select("props, github_user_id")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: false })
    .limit(1);
  const row = data?.[0];
  if (!row) return null;
  return {
    props: recordOf(row["props"]),
    userId: typeof row["github_user_id"] === "string" ? row["github_user_id"] : null,
  };
}

function authorizeStored(
  stored: { props: Record<string, unknown>; userId: string | null },
  userId: string,
  workspaceId: string | null,
): boolean {
  if (stored.userId && stored.userId === userId) return true;
  const ws = stored.props["workspaceId"];
  return Boolean(workspaceId && typeof ws === "string" && ws === workspaceId);
}

/* ------------------------------ runners ------------------------------ */

export async function runPreWrite(
  ctx: LoopContext,
  input: { userId: string; repository: string; targets: string[] },
): Promise<{ packet: PreWritePacket; persisted: boolean }> {
  const packet = buildPreWritePacket({
    repository: input.repository,
    targets: input.targets,
    analyses: ctx.analyses,
    lessons: ctx.lessons,
  });
  const persisted = await persistLoopEvent({
    sessionId: packet.packetId,
    userId: input.userId,
    event: "prewrite_packet",
    props: { ...packet, workspaceId: ctx.workspaceId },
  });
  return { packet, persisted };
}

async function blastFor(
  ctx: LoopContext,
  repository: string,
  changes: BlastChange[],
): Promise<BlastReport> {
  const primary = ctx.analyses.find((a) => a.repository === repository) ?? ctx.analyses[0]!;
  return blastRadiusCheck({
    analysis: primary.analysis,
    ...(primary.history ? { history: primary.history } : {}),
    repository,
    changes,
    teamRepos: ctx.analyses
      .filter((a) => a.repository !== repository)
      .map((a) => ({ repository: a.repository, analysis: a.analysis })),
  });
}

export type VerifyOutcome =
  | { ok: true; fit: FitResult; persisted: boolean; predictionRecorded: boolean }
  | { ok: false; stale: true; packet: PreWritePacket };

export async function runVerify(
  ctx: LoopContext,
  input: {
    userId: string;
    repository: string;
    packet: PreWritePacket;
    changes: BlastChange[];
    /** Landing identity (commit sha / PR number) when the caller knows it.
     *  With one, this verify becomes a ledger prediction that the real CI
     *  outcome will resolve exactly — the loop feeding consequence memory.
     *  Without one it stays a what-if score and records nothing. */
    ref?: string | null;
    prNumber?: number | null;
  },
): Promise<VerifyOutcome> {
  const fresh = buildPreWritePacket({
    repository: input.repository,
    targets: input.packet.targets,
    analyses: ctx.analyses,
    lessons: ctx.lessons,
  });
  if (fresh.packetId !== input.packet.packetId) return { ok: false, stale: true, packet: fresh };
  const hasContents = input.changes.some((c) => c.before !== undefined || c.after !== undefined);
  const report = hasContents ? await blastFor(ctx, input.repository, input.changes) : null;
  const fit = scoreFit({
    packet: fresh,
    changes: input.changes,
    blastReport: report,
    lessons: ctx.lessons,
    attempt: 0,
    fitSeed: randomBytes(6).toString("hex"),
  });
  const persisted = await persistLoopEvent({
    sessionId: fit.fitId,
    userId: input.userId,
    event: "fit_scored",
    props: { ...fit, workspaceId: ctx.workspaceId },
  });
  let predictionRecorded = false;
  if (hasContents && (input.ref || typeof input.prNumber === "number")) {
    const changedPaths = fit.changedPaths;
    predictionRecorded = await persistLoopEvent({
      sessionId: shaId("loop", {
        packetId: fresh.packetId,
        repository: input.repository,
        changedPaths,
        ref: input.ref ?? null,
        prNumber: input.prNumber ?? null,
        graphSliceHash: fresh.graphSliceHash,
      }),
      userId: input.userId,
      event: "change_reviewed",
      props: {
        repository: input.repository,
        path: changedPaths[0] ?? fresh.targets[0] ?? "",
        paths: changedPaths.slice(0, 10),
        verdict: fit.verdict ?? (fit.overall >= REPAIR_FIT_THRESHOLD ? "clear" : fit.overall >= 50 ? "warn" : "block"),
        predictedBreak: fit.overall < REPAIR_FIT_THRESHOLD,
        score: fit.overall,
        ...(input.ref ? { ref: input.ref } : {}),
        ...(typeof input.prNumber === "number" ? { prNumber: input.prNumber } : {}),
        ...(fresh.graphSliceHash ? { graphSliceHash: fresh.graphSliceHash } : {}),
        packetId: fresh.packetId,
        fitId: fit.fitId,
        source: "change-loop",
      },
    });
  }
  return { ok: true, fit, persisted, predictionRecorded };
}

/** Pure promotion record: the exact ledger prediction a what-if fit becomes
 *  once attached to a landing ref/PR. Exported for tests; the deterministic
 *  session id means re-promoting the same fit+ref records the same
 *  prediction identity (the scorecard loader dedupes exact ref/PR pairs). */
export function buildPromotionPrediction(input: {
  repository: string;
  fitId: string;
  packetId: string;
  changedPaths: string[];
  overall: number;
  verdict: string | null;
  ref?: string | null;
  prNumber?: number | null;
}): { sessionId: string; props: Record<string, unknown> } {
  const ref = input.ref?.trim() ? input.ref.trim().slice(0, 80) : null;
  const prNumber =
    typeof input.prNumber === "number" && Number.isInteger(input.prNumber) && input.prNumber > 0
      ? input.prNumber
      : null;
  return {
    sessionId: shaId("loop", {
      packetId: input.packetId,
      repository: input.repository,
      changedPaths: input.changedPaths,
      ref,
      prNumber,
      graphSliceHash: null,
    }),
    props: {
      repository: input.repository,
      path: input.changedPaths[0] ?? "",
      paths: input.changedPaths.slice(0, 10),
      verdict:
        input.verdict ??
        (input.overall >= REPAIR_FIT_THRESHOLD ? "clear" : input.overall >= 50 ? "warn" : "block"),
      predictedBreak: input.overall < REPAIR_FIT_THRESHOLD,
      score: input.overall,
      ...(ref ? { ref } : {}),
      ...(prNumber ? { prNumber } : {}),
      packetId: input.packetId,
      fitId: input.fitId,
      source: "change-loop-promoted",
    },
  };
}

/**
 * Promote an exploratory what-if fit into a tracked consequence prediction.
 * The what-if itself recorded nothing in the ledger (by design); promotion
 * is the explicit act of attaching it to a real landing ref/PR, after which
 * the CI outcome on that ref resolves it like any other prediction.
 */
export async function promoteWhatIfToPrediction(
  ctx: LoopContext,
  input: {
    userId: string;
    repository: string;
    fitId: string;
    ref?: string | null;
    prNumber?: number | null;
  },
): Promise<
  | { ok: true; promoted: true; predictionRecorded: boolean; fitId: string; packetId: string; predictionSessionId: string }
  | { ok: false; error: string }
> {
  const ref = input.ref?.trim() ? input.ref.trim().slice(0, 80) : null;
  const prNumber =
    typeof input.prNumber === "number" && Number.isInteger(input.prNumber) && input.prNumber > 0
      ? input.prNumber
      : null;
  if (!ref && !prNumber)
    return { ok: false, error: "Pass ref (commit sha) and/or prNumber to promote a what-if fit." };
  const stored = await loadStoredLoopEvent(input.fitId);
  if (!stored || !authorizeStored(stored, input.userId, ctx.workspaceId))
    return { ok: false, error: "Fit artifact not found for this caller. Verify the diff first, then promote that fit." };
  const props = stored.props;
  const fitRepository = typeof props["repository"] === "string" ? props["repository"] : "";
  if (fitRepository && fitRepository !== input.repository)
    return { ok: false, error: "That fit belongs to a different repository." };
  const changedPaths = Array.isArray(props["changedPaths"])
    ? props["changedPaths"].filter((p): p is string => typeof p === "string")
    : [];
  const prediction = buildPromotionPrediction({
    repository: input.repository,
    fitId: input.fitId,
    packetId: typeof props["packetId"] === "string" ? props["packetId"] : "",
    changedPaths,
    overall: typeof props["overall"] === "number" ? props["overall"] : 0,
    verdict: typeof props["verdict"] === "string" ? props["verdict"] : null,
    ref,
    prNumber,
  });
  const predictionRecorded = await persistLoopEvent({
    sessionId: prediction.sessionId,
    userId: input.userId,
    event: "change_reviewed",
    props: prediction.props,
  });
  return {
    ok: true,
    promoted: true,
    predictionRecorded,
    fitId: input.fitId,
    packetId: typeof props["packetId"] === "string" ? props["packetId"] : "",
    predictionSessionId: prediction.sessionId,
  };
}

export type RepairOutcome =
  | { ok: true; fit: FitResult; persisted: boolean; refused?: boolean }
  | { ok: false; stale: true; packet: PreWritePacket }
  | { ok: false; error: string };

export async function runRepair(
  ctx: LoopContext,
  input: {
    userId: string;
    repository: string;
    packet: PreWritePacket;
    fitId: string;
    changes: BlastChange[];
  },
): Promise<RepairOutcome> {
  const stored = await loadStoredLoopEvent(input.fitId);
  if (!stored || !authorizeStored(stored, input.userId, ctx.workspaceId))
    return { ok: false, error: "Fit artifact not found for this caller. Verify the diff first, then repair against that fit id." };
  const prev = stored.props;
  const prevFit: FitResult = {
    fitId: input.fitId,
    packetId: String(prev["packetId"] ?? ""),
    repository: input.repository,
    changedPaths: [],
    overall: typeof prev["overall"] === "number" ? prev["overall"] : 0,
    partial: Boolean(prev["partial"]),
    scores: {
      dependencyFit: null,
      memoryAlignment: 0,
      invariantCompliance: 0,
      blastRadiusContainment: 0,
    },
    verdict: null,
    breaks: [],
    unexpectedPaths: [],
    repairInstructions: [],
    status: "unfit",
    attempt: typeof prev["attempt"] === "number" ? prev["attempt"] : 0,
    maxAttempts: MAX_ATTEMPTS,
    scoreBefore: null,
    scoreAfter: null,
    previousFitId: null,
    limits: [],
  };
  if (prevFit.packetId !== input.packet.packetId)
    return { ok: false, error: "That fit belongs to a different pre-write packet. Regenerate the packet and verify again." };
  if (prevFit.attempt >= MAX_ATTEMPTS)
    return {
      ok: true,
      refused: true,
      persisted: false,
      fit: {
        ...prevFit,
        status: "escalated",
        repairInstructions: [
          `Repair budget exhausted (${MAX_ATTEMPTS} attempts, last score ${prevFit.overall}). A human must review this change before it proceeds — the loop does not retry on its own.`,
        ],
      },
    };
  const fresh = buildPreWritePacket({
    repository: input.repository,
    targets: input.packet.targets,
    analyses: ctx.analyses,
    lessons: ctx.lessons,
  });
  if (fresh.packetId !== input.packet.packetId) return { ok: false, stale: true, packet: fresh };
  const hasContents = input.changes.some((c) => c.before !== undefined || c.after !== undefined);
  const report = hasContents ? await blastFor(ctx, input.repository, input.changes) : null;
  const scored = scoreFit({
    packet: fresh,
    changes: input.changes,
    blastReport: report,
    lessons: ctx.lessons,
    attempt: prevFit.attempt + 1,
    fitSeed: randomBytes(6).toString("hex"),
    previousFitId: prevFit.fitId,
    scoreBefore: prevFit.overall,
  });
  const decision = repairDecision({
    previous: { fitId: prevFit.fitId, overall: prevFit.overall, attempt: prevFit.attempt },
    nextOverall: scored.overall,
    maxAttempts: fresh.guardrails.maxAttempts,
  });
  const fit: FitResult = {
    ...scored,
    status: decision.status,
    attempt: decision.attempt,
    scoreBefore: decision.scoreBefore,
    scoreAfter: decision.scoreAfter,
    previousFitId: decision.previousFitId,
    ...(decision.status === "escalated"
      ? {
          repairInstructions: [
            `Still below the fit threshold (${REPAIR_FIT_THRESHOLD}) after ${decision.attempt} repair attempt(s) — escalate to a human reviewer instead of looping.`,
            ...scored.repairInstructions,
          ],
        }
      : {}),
  };
  const persisted = await persistLoopEvent({
    sessionId: fit.fitId,
    userId: input.userId,
    event: "repair_attempt",
    props: { ...fit, workspaceId: ctx.workspaceId },
  });
  return { ok: true, fit, persisted };
}

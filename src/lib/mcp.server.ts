import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { runAnalysisTool, str, TOOLS, type AnalysisSnapshot } from "@/lib/analysis/tools";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";
import { buildRepositoryGraph } from "@/lib/repository-graph";
import { reviewChange } from "@/lib/change-intelligence";
import { blastRadiusCheck, gateSummary, type BlastChange } from "@/lib/blast-radius";
import {
  loadLoopContext,
  parseBlastChanges,
  promoteWhatIfToPrediction,
  runPreWrite,
  runRepair,
  runVerify,
  safePaths,
  type LoopContext,
  type PreWritePacket,
} from "@/lib/change-intelligence.server";
import {
  containsSecretMaterial,
  diffFileContent,
  loadWorkspaceContext,
  type TeamIdentity,
} from "@/lib/team-workspaces.server";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";
import { appendDecision } from "@/lib/decision-ledger.server";
import { consequenceForecast, consequenceOutstanding, consequenceOverview } from "@/lib/consequence-memory.server";
import { retuneScore } from "@/lib/neural-consequence";
import { loadWorkspacePolicy } from "@/lib/workspace-policy.server";
import { hashGraphSlice } from "@/lib/graph-slice-hash";
import { isProtected, DEFAULT_POLICY, type WorkspacePolicy } from "@/lib/workspace-policy";
import { mcpCorsHeaders, userForOauthToken } from "@/lib/mcp-oauth.server";
import { loadMonitoringSnapshot, runRegisteredProbe } from "@/lib/monitoring.server";

/**
 * A stateless Model Context Protocol server (streamable HTTP, JSON responses) that
 * exposes the latest repository analysis to AI coding tools.
 */

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "napier", title: "Napier software graph", version: "0.1.0" };
const TOKEN_PREFIX = "napier_";
/** Tokens minted before the rename start with nyk_ — they stay valid. */
const LEGACY_TOKEN_PREFIX = "nyk_";
const hasNapierTokenPrefix = (token: string) =>
  token.startsWith(TOKEN_PREFIX) || token.startsWith(LEGACY_TOKEN_PREFIX);

const insertSignal = (row: Record<string, unknown>) =>
  (
    supabaseAdmin as unknown as {
      from(name: string): {
        insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
      };
    }
  )
    .from("workspace_signals")
    .insert(row);

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createAccessToken(user: { id: number; login: string }, label: string) {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const { data, error } = await supabaseAdmin
    .from("mcp_access_tokens")
    .insert({
      provider: "github",
      provider_user_id: String(user.id),
      provider_username: user.login,
      label: label.slice(0, 80) || "AI coding tool",
      token_hash: hashToken(token),
      token_prefix: token.slice(0, 10),
    })
    .select("id, label, token_prefix, created_at")
    .single();
  if (error) throw new Error(`Could not create access token: ${error.message}`);
  return { token, record: data };
}

export async function listAccessTokens(userId: number) {
  const { data, error } = await supabaseAdmin
    .from("mcp_access_tokens")
    .select("id, label, token_prefix, created_at, last_used_at")
    .eq("provider", "github")
    .eq("provider_user_id", String(userId))
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not list access tokens: ${error.message}`);
  return data ?? [];
}

export async function revokeAccessToken(userId: number, id: string) {
  const { error } = await supabaseAdmin
    .from("mcp_access_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("provider_user_id", String(userId));
  if (error) throw new Error(`Could not revoke access token: ${error.message}`);
}

async function userForToken(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  // OAuth access tokens (Claude/ChatGPT connectors) identify the same user;
  // static napier_ tokens below remain for coding tools that send headers.
  const oauthUser = userForOauthToken(token);
  if (oauthUser) return oauthUser;
  if (!hasNapierTokenPrefix(token)) return null;
  const { data } = await supabaseAdmin
    .from("mcp_access_tokens")
    .select("id, provider_user_id, provider_username")
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null)
    .maybeSingle();
  if (!data) return null;
  void supabaseAdmin
    .from("mcp_access_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id)
    .then(() => undefined);
  return data;
}

/** The MCP caller behind a request (nyk_ token or OAuth), for HTTP routes that
    accept the same scoped credentials as the MCP endpoint (monitoring API). */
export async function authenticateMcpUser(request: Request) {
  return userForToken(request);
}

export async function loadSnapshot(userId: string, repository?: string): Promise<AnalysisSnapshot> {
  let query = supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name, created_at, payload")
    .eq("provider", "github")
    .eq("provider_user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (repository) query = query.eq("repository_full_name", repository);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`Could not load repository analysis: ${error.message}`);
  if (!data)
    throw new Error(
      repository
        ? `No analysis found for ${repository}. Connect it in Napier first.`
        : "No repository has been analyzed yet. Connect one in Napier first.",
    );
  const payload = (data.payload ?? {}) as { analysis?: RepoAnalysis; history?: RepoHistory };
  if (!payload.analysis?.files)
    throw new Error(
      `${data.repository_full_name} was ingested before code analysis existed. Press "Re-analyze" in Napier.`,
    );
  return {
    repository_full_name: data.repository_full_name,
    created_at: data.created_at,
    analysis: payload.analysis,
    history: payload.history,
  };
}

async function listRepositories(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name, created_at")
    .eq("provider", "github")
    .eq("provider_user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Could not list repositories: ${error.message}`);
  const latest = new Map<string, string>();
  for (const row of data ?? [])
    if (!latest.has(row.repository_full_name)) latest.set(row.repository_full_name, row.created_at);
  return [...latest.entries()].map(([repository, analyzed_at]) => ({ repository, analyzed_at }));
}

/* --------------------------------- tools --------------------------------- */

const ARTIFACT_TOOL = {
  name: "napier_latest_artifact",
  title: "Latest guarded artifact",
  description:
    "Returns the most recent reviewed or review-required artifacts from this user's Napier workspace — up to five, newest first — each with its guard verdict, score, owner and the CI-authoritative limit. Use them before acting on a change so the agent works from the same evidence as the team.",
  inputSchema: {
    type: "object",
    properties: { workspaceId: { type: "string" } },
    annotations: { readOnlyHint: true },
  },
};

async function latestArtifact(userId: string, workspaceId?: string) {
  const members = await supabaseAdmin
    .from("team_workspace_members")
    .select("workspace_id")
    .eq("github_user_id", userId)
    .order("joined_at", { ascending: false })
    .limit(100);
  if (members.error) throw new Error(`Could not load your workspaces: ${members.error.message}`);
  const ids = (members.data ?? []).map((row) => String(row.workspace_id));
  const target = workspaceId ? ids.find((id) => id === workspaceId) : ids[0];
  if (!target) throw new Error("No Napier workspace is available to this token.");

  const { data, error } = await supabaseAdmin
    .from("team_workspace_code_drafts")
    .select(
      "id, workspace_id, repository_full_name, path, prompt, review_status, review_note, reviewed_by_github_login, created_at, updated_at",
    )
    .eq("workspace_id", target)
    .in("review_status", ["reviewed", "changes_requested"])
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw new Error(`Could not load artifacts: ${error.message}`);
  const artifacts = (data ?? []).map((draft) => {
    const match = /Napier guard: (\w+) · score (\d+)/.exec(draft.review_note ?? "");
    return {
      id: draft.id,
      repository: draft.repository_full_name,
      path: draft.path,
      prompt: String(draft.prompt).slice(0, 300),
      reviewStatus: draft.review_status,
      verdict: match?.[1] ?? null,
      score: match?.[2] ? Number(match[2]) : null,
      reviewNote: draft.review_note,
      reviewedBy: draft.reviewed_by_github_login,
      createdAt: draft.created_at,
    };
  });
  return {
    workspaceId: target,
    artifacts,
    guarded: artifacts.length > 0,
    limits: ["CI is authoritative. Napier did not run tests or deploy this change."],
  };
}

const CONSEQUENCE_TOOL = {
  name: "napier_consequence",
  title: "Company consequence memory",
  description:
    "Returns what actually happened before on a file or directory, and what Napier learned from it: break rate, whether the guard was right, the trusted owner of the lesson, and the guard adjustment it implies. Call this before editing any path, and quote the lesson back to the user. This is shared company memory across every agent and human, not a guess from the current source.",
  inputSchema: {
    type: "object",
    properties: {
      repository: { type: "string" },
      path: { type: "string" },
      workspaceId: { type: "string" },
    },
    required: ["repository", "path"],
    annotations: { readOnlyHint: true },
  },
};

async function consequenceMemory(
  userId: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const repository = str(args["repository"]);
  const path = str(args["path"]);
  if (!repository || !path) throw new Error("A repository and path are required.");
  const workspaceId = await resolveWorkspace(userId, str(args["workspaceId"]) || undefined);
  const forecast = await consequenceForecast(workspaceId, repository, path);
  const overview = await consequenceOverview(workspaceId).catch(() => null);
  const lesson = forecast.lesson;
  // Closed loop, observed: an agent (or a human) inherited a company lesson.
  // This is the event that proves the memory left the board and reached an
  // agent, so the scorecard can count inheritances instead of asserting them.
  if (lesson && lesson.resolved > 0) {
    try {
      await (
        supabaseAdmin as unknown as {
          from(name: string): { insert(row: Record<string, unknown>): Promise<{ error: unknown }> };
        }
      )
        .from("nykst_activation_events")
        .insert({
          session_id: `inherit-${repository}-${path}`.slice(0, 64),
          github_user_id: userId,
          event: "lesson_inherited",
          props: {
            workspaceId,
            repository,
            path,
            kind: lesson.kind,
            confidence: lesson.confidence,
            breaks: lesson.breaks,
            resolved: lesson.resolved,
            source: "nykst_consequence",
          },
          path: "/api/mcp",
          created_at: new Date().toISOString(),
        });
    } catch {
      // Recording an inheritance must never fail the read.
    }
  }
  return {
    workspaceId,
    repository,
    path,
    matched: forecast.matched,
    scope: forecast.scope,
    headline: forecast.headline,
    detail: forecast.detail,
    basis: forecast.basis,
    breakProbability: forecast.breakProbability,
    confidence: forecast.confidence,
    suggestedRiskMultiplier: forecast.riskMultiplier,
    lesson: lesson
      ? {
          kind: lesson.kind,
          title: lesson.title,
          lesson: lesson.lesson,
          reviews: lesson.reviews,
          resolved: lesson.resolved,
          breaks: lesson.breaks,
          caught: lesson.caught,
          misses: lesson.misses,
          falseAlarms: lesson.falseAlarms,
          breakRatePercent: lesson.breakRatePercent,
          baseRatePercent: Math.round(lesson.baseRate * 100),
          lift: lesson.lift,
          // The calibrated predictor: this path's break rate with its interval
          // and the gate's own accuracy on exactly this group of changes.
          calibration: lesson.calibration
            ? {
                resolved: lesson.calibration.resolved,
                breaks: lesson.calibration.breaks,
                breakRatePercent: lesson.calibration.breakRate
                  ? Math.round(lesson.calibration.breakRate.center * 100)
                  : null,
                intervalPoints: lesson.calibration.breakRate
                  ? Math.round(
                      (lesson.calibration.breakRate.high - lesson.calibration.breakRate.low) * 50,
                    )
                  : null,
                gateRightPercent: lesson.calibration.gateRightPercent,
                accuracyPercent:
                  lesson.calibration.accuracy === null
                    ? null
                    : Math.round(lesson.calibration.accuracy * 100),
                confidenceScore:
                  lesson.calibration.brier === null
                    ? null
                    : Number((1 - lesson.calibration.brier).toFixed(2)),
                misses: lesson.calibration.misses,
                falseAlarms: lesson.calibration.falseAlarms,
              }
            : null,
          evidenceRefs: lesson.evidenceRefs,
          firstAt: lesson.firstAt,
          lastAt: lesson.lastAt,
        }
      : null,
    companyMemory: overview?.summary ?? null,
    industryBenchmark: forecast.industry
      ? {
          matched: !forecast.matched,
          headline: forecast.industry.headline,
          detail: forecast.industry.detail,
          breakRatePercent: forecast.industry.breakRatePercent,
          catchRatePercent: forecast.industry.catchRatePercent,
          samples: forecast.industry.samples,
          outcomes: forecast.industry.outcomes,
          companies: forecast.industry.companies,
          note: "An anonymised industry benchmark across Napier companies — your own history always takes precedence when it exists.",
        }
      : null,
    limits: [
      "Napier learned this from observed reviews and observed CI/deploy outcomes only.",
      "CI is authoritative. Napier did not run tests or deploy this change.",
    ],
  };
}

const BLAST_RADIUS_TOOL = {
  name: "napier_blast_radius",
  title: "Blast-radius gate",
  description:
    "The deterministic impact check to run before writing any edit: give the exact before and after file contents (or just paths) and it returns a verdict with evidence — which exports this change removes or re-shapes, which importing files break, the runtime dependents, entrypoints and tests, cross-repo consumers, and what company consequence memory says about these paths. Call it before every edit; a block verdict means STOP — do not write the file, do not commit, do not push until you fix the change or update the importers.",
  inputSchema: {
    type: "object",
    properties: {
      repository: { type: "string" },
      workspaceId: { type: "string" },
      ref: {
        type: "string",
        description:
          "the commit (sha) this check covers. Recorded as a consequence prediction so the real CI outcome on this exact commit resolves it.",
      },
      changes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            path: { type: "string" },
            before: { type: "string" },
            after: { type: "string" },
          },
          required: ["path"],
        },
      },
      paths: { type: "array", items: { type: "string" } },
    },
    required: ["repository"],
    annotations: { readOnlyHint: true },
  },
};

async function blastRadius(identity: TeamIdentity, args: Record<string, unknown>) {
  const repository = str(args["repository"]);
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
    throw new Error("A valid repository is required.");
  const changes: BlastChange[] = [];
  if (Array.isArray(args["changes"]))
    for (const entry of args["changes"]) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Record<string, unknown>;
      const path = str(row["path"]);
      if (!path || path.includes("..") || path.startsWith("/")) continue;
      const before = typeof row["before"] === "string" ? row["before"] : undefined;
      const after = typeof row["after"] === "string" ? row["after"] : undefined;
      if (before === undefined && after === undefined) continue;
      changes.push({
        path,
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
      });
    }
  if (Array.isArray(args["paths"]))
    for (const raw of args["paths"]) {
      const path = str(raw);
      if (path && !path.includes("..") && !path.startsWith("/")) changes.push({ path });
    }
  if (!changes.length) throw new Error("Pass changes (with before/after contents) or paths.");

  const snapshot = await loadSnapshot(identity.id, repository);

  // Cross-repo and consequence context when the caller belongs to a workspace.
  let teamRepos: { repository: string; analysis: RepoAnalysis }[] = [];
  let workspaceId: string | null = null;
  try {
    workspaceId = await resolveWorkspace(identity.id, str(args["workspaceId"]) || undefined);
    const rows = await loadWorkspaceContext(workspaceId);
    teamRepos = (rows ?? [])
      .map((row) => {
        const context =
          typeof (row as { context?: unknown }).context === "object" &&
          (row as { context?: unknown }).context !== null
            ? ((row as { context: Record<string, unknown> }).context as Record<string, unknown>)
            : {};
        const analysis = context["analysis"] as RepoAnalysis | undefined;
        if (!analysis?.files?.length) return null;
        const name = String((row as { repository_full_name?: unknown }).repository_full_name ?? "");
        return name && name !== repository ? { repository: name, analysis } : null;
      })
      .filter((item): item is { repository: string; analysis: RepoAnalysis } => item !== null);
  } catch {
    // Single-repo gate still applies without a workspace.
  }

  const firstPath = changes[0]!.path;
  // Closed loop: a gated check on a named commit is a prediction with a ref.
  // When CI reports on that same sha, the ledger resolves it exactly.
  const ref = str(args["ref"]) || null;
  if (workspaceId && ref) {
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
          session_id: `gate-${repository}-${ref.slice(0, 40)}`,
          github_user_id: identity.id,
          event: "change_reviewed",
          props: {
            repository,
            path: firstPath,
            paths: changes.map((change) => change.path).slice(0, 10),
            ref,
            ...(() => {
              const graphSliceHash = hashGraphSlice(
                snapshot.analysis,
                changes.map((c) => c.path),
              );
              return graphSliceHash ? { graphSliceHash } : {};
            })(),
            source: "gate",
          },
          path: "/api/mcp",
          created_at: new Date().toISOString(),
        });
    } catch {
      // Recording a prediction must never fail the gate.
    }
  }
  const [consequence, outstanding] = workspaceId
    ? await Promise.all([
        consequenceForecast(workspaceId, repository, firstPath).catch(() => null),
        consequenceOutstanding(workspaceId, repository, firstPath).catch(() => null),
      ])
    : [null, null];

  const report = await blastRadiusCheck({
    analysis: snapshot.analysis,
    history: snapshot.history,
    repository,
    changes,
    teamRepos,
    consequence: consequence?.lesson
      ? {
          headline: consequence.headline,
          riskMultiplier: consequence.riskMultiplier,
          confidence: consequence.confidence,
        }
      : null,
  });

  return {
    repository,
    repositoryFullName: snapshot.repository_full_name,
    commit: snapshot.analysis.ref,
    analyzedAt: snapshot.created_at,
    ...(workspaceId ? { workspaceId } : {}),
    verdict: report.verdict,
    summary: gateSummary(report),
    reasons: report.reasons,
    changes: report.changes,
    breaks: report.breaks,
    impact: report.impact,
    crossRepo: report.crossRepo,
    consequence: consequence
      ? {
          matched: consequence.matched,
          headline: consequence.headline,
          detail: consequence.detail,
          riskMultiplier: consequence.riskMultiplier,
          confidence: consequence.confidence,
          lesson: consequence.lesson?.lesson ?? null,
        }
      : null,
    verification: report.verification,
    needsReanalysis: report.needsReanalysis,
    outstandingPredictions: outstanding
      ? {
          pending: outstanding.pending,
          oldestAt: outstanding.oldestAt,
          note:
            outstanding.pending > 0
              ? `${outstanding.pending} change(s) proposed on this path never got a CI outcome recorded — treat history here as incomplete.`
              : "Every change proposed on this path has a recorded outcome.",
        }
      : null,
    limitations: [
      ...report.limitations,
      "Deterministic over the stored analysis and exact contents — no tests were run, nothing was deployed.",
      "A clear verdict means no dependent imports or calls a removed or re-shaped export; it does not prove behaviour is unchanged.",
      ...(report.needsReanalysis
        ? ["This repository's analysis predates named-import capture: some breaks are module-level. Press Re-analyze in Napier for exact import bindings."]
        : []),
    ],
  };
}

const LOOP_TOOLS = [
  {
    name: "napier_pre_write",
    title: "Pre-write impact packet",
    description:
      "Stage 1 of the change-intelligence loop: before writing any code, pass the files you plan to touch and get a deterministic packet — transitive blast radius (imports, HTTP routes, GraphQL fields, cross-repository included), recorded lessons for those paths, invariants to preserve, and the guardrail path set. Call this BEFORE editing, then pass the exact packet back to napier_verify_fit after you edit. If the graph moved since the packet was issued, verify returns a fresh packet instead of scoring against a stale one.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string" },
        paths: { type: "array", items: { type: "string" } },
        path: { type: "string" },
        workspaceId: { type: "string" },
      },
      required: ["repository"],
      annotations: { readOnlyHint: true },
    },
  },
  {
    name: "napier_verify_fit",
    title: "Verify diff fit",
    description:
      "Stage 3 of the loop: after editing, pass the packet from napier_pre_write plus your exact changes (path, before, after) and get a Fit Score 0–100 with sub-scores — dependency fit from the blast gate, memory alignment against recorded lessons, invariant compliance and blast-radius containment against the packet guardrails — plus targeted repair instructions. A score below 80 means fix the named breaks and call napier_repair_fit; never claim tests passed from this score.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string" },
        workspaceId: { type: "string" },
        ref: {
          type: "string",
          description:
            "commit sha this change will land as. With it (or prNumber), this verify is recorded as a consequence prediction that the real CI outcome on that ref resolves exactly.",
        },
        prNumber: { type: "number" },
        packet: { type: "object" },
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              before: { type: "string" },
              after: { type: "string" },
            },
            required: ["path"],
          },
        },
      },
      required: ["repository", "packet", "changes"],
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  },
  {
    name: "napier_repair_fit",
    title: "Repair fit (bounded)",
    description:
      "Re-score a revised diff against the same packet after applying repair instructions. At most 2 repair attempts: reaching fit score 80+ resolves the loop; still below it after the budget escalates to a human reviewer with the full attempt history. Pass the fitId from napier_verify_fit (or the last repair) and the revised changes.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string" },
        workspaceId: { type: "string" },
        packet: { type: "object" },
        fitId: { type: "string" },
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              before: { type: "string" },
              after: { type: "string" },
            },
            required: ["path"],
          },
        },
      },
      required: ["repository", "packet", "fitId", "changes"],
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  },
];

async function loopContextFor(
  identity: TeamIdentity,
  args: Record<string, unknown>,
): Promise<{ repository: string; workspaceId: string | null; ctx: LoopContext }> {
  const repository = str(args["repository"]);
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
    throw new Error("A valid repository is required.");
  let workspaceId: string | null = null;
  try {
    workspaceId = await resolveWorkspace(identity.id, str(args["workspaceId"]) || undefined);
  } catch {
    workspaceId = null;
  }
  const ctx = await loadLoopContext({ userId: identity.id, repository, workspaceId });
  return { repository, workspaceId, ctx };
}

function packetFromArgs(args: Record<string, unknown>): PreWritePacket {
  const raw = args["packet"];
  if (!raw || typeof raw !== "object") throw new Error("Pass the packet returned by napier_pre_write.");
  const record = raw as Record<string, unknown>;
  const targets = safePaths(record["targets"]);
  if (typeof record["packetId"] !== "string" || !targets.length)
    throw new Error("Pass the packet returned by napier_pre_write (packetId + targets).");
  return { ...record, targets } as unknown as PreWritePacket;
}

async function preWrite(identity: TeamIdentity, args: Record<string, unknown>) {
  const paths = safePaths([
    ...(Array.isArray(args["paths"]) ? args["paths"] : []),
    ...(typeof args["path"] === "string" ? [args["path"]] : []),
  ]);
  if (!paths.length) throw new Error("Pass paths (the files you plan to touch) to napier_pre_write.");
  const { repository, ctx } = await loopContextFor(identity, args);
  const { packet, persisted } = await runPreWrite(ctx, { userId: identity.id, repository, targets: paths });
  return {
    stage: "pre-write" as const,
    persisted,
    packet,
    nextStep:
      "Edit only within packet.guardrails.allowedPaths where possible. When done, call napier_verify_fit with this exact packet and your changes (path + before + after).",
  };
}

async function verifyFit(identity: TeamIdentity, args: Record<string, unknown>) {
  const packet = packetFromArgs(args);
  const changes = parseBlastChanges(args["changes"]);
  if (!changes.length) throw new Error("Pass changes with exact before/after contents to napier_verify_fit.");
  const { repository, ctx } = await loopContextFor(identity, args);
  const prRaw = args["prNumber"];
  const outcome = await runVerify(ctx, {
    userId: identity.id,
    repository,
    packet,
    changes,
    ref: str(args["ref"]).slice(0, 80) || null,
    prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
  });
  if (!outcome.ok)
    return {
      stage: "verify" as const,
      stale: true as const,
      packet: outcome.packet,
      message:
        "The graph moved since this packet was issued, so it was not scored. Use this fresh packet for your edit, then verify again.",
    };
  return {
    stage: "verify" as const,
    persisted: outcome.persisted,
    predictionRecorded: outcome.predictionRecorded,
    fit: outcome.fit,
    nextStep:
      outcome.fit.overall >= 80
        ? "Fit accepted. Still run the covering tests yourself and record the change with napier_propose_change — CI remains authoritative."
        : "Fix the named breaks using fit.repairInstructions, then call napier_repair_fit with this fitId and the revised changes (bounded: 2 attempts, then human escalation).",
  };
}

async function repairFit(identity: TeamIdentity, args: Record<string, unknown>) {
  const packet = packetFromArgs(args);
  const fitId = str(args["fitId"]);
  if (!fitId) throw new Error("Pass the fitId returned by napier_verify_fit.");
  const changes = parseBlastChanges(args["changes"]);
  if (!changes.length) throw new Error("Pass the revised changes (path + before + after) to napier_repair_fit.");
  const { repository, ctx } = await loopContextFor(identity, args);
  const outcome = await runRepair(ctx, { userId: identity.id, repository, packet, fitId, changes });
  if (!outcome.ok) {
    if ("stale" in outcome && outcome.stale)
      return {
        stage: "repair" as const,
        stale: true as const,
        packet: outcome.packet,
        message:
          "The graph moved since this packet was issued. Use this fresh packet, re-verify the current diff, then repair against the new fit.",
      };
    throw new Error((outcome as { error: string }).error);
  }
  return {
    stage: "repair" as const,
    persisted: outcome.persisted,
    refused: Boolean(outcome.refused),
    fit: outcome.fit,
    nextStep:
      outcome.fit.status === "resolved"
        ? "Repair resolved the fit. Run the covering tests yourself and record the change with napier_propose_change."
        : outcome.fit.status === "escalated"
          ? "Repair budget exhausted — stop and escalate to a human reviewer with this fit history. Do not keep retrying."
          : "Still below fit threshold. Apply the remaining repairInstructions and call napier_repair_fit again within the attempt budget.",
  };
}

const PROMOTE_TOOL = {
  name: "napier_promote_what_if",
  title: "Promote a what-if fit to a tracked prediction",
  description:
    "A verify without a ref/PR is exploratory and records nothing in the consequence ledger. Once that change is actually landing, promote its fitId here with the real ref (commit sha) and/or prNumber: the fit becomes a tracked prediction that the CI outcome on that ref resolves exactly, with exact-ref deduplication against any direct verify of the same landing.",
  inputSchema: {
    type: "object",
    properties: {
      repository: { type: "string" },
      workspaceId: { type: "string" },
      fitId: { type: "string", description: "what-if fit id returned by napier_verify_fit" },
      whatIfId: { type: "string", description: "alias for fitId" },
      ref: { type: "string", description: "commit sha the change lands as" },
      prNumber: { type: "number" },
    },
    required: ["repository", "fitId"],
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
};

async function promoteWhatIf(identity: TeamIdentity, args: Record<string, unknown>) {
  const fitId = str(args["fitId"]) || str(args["whatIfId"]);
  if (!fitId) throw new Error("Pass the fitId returned by napier_verify_fit.");
  const prRaw = args["prNumber"];
  const { repository, ctx } = await loopContextFor(identity, args);
  const outcome = await promoteWhatIfToPrediction(ctx, {
    userId: identity.id,
    repository,
    fitId,
    ref: str(args["ref"]).slice(0, 80) || null,
    prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
  });
  if (!outcome.ok) throw new Error(outcome.error);
  return {
    stage: "promote" as const,
    promoted: true as const,
    predictionRecorded: outcome.predictionRecorded,
    fitId: outcome.fitId,
    packetId: outcome.packetId,
    predictionSessionId: outcome.predictionSessionId,
    nextStep:
      "Recorded as a tracked prediction. The CI outcome on that ref will resolve it and feed consequence memory. Still run the covering tests yourself — promotion is not a test run.",
  };
}

const WRITE_TOOLS = [
  {
    name: "napier_share_finding",
    title: "Share a finding with Napier",
    description:
      "Record a finding from your coding agent into Napier company memory. It becomes available to Co Work agents and the workspace Signals feed immediately. Use it when you discover a risk, decision, incident or reason behind code.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        detail: { type: "string" },
        repository: { type: "string" },
        path: { type: "string" },
        workspaceId: { type: "string" },
      },
      required: ["title", "detail"],
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  },
  {
    name: "napier_propose_change",
    title: "Propose a guarded change in Virtual Coding",
    description:
      "Send code you wrote to Napier as a reviewed draft. Napier runs its safety guard on the exact file, records the verdict, and makes the proposal visible to Co Work. Pass the full before and after file contents; Napier never claims it ran tests or deployed.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string" },
        path: { type: "string" },
        before: { type: "string" },
        after: { type: "string" },
        prompt: { type: "string" },
        workspaceId: { type: "string" },
      },
      required: ["repository", "path", "after", "prompt"],
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
  },
];

async function resolveWorkspace(userId: string, workspaceId?: string) {
  const members = await supabaseAdmin
    .from("team_workspace_members")
    .select("workspace_id")
    .eq("github_user_id", userId)
    .order("joined_at", { ascending: false })
    .limit(100);
  if (members.error) throw new Error(`Could not load your workspaces: ${members.error.message}`);
  const ids = (members.data ?? []).map((row) => String(row.workspace_id));
  const target = workspaceId ? ids.find((id) => id === workspaceId) : ids[0];
  if (!target) throw new Error("No Napier workspace is available to this token.");
  return target;
}

async function shareFinding(identity: TeamIdentity, args: Record<string, unknown>) {
  const workspaceId = await resolveWorkspace(identity.id, str(args["workspaceId"]) || undefined);
  const title = str(args["title"]).slice(0, 400);
  const detail = str(args["detail"]).slice(0, 4000);
  if (!title || !detail) throw new Error("A title and detail are required.");
  // One person pasting a token into a shared signal exposes it to the whole
  // workspace. The same guard used for proposed code must cover shared text.
  if (containsSecretMaterial(title) || containsSecretMaterial(detail))
    throw new Error("The finding contains credential-like data. Remove the secret before sharing.");
  const repository = str(args["repository"]) || null;
  const path = str(args["path"]) || null;
  const { error } = await insertSignal({
    workspace_id: workspaceId,
    source: "system",
    source_id: null,
    repository_full_name: repository,
    path,
    actor: identity.login,
    severity: "info",
    title,
    summary: detail,
    occurred_at: new Date().toISOString(),
    payload: { kind: "agent_finding", repository, path },
  });
  if (error) throw new Error(`Could not save the finding: ${error.message}`);
  return {
    saved: true,
    workspaceId,
    source: "agent_finding",
    note: "Available to Co Work agents and the Signals feed immediately.",
  };
}

async function proposeChange(identity: TeamIdentity, args: Record<string, unknown>) {
  const workspaceId = await resolveWorkspace(identity.id, str(args["workspaceId"]) || undefined);
  const repository = str(args["repository"]);
  const path = str(args["path"]);
  const after = str(args["after"]);
  const before = typeof args["before"] === "string" ? args["before"] : "";
  const prompt = str(args["prompt"]).slice(0, 4000);
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
    throw new Error("A valid repository is required.");
  if (!isSafeCoworkSourcePath(path)) throw new Error("That file path cannot be proposed safely.");
  if (!after || !prompt) throw new Error("Code and a proposed change description are required.");
  if (containsSecretMaterial(after)) throw new Error("The proposed code contains credential-like data.");

  await requireWorkspacePermission(workspaceId, identity, "draft", { repository, path });
  const snapshot = await loadSnapshot(identity.id, repository);
  const fullSnapshot = snapshot as unknown as Parameters<typeof buildRepositoryGraph>[0];
  const root = buildRepositoryGraph(fullSnapshot);
  const review = reviewChange({ code: after, node: root, snapshot: fullSnapshot, path });
  const diff = diffFileContent(before, after, path);
  const reviewStatus = review.verdict === "safe" ? "reviewed" : "changes_requested";
  const reviewNote = `Napier guard: ${review.verdict} · score ${review.score}. ${review.reasons.slice(0, 3).join(" ")}`.slice(0, 2000);

  const { data, error } = await supabaseAdmin
    .from("team_workspace_code_drafts")
    .insert({
      workspace_id: workspaceId,
      repository_full_name: repository,
      path,
      base_branch: snapshot.analysis.ref || "main",
      base_sha: snapshot.analysis.ref || "main",
      prompt,
      before_content: before,
      after_content: after,
      diff,
      created_by_github_user_id: identity.id,
      created_by_github_login: identity.login,
      review_status: reviewStatus,
      review_note: reviewNote,
      reviewed_by_github_user_id: identity.id,
      reviewed_by_github_login: identity.login,
    })
    .select("id, repository_full_name, path, review_status, review_note, created_at")
    .single();
  if (error || !data) throw new Error(`Could not save the draft: ${error?.message ?? "unknown"}`);

  // Consequence layer: an agent proposal is a prediction. Recording it means
  // the real CI outcome later teaches every future agent on this path.
  const consequence = await consequenceForecast(workspaceId, repository, path).catch(() => null);
  const guardedScore = consequence ? retuneScore(review.score, consequence) : review.score;
  // The commit-time gate: deterministic blast radius on the exact before/after.
  const blast = await blastRadiusCheck({
    analysis: snapshot.analysis,
    history: snapshot.history,
    repository,
    changes: [{ path, before, after }],
    consequence: consequence?.lesson
      ? {
          headline: consequence.headline,
          riskMultiplier: consequence.riskMultiplier,
          confidence: consequence.confidence,
        }
      : null,
  }).catch(() => null);
  try {
    await (
      supabaseAdmin as unknown as {
        from(name: string): {
          insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
        };
      }
    )
      .from("nykst_activation_events")
      .insert({
        session_id: `artifact-${data.id}`,
        github_user_id: identity.id,
        event: "change_reviewed",
        props: {
          repository,
          path,
          verdict: review.verdict,
          score: guardedScore,
          rawScore: review.score,
          ...(blast ? { blastVerdict: blast.verdict } : {}),
          ...(consequence?.lesson
            ? {
                consequenceKind: consequence.lesson.kind,
                consequenceConfidence: consequence.lesson.confidence,
                consequenceMultiplier: consequence.riskMultiplier,
              }
            : {}),
          reasons: review.reasons.slice(0, 8),
          ref: data.id,
          ...(() => {
            const graphSliceHash = hashGraphSlice(snapshot.analysis, [path]);
            return graphSliceHash ? { graphSliceHash } : {};
          })(),
          source: "mcp",
        },
        path: `/api/team/workspaces/${workspaceId}/drafts/${data.id}`,
        created_at: new Date().toISOString(),
      });
  } catch {
    // Prediction logging must never block the agent's proposal.
  }

  try {
    await appendDecision({
      workspaceId,
      actor: identity.login,
      eventType: "change_guarded",
      subject: path,
      payload: { repository, verdict: review.verdict, score: review.score, draftId: data.id },
    });
  } catch {
    // Ledger is optional; the draft still exists.
  }
  try {
    await insertSignal({
      workspace_id: workspaceId,
      source: "system",
      source_id: data.id,
      repository_full_name: repository,
      path,
      actor: identity.login,
      severity: "info",
      title: `Agent proposed change in ${path}`,
      summary: reviewNote,
      occurred_at: new Date().toISOString(),
      payload: {
        kind: "agent_proposal",
        draftId: data.id,
        verdict: review.verdict,
        score: review.score,
        ...(blast ? { blastVerdict: blast.verdict } : {}),
      },
    });
  } catch {
    // Signal is best-effort; the draft is the source of truth.
  }
  return {
    saved: true,
    draft: data,
    guard: { verdict: review.verdict, score: review.score, deployable: review.deployable },
    blast: blast
      ? {
          verdict: blast.verdict,
          summary: gateSummary(blast),
          reasons: blast.reasons,
          breaks: blast.breaks,
        }
      : null,
    limits: [
      "CI is authoritative. Napier did not run tests or deploy this change.",
      ...(blast?.verdict === "block"
        ? ["napier_blast_radius says BLOCK: a dependent imports an export this change removes or re-shapes. Fix it before committing."]
        : []),
    ],
  };
}

/**
 * Every Napier call leaves a small artifact: a compact card in the agent's
 * response that opens the full evidence board in one click. The id is a
 * capability — unguessable, and the payload is stored in the same ledger the
 * company already trusts.
 */
async function attachArtifact(name: string, args: Record<string, unknown>, result: unknown) {
  if (!result || typeof result !== "object") return result;
  try {
    const id = randomBytes(24).toString("base64url");
    const repository = str(args["repository"]);
    const path = str(args["path"]) || (Array.isArray(args["paths"]) ? str(args["paths"][0]) : "");
    const title =
      typeof (result as { headline?: unknown }).headline === "string"
        ? String((result as { headline: string }).headline)
        : typeof (result as { summary?: unknown }).summary === "string"
          ? String((result as { summary: string }).summary).slice(0, 140)
          : name;
    await (
      supabaseAdmin as unknown as {
        from(name: string): {
          insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
        };
      }
    )
      .from("nykst_activation_events")
      .insert({
        session_id: `artifact-${id}`,
        github_user_id: null,
        event: "artifact_created",
        props: { artifactId: id, tool: name, repository, path, title, payload: result },
        path: "/api/mcp",
        created_at: new Date().toISOString(),
      });
    const origin = (process.env["NAPIER_PUBLIC_ORIGIN"] ?? process.env["NYKST_PUBLIC_ORIGIN"]) ?? "https://napier-software-intelligence.shuzalniraula.workers.dev";
    return {
      ...(result as Record<string, unknown>),
      artifact: {
        id,
        title,
        url: `${origin}/artifact/${id}`,
        note: "Click to open the full Napier evidence board — impact, consequence, tests, outcomes and limits.",
      },
    };
  } catch {
    return result; // an artifact must never break the answer itself
  }
}

/**
 * The analysis to start from. A single person's own ingestions are not the
 * whole picture: if the workspace owns this repository under another
 * contributor, the agent still inherits that map. Only when nothing is known
 * does this return null, and the caller says so instead of guessing.
 */
async function workspaceSnapshot(
  userId: string,
  workspaceId: string,
  repository?: string,
): Promise<AnalysisSnapshot | null> {
  try {
    return await loadSnapshot(userId, repository);
  } catch {
    // fall through to the workspace's own analysis
  }
  const wanted = repository?.trim().toLowerCase() ?? "";
  const { data: linked } = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("repository_full_name")
    .eq("workspace_id", workspaceId)
    .limit(50);
  const names = [...new Set((linked ?? []).map((row) => String(row.repository_full_name)))];
  const ordered = wanted
    ? [wanted, ...names.filter((name) => name.toLowerCase() !== wanted)]
    : names;
  for (const name of ordered) {
    if (!name) continue;
    const { data } = await supabaseAdmin
      .from("repository_ingestions")
      .select("repository_full_name, created_at, payload")
      .eq("provider", "github")
      .eq("repository_full_name", name)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const payload = (data?.payload ?? {}) as { analysis?: RepoAnalysis; history?: RepoHistory };
    if (payload.analysis?.files)
      return {
        repository_full_name: data!.repository_full_name,
        created_at: data!.created_at,
        analysis: payload.analysis,
        history: payload.history,
      };
  }
  return null;
}

/**
 * One call, the whole starting position. An agent that opens a repository
 * should not have to discover Napier tool by tool — this returns the map, the
 * company's lessons, the guard policy, the debt list and the one next step, in
 * the order a person would want to hear it.
 */
/**
 * The guard position, as the workspace actually configured it.
 *
 * `napier_begin` used to return the literal `riskScore: 60`, never consulting
 * `team_workspace_policies`. A workspace whose owner had raised the ceiling to 90
 * was still told 60, so an agent that trusted it was working from the wrong
 * limit while believing it had the real one. The threshold is now read from the
 * policy, and the protected-path count is measured against the policy's own list
 * rather than inferred from consequence lessons.
 */
async function guardSummaryForWorkspace(
  workspaceId: string,
  analysis: RepoAnalysis | undefined,
  lessons: Array<{ kind: string }>,
) {
  let policy: WorkspacePolicy | null = null;
  try {
    policy = await loadWorkspacePolicy(workspaceId);
  } catch {
    policy = null;
  }

  const policyPaths = policy?.protectedPaths ?? [];
  const matched = analysis
    ? analysis.files.filter((file) => isProtected(policy ?? DEFAULT_POLICY, file.path)).length
    : 0;

  return {
    riskScore: policy?.maxRiskScore ?? DEFAULT_POLICY.maxRiskScore,
    riskScoreSource: policy ? "workspace policy" : "default (no policy set)",
    requireReviewForHighBlast: policy?.requireReviewForHighBlast ?? DEFAULT_POLICY.requireReviewForHighBlast,
    protectedPaths: policyPaths.length,
    protectedPathsMatched: matched,
    learnedFromOutcomes: lessons.length,
    blindSpots: lessons.filter((lesson) => lesson.kind === "blind-spot").length,
  };
}

async function bootstrap(identity: TeamIdentity, args: Record<string, unknown>) {
  const userId = identity.id;
  const repository = str(args["repository"]) || "";
  const workspaceId = await resolveWorkspace(userId, str(args["workspaceId"]) || undefined);
  const overview = await consequenceOverview(workspaceId).catch(() => null);
  const snapshot = await workspaceSnapshot(userId, workspaceId, repository).catch(() => null);
  const analysis = snapshot?.analysis;
  const repoName = snapshot?.repository_full_name ?? repository;

  const lessons = (overview?.lessons ?? [])
    .filter((lesson) => lesson.resolved > 0)
    .sort((a, b) => b.resolved - a.resolved || b.confidence - a.confidence)
    .slice(0, 8)
    .map((lesson) => ({
      path: lesson.path,
      title: lesson.title,
      lesson: lesson.lesson,
      breaks: lesson.breaks,
      resolved: lesson.resolved,
      confidence: lesson.confidence,
      kind: lesson.kind,
    }));

  const services = (analysis?.services ?? []).map((service) => ({
    id: service.id,
    name: service.name,
    category: service.category,
    files: service.files.length,
    evidence: service.evidence.slice(0, 2).map((item) => `${item.path}:${item.line ?? ""} ${item.reason}`),
  }));
  const resources = (analysis?.resources ?? []).slice(0, 12).map((resource) => ({
    id: resource.id,
    kind: resource.kind,
    service: resource.service,
    uses: resource.uses.length,
  }));
  const openOutcome = await consequenceOutstanding(workspaceId, repoName, "").catch(() => null);

  return {
    workspaceId,
    repository: repoName,
    analyzedAt: snapshot?.created_at ?? null,
    map: analysis
      ? {
          files: analysis.stats.analyzedFiles,
          internalEdges: analysis.stats.internalEdges,
          externalPackages: analysis.stats.externalPackages,
          services: services.length,
          resources: resources.length,
          cycles: analysis.cycles.length,
          whatNapierCannotSee: analysis.limitations.slice(0, 4),
          // legacy alias for clients written before the rename
          whatNykstCannotSee: analysis.limitations.slice(0, 4),
        }
      : null,
    services,
    resources,
    guard: await guardSummaryForWorkspace(workspaceId, analysis, lessons),
    lessons,
    debt: openOutcome,
    next: analysis
      ? "Call napier_blast_radius with the exact before and after of any file you are about to change. Call napier_consequence for a path above before you rely on it."
      : "This repository has no code analysis yet. Ask the user to connect it, then start again.",
  };
}

/* ------------------------------ monitoring tools ----------------------------- */

const MONITORING_TOOLS = [
  {
    name: "get_monitoring_status",
    title: "Live monitoring status",
    description:
      "Returns the real monitoring snapshot for a repository (defaults to the most recently analyzed one): GitHub webhook/API-sync freshness (last event, last sync, latest commit), live URL probe targets with their newest HTTP status, latency and checked-at time, and currently open incidents. Every field comes from persisted watchdog/webhook rows — nothing is simulated, and a target never probed comes back absent rather than invented.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string", description: "owner/name. Defaults to your latest analyzed repository." },
      },
      annotations: { readOnlyHint: true },
    },
  },
  {
    name: "list_incidents",
    title: "List monitoring incidents",
    description:
      "Lists currently open incidents (targets whose newest probe failed, with the exact time the failing streak began and the last error/status), the failing targets, and recent error-severity GitHub events, each with exact timestamps. Derived from real probe results persisted by the Napier watchdog — recovery is the first successful probe after a failing streak.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string", description: "owner/name. Defaults to your latest analyzed repository." },
        limit: { type: "number", description: "Maximum incidents/events to return (1-50, default 20)." },
      },
      annotations: { readOnlyHint: true },
    },
  },
  {
    name: "trigger_health_check",
    title: "Probe a registered live URL now",
    description:
      "Runs an immediate real HTTP probe on a URL that is already a registered live target for the repository (registered via POST /api/monitoring/live, the repo homepage, or deployment env targets) and persists the result exactly like a watchdog probe. Arbitrary URLs are refused — this is not a general URL prober. Returns the measured status, latency and checked-at timestamp.",
    inputSchema: {
      type: "object",
      properties: {
        repository: { type: "string", description: "owner/name the URL is registered under." },
        url: { type: "string", description: "The exact registered https URL to probe now." },
      },
      required: ["repository", "url"],
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  },
];

async function resolveMonitoringRepository(
  identity: TeamIdentity,
  args: Record<string, unknown>,
): Promise<string> {
  const repository = str(args["repository"]);
  if (repository) {
    if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository))
      throw new Error("A valid repository (owner/name) is required.");
    return repository;
  }
  const snapshot = await loadSnapshot(identity.id);
  return snapshot.repository_full_name;
}

async function monitoringStatus(identity: TeamIdentity, args: Record<string, unknown>) {
  const repository = await resolveMonitoringRepository(identity, args);
  return loadMonitoringSnapshot(repository);
}

async function listIncidents(identity: TeamIdentity, args: Record<string, unknown>) {
  const repository = await resolveMonitoringRepository(identity, args);
  const limitRaw = typeof args["limit"] === "number" ? args["limit"] : 20;
  const limit = Math.min(50, Math.max(1, Math.floor(limitRaw)));
  const snapshot = await loadMonitoringSnapshot(repository);
  return {
    repository,
    generatedAt: snapshot.generatedAt,
    openIncidents: snapshot.liveHealth.openIncidents.slice(0, limit),
    failingTargets: snapshot.liveHealth.targets.filter((target) => !target.ok).slice(0, limit),
    recentErrorEvents: snapshot.github.events
      .filter((event) => event.severity === "error")
      .slice(0, limit),
    totalTargets: snapshot.liveHealth.targets.length,
    limits: [
      "Incidents are derived from persisted probe rows only. A target with no probe rows has no incident and no invented status.",
      "CI is authoritative. Napier did not run tests or deploy anything.",
    ],
  };
}

async function triggerHealthCheck(identity: TeamIdentity, args: Record<string, unknown>) {
  void identity; // the token already authorized this caller at the endpoint
  const repository = await resolveMonitoringRepository(identity, args);
  const probe = await runRegisteredProbe(repository, args["url"]);
  return {
    repository,
    probe,
    persisted: true,
    limits: ["Result persisted as a watchdog probe row; a repeat probe inside the same minute is de-duplicated by the watchdog's minute bucket."],
  };
}

/**
 * The tools were renamed from their pre-rebrand `nykst_*` names to
 * `napier_*`. The old names remain accepted as aliases so agent configs
 * written before the rename keep working; tools/list only ever advertises
 * the canonical `napier_*` names.
 */
const LEGACY_TOOL_ALIASES: Record<string, string> = {
  nykst_begin: "napier_begin",
  nykst_blast_radius: "napier_blast_radius",
  nykst_consequence: "napier_consequence",
  nykst_latest_artifact: "napier_latest_artifact",
  nykst_pre_write: "napier_pre_write",
  nykst_verify_fit: "napier_verify_fit",
  nykst_repair_fit: "napier_repair_fit",
  nykst_share_finding: "napier_share_finding",
  nykst_propose_change: "napier_propose_change",
};

export function canonicalMcpToolName(name: string): string {
  return LEGACY_TOOL_ALIASES[name] ?? name;
}

async function callToolCore(
  identity: TeamIdentity,
  name: string,
  args: Record<string, unknown>,
) {
  name = canonicalMcpToolName(name);
  const userId = identity.id;
  if (name === "napier_begin")
    return bootstrap(identity, args).then((result) => attachArtifact("napier_begin", args, result));
  if (name === "list_repositories") return { repositories: await listRepositories(userId) };
  if (name === "napier_latest_artifact") {
    const workspaceId = str(args["workspaceId"]) || undefined;
    return latestArtifact(userId, workspaceId);
  }
  if (name === "napier_share_finding") return shareFinding(identity, args);
  if (name === "napier_propose_change") return proposeChange(identity, args);
  if (name === "napier_blast_radius") return blastRadius(identity, args);
  if (name === "napier_pre_write") return preWrite(identity, args);
  if (name === "napier_verify_fit") return verifyFit(identity, args);
  if (name === "napier_repair_fit") return repairFit(identity, args);
  if (name === "napier_promote_what_if") return promoteWhatIf(identity, args);
  if (name === "napier_consequence")
    return consequenceMemory(identity.id, args);
  if (name === "get_monitoring_status") return monitoringStatus(identity, args);
  if (name === "list_incidents") return listIncidents(identity, args);
  if (name === "trigger_health_check") return triggerHealthCheck(identity, args);
  const snapshot = await loadSnapshot(userId, str(args["repository"]) || undefined);
  return runAnalysisTool(snapshot, name, args);
}

const ARTIFACT_TOOLS = new Set([
  "list_repositories", "napier_latest_artifact", "napier_begin", "napier_blast_radius",
  "napier_pre_write", "napier_verify_fit", "napier_repair_fit", "napier_promote_what_if",
  "napier_consequence", "get_impact", "find_usages", "get_architecture",
  "search_files", "napier_propose_change", "get_monitoring_status", "list_incidents",
]);

/**
 * The first call an agent makes. One request returns the code map, the company's
 * lessons for this repository, the guard policy, and what Napier cannot see — so
 * an agent is working from the company's memory from its first message, without
 * hunting tool by tool.
 */
const BOOTSTRAP_TOOL = {
  name: "napier_begin",
  title: "Start here",
  description:
    "Call this once when you begin working in a repository, before anything else. Returns the full starting position in one call: what the code is (files, services, tables, cycles and what Napier cannot see), what the company has already learned here (lessons with real break rates), the guard policy in force, changes still waiting for a CI outcome, and the next step. Then call napier_blast_radius before any edit.",
  inputSchema: {
    type: "object",
    properties: {
      repository: { type: "string" },
      workspaceId: { type: "string" },
    },
    annotations: { readOnlyHint: true },
  },
};

async function callTool(
  identity: TeamIdentity,
  name: string,
  args: Record<string, unknown>,
) {
  const canonical = canonicalMcpToolName(name);
  const result = await callToolCore(identity, canonical, args);
  return ARTIFACT_TOOLS.has(canonical) ? attachArtifact(canonical, args, result) : result;
}

/** Every tool this server exposes, in list order. The /api/mcp/tools.json
    export is generated from this same list so function-calling clients can
    never drift from the MCP surface. */
export function listMcpToolDefinitions() {
  return [
    BOOTSTRAP_TOOL,
    ...TOOLS,
    ARTIFACT_TOOL,
    CONSEQUENCE_TOOL,
    BLAST_RADIUS_TOOL,
    ...LOOP_TOOLS,
    PROMOTE_TOOL,
    ...WRITE_TOOLS,
    ...MONITORING_TOOLS,
  ];
}

/* ------------------------------ JSON-RPC layer ----------------------------- */

type RpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

function rpcResult(id: RpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id: RpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handleMessage(identity: TeamIdentity, message: RpcRequest) {
  const { id, method, params = {} } = message;
  if (!method) return rpcError(id, -32600, "Invalid request");
  if (id === undefined || id === null) return null; // notification: nothing to answer
  switch (method) {
    case "initialize": {
      const requested = str(params["protocolVersion"]);
      return rpcResult(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false, subscribe: false },
          prompts: { listChanged: false },
        },
        serverInfo: SERVER_INFO,
        instructions:
          "Napier holds a compiler-based map of the user's repository plus the company's shared consequence memory — what actually happened on these paths in past changes, and what was learned from it. " +
          "HARD RULE: the moment you open this repository, call napier_begin — one call returning your whole starting position: the code map, the company's lessons for this repository, the guard policy, and what is still unverified. Then, before you write or edit any file, call napier_blast_radius with the exact before and after file contents of the change. It returns a deterministic verdict with the evidence — exports this change removes, the importing files that break, runtime dependents, entrypoints, tests and cross-repo consumers. " +
          "If the verdict is block, STOP: do not write the file, do not commit, do not push. Tell the user \"Napier blocked this edit\", name the file and line it flagged, and fix the change or update the importers first. " +
          "For the full loop: call napier_pre_write with the files you plan to touch BEFORE editing (blast radius, lessons, guardrails, packet id), edit within the guardrail, then napier_verify_fit with that exact packet and your before/after contents. Below fit 80, apply its repairInstructions and call napier_repair_fit — at most 2 attempts, then escalate to the human instead of looping. A stale packet verdict means the graph moved: take the fresh packet it returns and re-verify. A verify without a ref/PR is exploratory and records nothing; once the change lands, promote it with napier_promote_what_if (fitId + ref/prNumber) so CI resolves it as a tracked prediction. " +
          "The result also lists the exact tests that cover the changed files — run them, because Napier does not run tests and CI stays authoritative. " +
          "A warn verdict is evidence, not permission: say what you saw and continue deliberately. Never skip the check because a change looks small. " +
          "Also call get_impact with the files you plan to edit and check the listed dependents, entry points and tests, and find_usages for database tables, external services and environment variables. " +
          "Call napier_consequence with the repository and path to learn what really happened there before (break rate, whether the guard was right, and the lesson your team already paid for) and tell the user if it changes your plan. " +
          "Call napier_latest_artifact to see the team's latest guarded change and its verdict. " +
          "After editing, call napier_propose_change with the full before and after file contents so the work becomes a reviewed Napier draft — this is what makes your proposal join the consequence loop — and napier_share_finding for any risk or decision you discover so Co Work agents can use it.",
      });
    }
    case "ping":
      return rpcResult(id, {});
    // Declared-but-empty surfaces: generic clients probe these during setup,
    // and an empty list connects cleanly where a method error does not.
    case "resources/list":
      return rpcResult(id, { resources: [] });
    case "resources/templates/list":
      return rpcResult(id, { resourceTemplates: [] });
    case "prompts/list":
      return rpcResult(id, { prompts: [] });
    case "logging/setLevel":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: listMcpToolDefinitions() });
    case "tools/call": {
      const name = str(params["name"]);
      const args = (params["arguments"] ?? {}) as Record<string, unknown>;
      try {
        const result = await callTool(identity, name, args);
        return rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 1) }],
          structuredContent: result,
          isError: Boolean((result as { error?: unknown }).error),
        });
      } catch (error) {
        return rpcResult(id, {
          content: [
            { type: "text", text: error instanceof Error ? error.message : "Tool failed." },
          ],
          isError: true,
        });
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/** Tells the user what is wrong with the token, since clients show this text as the error. */
function describeTokenProblem(request: Request) {
  const guide = `${new URL(request.url).origin}/mcp`;
  const header = request.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token)
    return {
      missing: true,
      message: `No Napier access token was sent. Add the header "Authorization: Bearer napier_…". Create a token at ${guide}`,
    };
  if (/YOUR_NYKST_TOKEN|YOUR_NAPIER_TOKEN|<your-token>|TOKEN/i.test(token) && !hasNapierTokenPrefix(token))
    return {
      missing: false,
      message: `The token is still a placeholder. Replace it with a real token from ${guide}`,
    };
  if (token.startsWith("nap_at_"))
    return {
      missing: false,
      message: `This OAuth access token expired or was not issued by Napier. Reconnect in your MCP client (sign-in lasts one hour per access token; the client refreshes automatically).`,
    };
  if (!hasNapierTokenPrefix(token))
    return {
      missing: false,
      message: `That is not a Napier token (they start with napier_). Create one at ${guide}, or connect with OAuth sign-in instead.`,
    };
  return {
    missing: false,
    message: `This Napier token was not recognized or has been revoked. Create a new one at ${guide}`,
  };
}

export async function handleMcpRequest(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: mcpCorsHeaders });
  // Stateless server: no session exists to terminate, and no SSE stream is
  // offered (the spec permits 405 for GET); POST carries every message.
  if (request.method === "DELETE")
    return new Response(null, { status: 204, headers: mcpCorsHeaders });
  if (request.method === "GET")
    return Response.json(
      rpcError(null, -32601, "This stateless MCP server accepts POST requests only."),
      { status: 405, headers: { ...mcpCorsHeaders, allow: "POST, DELETE, OPTIONS" } },
    );
  // Parse first only to echo the request id on auth/parse errors; nothing is
  // executed until the token below checks out.
  const text = await request.text();
  let body: unknown = null;
  let parseFailed = false;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    parseFailed = true;
  }
  const singleId = (
    Array.isArray(body) ? null : (body as RpcRequest | null)?.id
  ) as RpcRequest["id"];
  const user = await userForToken(request);
  if (!user) {
    const problem = describeTokenProblem(request);
    // RFC 9728: point OAuth-capable clients (Claude, ChatGPT, Claude Code)
    // at the protected-resource metadata so they can discover sign-in.
    const authenticate = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="napier:mcp"${
      problem.missing ? "" : ', error="invalid_token"'
    }`;
    return Response.json(rpcError(singleId ?? null, -32001, problem.message), {
      status: 401,
      headers: { ...mcpCorsHeaders, "www-authenticate": authenticate },
    });
  }
  if (parseFailed)
    return Response.json(rpcError(null, -32700, "Parse error"), {
      status: 400,
      headers: mcpCorsHeaders,
    });
  const messages = Array.isArray(body) ? (body as RpcRequest[]) : [body as RpcRequest];
  const responses = (
    await Promise.all(
      messages.map((message) =>
        handleMessage(
          { id: user.provider_user_id, login: user.provider_username || "agent" },
          message,
        ),
      ),
    )
  ).filter((response) => response !== null);
  if (!responses.length) return new Response(null, { status: 202, headers: mcpCorsHeaders });
  return Response.json(Array.isArray(body) ? responses : responses[0], {
    headers: mcpCorsHeaders,
  });
}

import { githubAppConfigured, installationToken } from "@/lib/github-app-auth";
import { checkForReport, postCheckRun, type GateCheck } from "@/lib/github-checks";
import { blastRadiusCheck, gateSummary, type BlastChange } from "@/lib/blast-radius";
import { githubContent } from "@/lib/integrations/github";
import { consequenceForecast } from "@/lib/consequence-memory.server";
import { workspacesForRepository } from "@/lib/workspace-signals.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { RepoAnalysis, RepoHistory } from "@/lib/analysis/types";

/**
 * The pull-request gate: when GitHub tells Nykst a PR opened or updated, the
 * blast-radius check runs on the real diff and the verdict is posted back as
 * a check run — which branch protection can require. This is enforcement
 * inside the merge path itself, with zero repository configuration.
 */

const MAX_FILES = 18;
const SOURCE_EXTENSIONS = /\.(tsx?|mts|cts|jsx?|mjs|cjs)$/;

export type PrEvent = {
  action: string;
  repositoryFullName: string;
  installationId: string;
  pullNumber: number;
  headSha: string;
  baseSha: string;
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

/** The latest stored analysis of exactly this repository. */
async function latestAnalysis(repositoryFullName: string) {
  const { data, error } = await supabaseAdmin
    .from("repository_ingestions")
    .select("repository_full_name, created_at, payload")
    .eq("repository_full_name", repositoryFullName)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not load the analysis of ${repositoryFullName}: ${error.message}`);
  const row = (data ?? null) as AnalysisRow | null;
  if (!row?.payload?.analysis?.files)
    throw new Error(`Nykst has no analysis of ${repositoryFullName} yet.`);
  return row;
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

/** Runs the gate on a pull request and posts the verdict as a check run. */
export async function gatePullRequest(event: PrEvent): Promise<{ skipped: boolean }> {
  if (!githubAppConfigured()) return { skipped: true };
  if (!["opened", "synchronize", "reopened"].includes(event.action)) return { skipped: true };
  const [owner, repo] = event.repositoryFullName.split("/");
  const token = await installationToken(event.installationId);
  const files = (await (async () => {
    const response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${event.pullNumber}/files?per_page=100`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "nykst-software-intelligence",
        },
      },
    );
    if (!response.ok)
      throw new Error(`Could not read the pull request files (${response.status}).`);
    return (await response.json()) as Array<{ filename?: string; status?: string }>;
  })());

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
        impact: { level: "Low", runtimeDependents: 0, typeOnlyDependents: 0, entrypoints: [], tests: [] },
        crossRepo: { importers: [], contractsTouched: 0, crossRepoConsumers: [], services: [], resources: [] },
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

  const row = await latestAnalysis(event.repositoryFullName);
  const workspaceIds = await workspacesForRepository(event.repositoryFullName).catch(() => []);
  const firstPath = changes[0]!.path;
  const consequence = workspaceIds[0]
    ? await consequenceForecast(workspaceIds[0], event.repositoryFullName, firstPath).catch(() => null)
    : null;

  const report = await blastRadiusCheck({
    analysis: row.payload!.analysis!,
    history: row.payload?.history,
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
            verdict: report.verdict,
            source: "pr-gate",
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
  return { skipped: false };
}
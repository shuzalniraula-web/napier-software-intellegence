import { CHECK_RUN_NAME } from "@/lib/github-app-auth";
import type { BlastReport } from "@/lib/blast-radius";
import { gateSummary } from "@/lib/blast-radius";

/**
 * Turns a blast-radius verdict into a GitHub check run — the button a
 * repository requires before merging. Pure mapping so it is testable
 * without GitHub; posting lives in postCheckRun below.
 */

export type CheckConclusion = "success" | "neutral" | "failure";

export interface CheckAnnotation {
  path: string;
  start_line: number;
  end_line: number;
  annotation_level: "failure" | "warning" | "notice";
  message: string;
}

export interface GateCheck {
  conclusion: CheckConclusion;
  title: string;
  summary: string;
  annotations: CheckAnnotation[];
}

/** block fails the check; warn stays neutral (visible, not blocking); clear passes. */
export function conclusionForVerdict(verdict: BlastReport["verdict"]): CheckConclusion {
  if (verdict === "block") return "failure";
  if (verdict === "warn") return "neutral";
  return "success";
}

/**
 * Exact file:line annotations on GitHub, pointing at the import that breaks
 * — the developer never leaves the pull request to see the evidence.
 */
export function annotationsForReport(report: BlastReport, limit = 45): CheckAnnotation[] {
  const annotations: CheckAnnotation[] = [];
  for (const item of report.breaks) {
    if (annotations.length >= limit) break;
    const level =
      item.certainty === "certain" || item.certainty === "evidenced" ? "failure" : "warning";
    annotations.push({
      path: item.path,
      start_line: Math.max(1, item.line),
      end_line: Math.max(1, item.line),
      annotation_level: level,
      message: `${item.note} [${item.certainty}]`,
    });
  }
  for (const item of report.crossRepo.crossRepoConsumers.slice(0, 5)) {
    if (annotations.length >= limit) break;
    annotations.push({
      path: item.consumer.split(": ")[1] ?? item.consumer,
      start_line: 1,
      end_line: 1,
      annotation_level: "warning",
      message: `Another repository (${item.consumer}) imports ${item.contract} from this change.`,
    });
  }
  return annotations;
}

export function checkForReport(
  report: BlastReport,
  extraAnnotations?: CheckAnnotation[],
): GateCheck {
  const reasons = report.reasons
    .slice(0, 8)
    .map((reason) => `- ${reason}`)
    .join("\n");
  const tests = report.verification.tests.slice(0, 6);
  const conclusion = conclusionForVerdict(report.verdict);
  const headline =
    conclusion === "failure"
      ? "Do not merge: this change breaks a dependent."
      : conclusion === "neutral"
        ? "Review flagged: merge with care."
        : "Clear: no dependent imports or calls an export this change removes.";
  const summary = [
    headline,
    gateSummary(report),
    reasons,
    tests.length
      ? `\nTests that cover the changed files (CI still runs them):\n${tests.map((t) => `- ${t}`).join("\n")}`
      : "",
    "\nDeterministic over the repository graph and the exact before/after contents. Napier did not run tests or deploy.",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    conclusion,
    title: `${report.verdict} · ${report.impact.level} blast · ${report.breaks.length} break(s)`,
    summary,
    annotations: [...annotationsForReport(report), ...(extraAnnotations ?? [])].slice(0, 50),
  };
}

async function githubApi(token: string, path: string, init?: RequestInit) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "napier-software-intelligence",
      ...(init?.headers || {}),
    },
  });
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  if (!response.ok) throw new Error(body?.message ?? `GitHub API returned ${response.status}`);
  return body;
}

/**
 * Posts (then completes) the check run. One check per commit: an existing
 * run for this sha is updated instead of duplicated, so GitHub's automatic
 * retries of a failed delivery cannot stack copies on a pull request.
 */
export async function postCheckRun(
  installationTokenValue: string,
  owner: string,
  repo: string,
  headSha: string,
  check: GateCheck,
): Promise<{ id: number }> {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/check-runs`;
  const existing = (await githubApi(
    installationTokenValue,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(headSha)}/check-runs?check_name=${encodeURIComponent(CHECK_RUN_NAME)}&per_page=1`,
  )) as { check_runs?: { id: number }[] };
  const runId = existing.check_runs?.[0]?.id;
  if (runId) {
    await completeCheckRun(installationTokenValue, base, runId, check);
    return { id: runId };
  }
  // Creating in_progress first means a partial run is visibly "running"
  // rather than silently missing — a required check that never appears
  // would hold the pull request hostage.
  const created = (await githubApi(installationTokenValue, base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: CHECK_RUN_NAME,
      head_sha: headSha,
      status: "in_progress",
      output: { title: "Checking the blast radius…", summary: "Napier is diffing this change." },
    }),
  })) as { id: number };
  await completeCheckRun(installationTokenValue, base, created.id, check);
  return { id: created.id };
}

async function completeCheckRun(
  installationTokenValue: string,
  base: string,
  runId: number,
  check: GateCheck,
) {
  await githubApi(installationTokenValue, `${base}/${runId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      status: "completed",
      conclusion: check.conclusion,
      output: {
        title: check.title.slice(0, 120),
        summary: check.summary.slice(0, 65_000),
        annotations: check.annotations,
      },
    }),
  });
}

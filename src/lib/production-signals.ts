import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Json } from "@/integrations/supabase/types";
import { redactSecrets } from "@/lib/scorecard-explorer";

export type NormalizedProductionSignal = {
  source: "github";
  event_type: string;
  delivery_id: string;
  repository_full_name: string | null;
  occurred_at: string;
  severity: "info" | "warning" | "error" | "critical";
  title: string;
  summary: string;
  fingerprint: string;
  /** Files the event touched. Links an outcome back to the exact reviewed path. */
  paths: string[];
  /**
   * The commit this event is about. A gate prediction records the same ref,
   * so the ledger can join a review to its real CI outcome exactly — same
   * sha — instead of inferring by clock time.
   */
  ref: string | null;
  /** Branch the run/PR belongs to, when the payload names one. */
  branch?: string | null;
  /** Run duration computed from started/completed timestamps, when both exist. */
  durationMs?: number | null;
  /** Bounded, secret-redacted check output excerpt (≤2,000 chars), when present. */
  logExcerpt?: string | null;
  payload: Json;
};

export function verifyGithubWebhookSignature(rawBody: string, signature: string | null) {
  const secret = process.env["GITHUB_WEBHOOK_SECRET"]?.trim();
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const received = signature.slice("sha256=".length);
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  return timingSafeEqual(Buffer.from(received, "hex"), Buffer.from(expected, "hex"));
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function repositoryName(payload: Record<string, unknown>) {
  const repository = asObject(payload["repository"]);
  return text(repository["full_name"], "") || null;
}

function eventTime(payload: Record<string, unknown>) {
  const headCommit = asObject(payload["head_commit"]);
  const timestamp = text(headCommit["timestamp"], "");
  return Number.isNaN(Date.parse(timestamp))
    ? new Date().toISOString()
    : new Date(timestamp).toISOString();
}

function summarize(event: string, payload: Record<string, unknown>) {
  const repository = repositoryName(payload) ?? "the repository";
  if (event === "push") {
    const commits = Array.isArray(payload["commits"]) ? payload["commits"].length : 0;
    return `${commits} commit(s) were pushed to ${repository}. Re-ingest the repository to refresh code evidence.`;
  }
  if (event === "issues") {
    const issue = asObject(payload["issue"]);
    return `${text(payload["action"], "updated")} issue #${text(issue["number"], "unknown")} in ${repository}: ${text(issue["title"], "untitled issue")}.`;
  }
  if (event === "pull_request") {
    const pull = asObject(payload["pull_request"]);
    return `${text(payload["action"], "updated")} pull request #${text(pull["number"], "unknown")} in ${repository}: ${text(pull["title"], "untitled pull request")}.`;
  }
  return `GitHub delivered a ${event} event for ${repository}.`;
}

/** The exact files a push or pull request touched — the causal link to a review. */
function changedPaths(event: string, payload: Record<string, unknown>) {
  const paths = new Set<string>();
  if (event === "push") {
    const commits = Array.isArray(payload["commits"]) ? payload["commits"] : [];
    for (const commit of commits) {
      const entry = asObject(commit);
      for (const key of ["added", "modified", "removed"]) {
        const files = Array.isArray(entry[key]) ? entry[key] : [];
        for (const file of files) if (typeof file === "string" && file.trim()) paths.add(file.trim());
      }
    }
  }
  if (event === "pull_request") {
    const pull = asObject(payload["pull_request"]);
    const files = Array.isArray(pull["changed_files_list"]) ? pull["changed_files_list"] : [];
    for (const file of files) if (typeof file === "string" && file.trim()) paths.add(file.trim());
  }
  return [...paths].slice(0, 100);
}

/** CI conclusions are the authoritative outcome signal for a change. */
function ciOutcome(event: string, payload: Record<string, unknown>) {
  const repository = repositoryName(payload) ?? "the repository";
  if (event === "workflow_run" || event === "check_run") {
    const run = asObject(event === "workflow_run" ? payload["workflow_run"] : payload["check_run"]);
    const conclusion = text(run["conclusion"] ?? run["status"], "").toLowerCase();
    const name = text(run["name"], event.replace(/_/g, " "));
    if (/(fail|error|timed_out|cancelled)/.test(conclusion))
      return { severity: "error" as const, summary: `${name} failed (${conclusion}) in ${repository}.` };
    if (/(success|passed|completed)/.test(conclusion))
      return { severity: "info" as const, summary: `${name} passed in ${repository}.` };
  }
  if (event === "deployment_status") {
    const status = asObject(payload["deployment_status"]);
    const state = text(status["state"], "").toLowerCase();
    if (/(fail|error)/.test(state))
      return { severity: "error" as const, summary: `Deployment failed (${state}) in ${repository}.` };
    if (/(success|active)/.test(state))
      return { severity: "info" as const, summary: `Deployment succeeded in ${repository}.` };
  }
  return null;
}

/** The commit an event is about, when the payload names one. */
function refOf(event: string, payload: Record<string, unknown>) {
  if (event === "push") {
    const headCommit = asObject(payload["head_commit"]);
    return text(headCommit["after"], "") || text(headCommit["id"], "") || null;
  }
  if (event === "check_run") {
    const run = asObject(payload["check_run"]);
    return text(run["head_sha"], "") || text(run["after"], "") || null;
  }
  if (event === "workflow_run") {
    const run = asObject(payload["workflow_run"]);
    const headCommit = asObject(run["head_commit"]);
    return text(run["head_sha"], "") || text(headCommit["id"], "") || null;
  }
  if (event === "pull_request") {
    const pull = asObject(payload["pull_request"]);
    const head = asObject(pull["head"]);
    return text(head["sha"], "") || null;
  }
  if (event === "deployment_status") {
    const deployment = asObject(payload["deployment"]);
    return text(deployment["sha"], "") || null;
  }
  return null;
}

/** Branch named by the payload (check suite / workflow run / PR base / push ref). */
function branchOf(event: string, payload: Record<string, unknown>): string | null {
  if (event === "push") {
    const ref = text(payload["ref"], "");
    return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  }
  if (event === "check_run") {
    const run = asObject(payload["check_run"]);
    const suite = asObject(run["check_suite"]);
    return text(suite["head_branch"], "") || text(run["head_branch"], "") || null;
  }
  if (event === "workflow_run") {
    const run = asObject(payload["workflow_run"]);
    return text(run["head_branch"], "") || null;
  }
  if (event === "pull_request") {
    const pull = asObject(payload["pull_request"]);
    return text(asObject(pull["base"])["ref"], "") || null;
  }
  return null;
}

/** Duration from started/completed timestamps when both are present and sane. */
function durationMsOf(event: string, payload: Record<string, unknown>): number | null {
  const run =
    event === "check_run"
      ? asObject(payload["check_run"])
      : event === "workflow_run"
        ? asObject(payload["workflow_run"])
        : event === "deployment_status"
          ? asObject(payload["deployment"])
          : null;
  if (!run) return null;
  const startRaw =
    text(run["started_at"], "") || text(run["run_started_at"], "") || text(run["created_at"], "");
  const endRaw = text(run["completed_at"], "") || text(run["updated_at"], "");
  const start = Date.parse(startRaw);
  const end = Date.parse(endRaw);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return end - start;
}

/** Bounded, redacted excerpt of check-run output (title/summary/text). */
function logExcerptOf(event: string, payload: Record<string, unknown>): string | null {
  if (event !== "check_run") return null;
  const run = asObject(payload["check_run"]);
  const output = asObject(run["output"]);
  const parts = [output["title"], output["summary"], output["text"]]
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim());
  if (!parts.length) return null;
  const redacted = redactSecrets(parts.join("\n"));
  return typeof redacted === "string" ? redacted.slice(0, 2000) : null;
}

export function normalizeGithubWebhook(
  event: string | null,
  deliveryId: string | null,
  payload: Record<string, unknown>,
): NormalizedProductionSignal {
  const eventName = text(event, "unknown");
  const delivery = text(
    deliveryId,
    createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
  );
  const repository = repositoryName(payload);
  const title = `${eventName.replace(/_/g, " ")} signal${repository ? ` · ${repository}` : ""}`;
  const outcome = ciOutcome(eventName, payload);
  const summary = outcome?.summary ?? summarize(eventName, payload);
  const fingerprint = createHash("sha256")
    .update(`${eventName}|${repository ?? ""}|${summary}`)
    .digest("hex");
  const severity =
    outcome?.severity ??
    (eventName === "issues" || eventName === "pull_request" ? "warning" : "info");
  return {
    source: "github",
    event_type: eventName,
    delivery_id: delivery,
    repository_full_name: repository,
    occurred_at: eventTime(payload),
    severity,
    title,
    summary,
    fingerprint,
    paths: changedPaths(eventName, payload),
    ref: refOf(eventName, payload),
    branch: branchOf(eventName, payload),
    durationMs: durationMsOf(eventName, payload),
    logExcerpt: logExcerptOf(eventName, payload),
    payload: payload as Json,
  };
}

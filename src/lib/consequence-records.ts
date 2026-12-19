/**
 * Consequence memory records — evidence-backed causal chains for CI/deploy
 * errors. Shared client/server shape for the `consequence_memories` table.
 *
 * Honesty contract: every derived field is nullable and carries an explicit
 * status. `null` + `pending_analysis` / `unverified` / `unavailable` means
 * "not yet derivable from real webhooks/commits/diffs" — never a guess.
 * `is_solved` is true only after a real passing check/workflow run matched
 * the same error signature.
 */

export type ResolutionStatus = "open" | "solved" | "regressed" | "mitigated";
export type DerivedStatus = "derived" | "pending_analysis" | "unverified" | "unavailable";

export type AffectedItemType = "file" | "module" | "repo" | "endpoint" | "workflow" | "pr";

export type AffectedItem = {
  type: AffectedItemType;
  id: string;
  label: string;
  repo_id: string | null;
  path: string | null;
  severity: string;
};

export type PreviousError = {
  signature: string;
  summary: string;
  conclusion: string | null;
  event_type: string;
  run_name: string | null;
  run_id: string | null;
  run_url: string | null;
  commit_sha: string | null;
  branch: string | null;
  at: string;
};

export type RootCause = {
  summary: string;
  path: string | null;
  symbol: string | null;
  line: number | null;
  condition: string | null;
};

export type HowItWasSolved = {
  fix_commit_sha: string | null;
  fix_pr_number: number | null;
  fix_pr_url: string | null;
  changed_files: string[];
  summary: string;
};

export type ImpactBreakdown = {
  files: number;
  modules: number;
  endpoints: number;
  repos: number;
  prs: number;
  ci_runs: number;
};

export type ConsequenceMemoryRecord = {
  id: string;
  team_id: string;
  repo_id: string;
  repository: string;
  error_signature: string;
  severity: string;
  previous_error: PreviousError | null;
  why_it_came: string | null;
  why_it_came_status: DerivedStatus;
  root_cause: RootCause | null;
  root_cause_status: DerivedStatus;
  dependencies: { upstream: AffectedItem[]; downstream: AffectedItem[] };
  affected_items: AffectedItem[];
  impact_count: number;
  impact_breakdown: ImpactBreakdown;
  impact_engine: string | null;
  is_solved: boolean;
  resolution_status: ResolutionStatus;
  how_it_was_solved: HowItWasSolved | null;
  how_it_was_solved_status: DerivedStatus;
  logic_behind_fix: string | null;
  logic_behind_fix_status: DerivedStatus;
  trigger_commit_sha: string | null;
  trigger_pr_number: number | null;
  fix_commit_sha: string | null;
  fix_pr_number: number | null;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  recurrence_count: number;
  evidence_refs: string[];
};

/** Exact breakdown counts computed from the affected items actually stored. */
export function impactBreakdown(items: AffectedItem[], ciRuns: number): ImpactBreakdown {
  const count = (type: AffectedItemType) => items.filter((i) => i.type === type).length;
  return {
    files: count("file"),
    modules: count("module"),
    endpoints: count("endpoint"),
    repos: count("repo"),
    prs: count("pr"),
    ci_runs: ciRuns,
  };
}

export function derivedStatusLabel(status: DerivedStatus): string {
  switch (status) {
    case "derived":
      return "Derived from evidence";
    case "pending_analysis":
      return "Pending analysis";
    case "unverified":
      return "Unverified";
    case "unavailable":
      return "Unavailable";
  }
}

/** Normalize a CI run name / annotation message into signature source text. */
export function normalizeSignatureText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[0-9a-f]{7,40}\b/g, "<sha>")
    .replace(/\d+(\.\d+)*/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

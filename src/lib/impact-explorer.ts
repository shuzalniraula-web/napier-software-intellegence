/**
 * The impact explorer: every place real failures were recorded, ranked, with
 * the full story behind each one.
 *
 * For every impacted path this joins three stored sources — real recorded
 * outcomes (when and how it failed), consequence lessons (the root cause the
 * company already learned), and the code analysis (what depends on it) — into
 * one deterministic record. No AI key, no guessing: if a source has nothing,
 * the section says so.
 */

import { indexAnalysis } from "@/lib/analysis/impact";
import type { RepoAnalysis } from "@/lib/analysis/types";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type ImpactFailure = {
  at: string;
  summary: string;
  severity: string;
  eventType: string;
};

export type ImpactRecord = {
  path: string;
  repository: string;
  /** Distinct recorded failures — how many times this area actually broke. */
  failureCount: number;
  /** How many of those the gate caught before shipping. */
  caughtCount: number;
  firstFailureAt: string | null;
  lastFailureAt: string | null;
  /** Every recorded failure: when it happened and how it surfaced. */
  failures: ImpactFailure[];
  /** The root cause the company already learned here, when one exists. */
  rootCause: { title: string; lesson: string; kind: string; confidence: number } | null;
  /** Who imports this code — changing it breaks these, with the import line. */
  dependents: Array<{ path: string; role: string; line: number }>;
  dependentCount: number;
  /** What this code imports itself — the layer below. */
  micro: Array<{ path: string; role: string; line: number }>;
  services: string[];
  tests: string[];
  entrypoints: string[];
  cycles: string[][];
  /** high / medium / low, from the recorded break rate and dependents. */
  riskLevel: "high" | "medium" | "low";
  breakRate: number;
  commitsTouching: number;
};

export type ImpactDetail = ImpactRecord & {
  /** Pull requests that touched this path, from stored GitHub snapshots. */
  pullRequests: Array<{ number: string; title: string; state: string; url: string; merged: boolean }>;
  commits: Array<{ sha: string; message: string; date: string }>;
  /** The deterministic pre-change checklist for this path. */
  checklist: string[];
};

type OutcomeRow = {
  props: Record<string, unknown>;
  created_at: string;
};

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normPath(value: unknown): string {
  return str(value).replace(/\\/g, "/").replace(/^\.?\//, "");
}

function nearby(a: string, b: string) {
  const first = normPath(a).replace(/\/$/, "");
  const second = normPath(b).replace(/\/$/, "");
  return first === second || second.startsWith(`${first}/`) || first.startsWith(`${second}/`);
}

function riskLevelOf(breakRate: number, failureCount: number, dependentCount: number) {
  if (breakRate >= 0.5 || (failureCount >= 3 && dependentCount >= 10)) return "high" as const;
  if (breakRate >= 0.2 || failureCount >= 2 || dependentCount >= 10) return "medium" as const;
  return "low" as const;
}

function outcomePaths(row: OutcomeRow): string[] {
  const paths = row.props["paths"];
  if (!Array.isArray(paths)) return [];
  return paths.map((item) => normPath(item)).filter(Boolean);
}

function outcomeIsFailure(row: OutcomeRow): boolean {
  const severity = str(row.props["severity"]).toLowerCase();
  const summary = str(row.props["summary"]);
  return (
    severity === "error" ||
    severity === "critical" ||
    severity === "failure" ||
    /fail|error|rollback|incident|broke|break/i.test(summary)
  );
}

/**
 * Every impacted path, ranked: most recorded failures first, then dependents.
 * Deterministic join of outcomes, lessons and the stored analysis.
 */
export function aggregateImpacts(
  analysis: RepoAnalysis,
  lessons: ConsequenceLesson[],
  outcomes: OutcomeRow[],
  repository: string,
): ImpactRecord[] {
  const index = indexAnalysis(analysis);
  const byPath = new Map<string, ImpactRecord>();

  const ensure = (path: string): ImpactRecord => {
    const existing = byPath.get(path);
    if (existing) return existing;
    const record: ImpactRecord = {
      path,
      repository,
      failureCount: 0,
      caughtCount: 0,
      firstFailureAt: null,
      lastFailureAt: null,
      failures: [],
      rootCause: null,
      dependents: [],
      dependentCount: 0,
      micro: [],
      services: [],
      tests: [],
      entrypoints: [],
      cycles: [],
      riskLevel: "low",
      breakRate: 0,
      commitsTouching: 0,
    };
    byPath.set(path, record);
    return record;
  };

  // 1. Real failures: when, how, and how often.
  for (const row of outcomes) {
    if (!outcomeIsFailure(row)) continue;
    for (const path of outcomePaths(row)) {
      const record = ensure(path);
      record.failureCount += 1;
      if (row.props["caught"] === true) record.caughtCount += 1;
      if (!record.firstFailureAt || row.created_at < record.firstFailureAt)
        record.firstFailureAt = row.created_at;
      if (!record.lastFailureAt || row.created_at > record.lastFailureAt)
        record.lastFailureAt = row.created_at;
      record.failures.push({
        at: row.created_at,
        summary: str(row.props["summary"], "A failure was recorded").slice(0, 160),
        severity: str(row.props["severity"], "error"),
        eventType: str(row.props["eventType"], "change_outcome"),
      });
    }
  }

  // 2. The company's learned root cause for each path.
  for (const lesson of lessons) {
    const path = normPath(lesson.path ?? "");
    if (!path) continue;
    const record = ensure(path);
    record.rootCause = {
      title: lesson.title,
      lesson: lesson.lesson,
      kind: lesson.kind,
      confidence: lesson.confidence,
    };
    if (lesson.breaks > record.failureCount) record.failureCount = lesson.breaks;
    record.breakRate = lesson.breakRate;
    if (lesson.lastAt && (!record.lastFailureAt || lesson.lastAt > record.lastFailureAt))
      record.lastFailureAt = lesson.lastAt;
    if (lesson.firstAt && (!record.firstFailureAt || lesson.firstAt < record.firstFailureAt))
      record.firstFailureAt = lesson.firstAt;
  }

  // 3. What the code graph says about each impacted path.
  for (const [path, record] of byPath) {
    const touched = [...byPath.keys()].filter((candidate) => nearby(candidate, path));
    const touchedSet = new Set(touched);

    for (const [filePath] of index.files)
      for (const edge of index.dependents.get(filePath) ?? []) {
        const importer = edge.path;
        if (!touched.some((item) => nearby(item, filePath)) || touchedSet.has(importer)) continue;
        if (record.dependents.some((item) => item.path === importer)) continue;
        record.dependents.push({
          path: importer,
          role: str(index.files.get(importer)?.role, "other"),
          line: edge.line,
        });
      }
    record.dependentCount = record.dependents.length;

    for (const [filePath, edges] of index.dependencies) {
      if (!touched.some((item) => nearby(item, filePath))) continue;
      for (const edge of edges) {
        if (touchedSet.has(edge.path) || record.micro.some((item) => item.path === edge.path)) continue;
        record.micro.push({
          path: edge.path,
          role: str(index.files.get(edge.path)?.role, "other"),
          line: edge.line,
        });
      }
    }

    for (const touchedPath of touched)
      for (const [filePath, file] of index.files) {
        if (!nearby(touchedPath, filePath)) continue;
        for (const service of file.services ?? [])
          if (!record.services.includes(service)) record.services.push(service);
        if (file.role === "test" && !record.tests.includes(filePath)) record.tests.push(filePath);
        if ((file.role === "route" || file.role === "api") && !record.entrypoints.includes(filePath))
          record.entrypoints.push(filePath);
      }

    record.cycles = index.analysis.cycles
      .filter((cycle) => cycle.some((item) => touched.some((t) => nearby(t, item))))
      .slice(0, 3);

    record.riskLevel = riskLevelOf(record.breakRate, record.failureCount, record.dependentCount);
  }

  return [...byPath.values()]
    .sort(
      (a, b) =>
        b.failureCount - a.failureCount ||
        b.dependentCount - a.dependentCount ||
        a.path.localeCompare(b.path),
    )
    .slice(0, 100);
}

/**
 * One path, deep: the aggregate above plus the stored pull requests and
 * commits that touched it, and the deterministic pre-change checklist.
 */
export function impactDetail(
  analysis: RepoAnalysis,
  lessons: ConsequenceLesson[],
  outcomes: OutcomeRow[],
  repository: string,
  path: string,
  history?: { commits?: Array<{ sha: string; message: string; date: string; files: string[] }> },
  pullRequests?: Array<Record<string, unknown>>,
): ImpactDetail | null {
  const all = aggregateImpacts(analysis, lessons, outcomes, repository);
  const record =
    all.find((item) => item.path === normPath(path)) ??
    (() => {
      const direct = all.find((item) => nearby(item.path, path));
      return direct ?? null;
    })();
  if (!record) return null;

  const commits = (history?.commits ?? [])
    .filter((commit) => commit.files.some((file) => nearby(file, record.path)))
    .slice(0, 10)
    .map((commit) => ({ sha: commit.sha.slice(0, 7), message: commit.message, date: commit.date }));

  const pulls = (pullRequests ?? [])
    .filter((pull) => {
      const files = Array.isArray(pull["files"]) ? (pull["files"] as string[]) : [];
      return files.some((file) => nearby(file, record.path));
    })
    .slice(0, 10)
    .map((pull) => ({
      number: str(pull["number"]),
      title: str(pull["title"]),
      state: str(pull["state"]),
      url: str(pull["html_url"]),
      merged: Boolean(pull["merged_at"]),
    }));

  const checklist: string[] = [];
  if (record.dependentCount > 0)
    checklist.push(
      `Update ${record.dependentCount} dependent file(s) — every one imports code in this path.`,
    );
  if (record.tests.length > 0)
    checklist.push(`Run the covering tests: ${record.tests.slice(0, 5).join(", ")}`);
  else
    checklist.push("No covering test is stored for this path — write one before changing it.");
  if (record.cycles.length > 0)
    checklist.push(`This path sits in an import cycle (${record.cycles[0]!.join(" → ")}) — change both ends.`);
  if (record.entrypoints.length > 0)
    checklist.push(`Endpoints affected: ${record.entrypoints.slice(0, 4).join(", ")}`);
  if (record.failureCount > 0)
    checklist.push(
      `This area failed ${record.failureCount} time(s) before${record.caughtCount ? `, ${record.caughtCount} caught by the gate` : ""} — run blast_radius with the exact before/after before committing.`,
    );
  checklist.push("Record the real outcome after the change lands, so the loop learns from it.");

  return { ...record, pullRequests: pulls, commits, checklist };
}
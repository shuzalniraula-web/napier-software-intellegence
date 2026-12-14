/**
 * Deep activity — derived intelligence, not a raw event feed.
 *
 * GitHub shows diffs, Sentry shows crashes, Gmail shows mail. None of them
 * can answer, from the same evidence:
 *
 *   1. "A change just touched a public contract — which outside pods does
 *      it put at risk, and who owns it?"        (contract risks)
 *   2. "This path keeps breaking — is this the 2nd, 5th, 9th time?"
 *      (recurrences over the signal history)
 *   3. "Last time this path changed it broke CI; here is the measured
 *      lesson and its confidence."              (memory hits — the
 *      consequence ledger joined onto live activity)
 *
 * Everything here is a pure function over data Napier already stores:
 * signals, boundary contracts, and consequence lessons. No new ingestion,
 * no model calls, no invented events — an empty derivation renders nothing.
 */

import { signalContractImpact, type BoundaryContract } from "@/lib/org-boundary";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type ActivitySignal = {
  id?: string;
  source: string;
  repositoryFullName: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  occurredAt: string;
};

export type ContractRiskEvent = {
  signalTitle: string;
  repository: string;
  path: string;
  at: string;
  contracts: Array<{
    id: string;
    name: string;
    ownerUnitId: string;
    externalUnitIds: string[];
  }>;
};

export type Recurrence = {
  repository: string;
  /** null when grouped by repeated title instead of path */
  path: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
  titles: string[];
};

export type MemoryHit = {
  lessonTitle: string;
  lesson: string;
  kind: string;
  confidence: number;
  breakRatePercent: number;
  repository: string;
  path: string | null;
  matchedSignalTitles: string[];
};

/** 1. Recent signals that touch a public contract, with downstream pods. */
export function deriveContractRisks(
  signals: ActivitySignal[],
  boundary: BoundaryContract[],
  limit = 8,
): ContractRiskEvent[] {
  const events: ContractRiskEvent[] = [];
  for (const signal of signals) {
    if (!signal.repositoryFullName || !signal.path) continue;
    const impact = signalContractImpact(boundary, {
      repositoryFullName: signal.repositoryFullName,
      path: signal.path,
    });
    if (!impact.length) continue;
    events.push({
      signalTitle: signal.title,
      repository: signal.repositoryFullName,
      path: signal.path,
      at: signal.occurredAt,
      contracts: impact.map((c) => ({
        id: c.id,
        name: c.name,
        ownerUnitId: c.ownerUnitId,
        externalUnitIds: [
          ...new Set(c.externalConsumers.map((x) => x.unitId).filter((u) => u !== c.ownerUnitId)),
        ].sort(),
      })),
    });
    if (events.length >= limit) break;
  }
  return events;
}

const ATTENTION_SEVERITIES = new Set(["warning", "error", "critical"]);

/**
 * 2. Recurrences: attention signals grouped by (repo, path) — or by
 * (repo, title) when no path is recorded — appearing at least twice.
 * Distinct occurrences only; a single sighting is not a pattern.
 */
export function deriveRecurrences(signals: ActivitySignal[], limit = 6): Recurrence[] {
  const groups = new Map<string, ActivitySignal[]>();
  for (const signal of signals) {
    if (!ATTENTION_SEVERITIES.has(signal.severity)) continue;
    if (!signal.repositoryFullName) continue;
    const key = signal.path
      ? `${signal.repositoryFullName}|path|${signal.path}`
      : `${signal.repositoryFullName}|title|${signal.title}`;
    const list = groups.get(key) ?? [];
    list.push(signal);
    groups.set(key, list);
  }

  const recurrences: Recurrence[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    recurrences.push({
      repository: sorted[0]!.repositoryFullName!,
      path: sorted[0]!.path,
      count: sorted.length,
      firstAt: sorted[0]!.occurredAt,
      lastAt: sorted[sorted.length - 1]!.occurredAt,
      titles: [...new Set(sorted.map((s) => s.title))].slice(0, 3),
    });
  }

  return recurrences
    .sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt))
    .slice(0, limit);
}

function pathInScope(candidate: string, scope: string): boolean {
  const a = candidate.replace(/\\/g, "/");
  const b = scope.replace(/\\/g, "/");
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * 3. Memory hits: consequence lessons joined onto recent signals touching
 * the lesson's path in the same repository. Only lessons with measured
 * break evidence (breaks > 0 or lift > 1.5) attach — a lesson with no
 * break history is not presented as a warning.
 */
export function deriveMemoryHits(
  signals: ActivitySignal[],
  lessons: ConsequenceLesson[],
  limit = 4,
): MemoryHit[] {
  const hits: MemoryHit[] = [];
  for (const lesson of lessons) {
    if (!lesson.path) continue;
    if (!(lesson.breaks > 0 || lesson.lift > 1.5)) continue;
    const matched = signals.filter(
      (s) =>
        s.repositoryFullName === lesson.repository && s.path && pathInScope(s.path, lesson.path!),
    );
    if (!matched.length) continue;
    hits.push({
      lessonTitle: lesson.title,
      lesson: lesson.lesson,
      kind: lesson.kind,
      confidence: lesson.confidence,
      breakRatePercent: lesson.breakRatePercent,
      repository: lesson.repository,
      path: lesson.path,
      matchedSignalTitles: [...new Set(matched.map((s) => s.title))].slice(0, 3),
    });
    if (hits.length >= limit) break;
  }
  return hits.sort((a, b) => b.breakRatePercent - a.breakRatePercent);
}

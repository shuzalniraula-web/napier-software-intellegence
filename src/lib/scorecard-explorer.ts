import {
  outcomeBreak,
  predictedBreakOf,
  type LedgerEntry,
  type OutcomeProps,
  type PredictionProps,
} from "@/lib/consequence-ledger";
import { MIN_RESOLVED_FOR_LABEL, type ConsequenceLesson } from "@/lib/neural-consequence";

/**
 * Causal Artifact Explorer record builders (pure). Every Scorecard card maps
 * to a full-page route whose records are built here from the same ledger
 * join the card counts came from, so displayed totals reconcile by
 * construction. Fields the ledger never captured (graph slice hash, CI
 * duration, branch, log excerpts) render as null → shown as
 * "not recorded" in the UI; nothing is fabricated.
 */

export const METRIC_IDS = [
  "predictions",
  "resolved",
  "caught-breaks",
  "ci-outcomes",
  "lessons",
  "protected-paths",
  "blind-spots",
  "stable-paths",
] as const;

export type MetricId = (typeof METRIC_IDS)[number];

export const isMetricId = (value: string): value is MetricId =>
  (METRIC_IDS as readonly string[]).includes(value);

export const METRIC_META: Record<MetricId, { label: string; definition: string; threshold?: string }> = {
  predictions: {
    label: "Predictions made",
    definition: "Every guard verdict Napier issued for this repository — clear, warn, or block — with its source, paths, and raw payload.",
  },
  resolved: {
    label: "Resolved outcomes",
    definition: "Every prediction matched to a real CI outcome, with the join key, match method, and time delta that tied them together.",
  },
  "caught-breaks": {
    label: "Caught breaks",
    definition: "True positives only: predictions that called a break and were proven right by CI, with the predicted ∩ failed path overlap.",
  },
  "ci-outcomes": {
    label: "CI outcomes recorded",
    definition: "Every deduplicated CI run recorded for this repository (no 1,000-row cap). Deduplication can make this lower than the Scorecard card, which counts raw outcome events.",
  },
  lessons: {
    label: "Lessons learned",
    definition: "Every path with at least one resolved outcome, its lesson kind, and the timeline of verdicts behind it.",
    threshold: `Labels (protected/stable/blind-spot) require ≥${MIN_RESOLVED_FOR_LABEL} resolved outcomes.`,
  },
  "protected-paths": {
    label: "Protected paths",
    definition: "Paths whose break rate after guarding runs at or above half of resolved changes — baseline vs. observed rate, sample size, and gating status.",
    threshold: `Label requires ≥${MIN_RESOLVED_FOR_LABEL} resolved outcomes.`,
  },
  "blind-spots": {
    label: "Blind spots",
    definition: "Changes Napier called safe that broke anyway — each miss with its attribution tier and what to fix next.",
    threshold: `Label requires ≥${MIN_RESOLVED_FOR_LABEL} resolved outcomes.`,
  },
  "stable-paths": {
    label: "Stable paths",
    definition: "Frequently changed paths with zero breaks across resolved outcomes — the proof, the churn, and recent commits.",
    threshold: `Label requires ≥${MIN_RESOLVED_FOR_LABEL} resolved outcomes with zero breaks.`,
  },
};

export type ExplorerRecord = {
  id: string;
  at: string | null;
  title: string;
  status: string;
  detail: string;
  path: string | null;
  ref: string | null;
  prNumber: number | null;
  /** Resolvable via /artifact/:id when the ledger session id exists. */
  artifactId: string | null;
  raw: Record<string, unknown>;
};

const SECRET_KEY = /token|secret|password|passwd|api[_-]?key|authorization|cookie|credential/i;
const SECRET_VALUE = /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|nvapi-[A-Za-z0-9_-]{8,}|Bearer\s+\S+|nyk_[A-Za-z0-9_-]{8,})\b/g;

/** Deep-redact secrets before anything renders or exports. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = SECRET_KEY.test(k) ? "[redacted]" : redactSecrets(v);
    return out;
  }
  if (typeof value === "string") return value.replace(SECRET_VALUE, "[redacted]");
  return value;
}

function hashId(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

const outcomeText = (entry: LedgerEntry) =>
  entry.outcome
    ? `${entry.outcome.eventType ?? "ci"} ${entry.outcome.severity ?? ""} ${entry.outcome.summary ?? ""}`.trim()
    : "no outcome yet";

function predictionRecords(joined: LedgerEntry[]): ExplorerRecord[] {
  return joined.map((entry, i) => {
    const p = entry.prediction;
    const id =
      entry.predictionSessionId ??
      `${entry.at}-${hashId(`${p.repository}|${p.ref ?? ""}|${p.path ?? ""}|${i}`)}`;
    return {
      id,
      at: entry.at,
      title: `${p.verdict ?? "verdict"} · ${p.path ?? p.repository ?? "repository"}`,
      status: entry.outcome ? (outcomeBreak(entry.outcome) === null ? "unresolved" : entry.attribution) : "pending",
      detail: `Paths: ${(p.paths ?? (p.path ? [p.path] : [])).join(", ") || "—"} · reviewed ${entry.at}`,
      path: p.path ?? null,
      ref: p.ref ?? null,
      prNumber: p.prNumber ?? null,
      artifactId: entry.predictionSessionId ?? null,
      raw: redactSecrets({
        prediction: p,
        outcome: entry.outcome,
        outcomeAt: entry.outcomeAt ?? null,
        attribution: entry.attribution,
        graphSliceHash: p.graphSliceHash ?? null,
        note: "graph_slice_hash is null on rows recorded before slice hashing existed — shown as not recorded rather than invented",
      }) as Record<string, unknown>,
    };
  });
}

function intersection(a: string[], b: string[]): string[] {
  const set = new Set(b.map((x) => x.replace(/^\/+/, "")));
  return a.map((x) => x.replace(/^\/+/, "")).filter((x) => set.has(x));
}

export type ExplorerInput = {
  joined: LedgerEntry[];
  predictions: Array<{ at: string; props: PredictionProps; sessionId?: string | null }>;
  outcomes: Array<{ at: string; props: OutcomeProps; sessionId?: string | null }>;
  lessons: ConsequenceLesson[];
  summary: {
    lessons: number;
    protectedPaths: number;
    blindSpots: number;
    stablePaths: number;
  };
};

export function buildMetricRecords(
  input: ExplorerInput,
  metric: MetricId,
): { records: ExplorerRecord[]; cardCount: number; deduped?: number } {
  const { joined, outcomes, lessons, summary } = input;
  switch (metric) {
    case "predictions":
      return { records: predictionRecords(joined), cardCount: joined.length };
    case "resolved":
      return {
        records: predictionRecords(joined.filter((e) => outcomeBreak(e.outcome) !== null)),
        cardCount: joined.filter((e) => outcomeBreak(e.outcome) !== null).length,
      };
    case "caught-breaks":
      return {
        records: joined
          .filter((e) => predictedBreakOf(e.prediction) && outcomeBreak(e.outcome) === true)
          .map((entry, i) => {
            const predicted = entry.prediction.paths ?? (entry.prediction.path ? [entry.prediction.path] : []);
            const failed = entry.outcome?.paths ?? [];
            const overlap = intersection(predicted, failed);
            return {
              id:
                entry.predictionSessionId ??
                `caught-${hashId(`${entry.at}|${entry.prediction.ref ?? ""}|${i}`)}`,
              at: entry.at,
              title: `Caught: ${entry.prediction.path ?? entry.prediction.repository ?? "change"}`,
              status: "true-positive",
              detail: `Predicted ∩ failed paths: ${overlap.join(", ") || "not recorded by the outcome event"} · CI: ${outcomeText(entry)}`,
              path: entry.prediction.path ?? null,
              ref: entry.prediction.ref ?? null,
              prNumber: entry.prediction.prNumber ?? null,
              artifactId: entry.predictionSessionId ?? null,
              raw: redactSecrets({
                prediction: entry.prediction,
                outcome: entry.outcome,
                outcomeAt: entry.outcomeAt ?? null,
                attribution: entry.attribution,
                predictedPaths: predicted,
                failedPaths: failed,
                failedPathOverlap: overlap,
                failingChecksExcerpt: entry.outcome?.logExcerpt ?? entry.outcome?.summary ?? null,
                diffReference: entry.prediction.ref ?? null,
              }) as Record<string, unknown>,
            };
          }),
        cardCount: joined.filter(
          (e) => predictedBreakOf(e.prediction) && outcomeBreak(e.outcome) === true,
        ).length,
      };
    case "ci-outcomes": {
      const seen = new Set<string>();
      const deduped = outcomes.filter((o) => {
        const key =
          o.props.deliveryId ??
          o.sessionId ??
          `${o.props.repository}|${o.props.ref ?? ""}|${o.at}|${o.props.summary ?? ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return {
        records: deduped.map((o, i) => {
          const broke = outcomeBreak(o.props);
          return {
            id: o.sessionId ?? `ci-${hashId(`${o.at}|${o.props.ref ?? ""}|${i}`)}`,
            at: o.at,
            title: `${o.props.eventType ?? "ci"} · ${o.props.repository ?? ""}`,
            status: broke === null ? "unknown" : broke ? "broke" : "held",
            detail:
              `${o.props.summary ?? ""} · branch: ${o.props.branch ?? "not recorded"} · ` +
              `duration: ${typeof o.props.durationMs === "number" ? `${Math.round(o.props.durationMs)}ms` : "not recorded"}`,
            path: o.props.paths?.[0] ?? null,
            ref: o.props.ref ?? null,
            prNumber: o.props.prNumber ?? null,
            artifactId: o.sessionId ?? null,
            raw: redactSecrets({
              outcome: o.props,
              at: o.at,
              sessionId: o.sessionId ?? null,
              durationMs: o.props.durationMs ?? null,
              branch: o.props.branch ?? null,
              logExcerpt: o.props.logExcerpt ?? null,
              note: "duration/branch/logExcerpt are null on rows recorded before ingestion captured them — shown as not recorded rather than invented",
            }) as Record<string, unknown>,
          };
        }),
        cardCount: outcomes.length,
        deduped: deduped.length,
      };
    }
    case "lessons":
      return {
        records: lessons
          .filter((l) => l.resolved >= 1)
          .map((lesson) => ({
            id: lesson.id,
            at: lesson.lastAt,
            title: `${lesson.path ?? lesson.repository} — ${lesson.title}`,
            status: lesson.kind,
            detail: `${lesson.lesson} (${lesson.breaks}/${lesson.resolved} broke)`,
            path: lesson.path,
            ref: null,
            prNumber: null,
            artifactId: lesson.id,
            raw: redactSecrets({ lesson }) as Record<string, unknown>,
          })),
        cardCount: summary.lessons,
      };
    case "protected-paths":
    case "blind-spots":
    case "stable-paths": {
      const kind =
        metric === "protected-paths" ? "protected-path" : metric === "blind-spots" ? "blind-spot" : "stable-path";
      const ofKind = lessons.filter((l) => l.kind === kind);
      const cardCount =
        metric === "protected-paths"
          ? summary.protectedPaths
          : metric === "blind-spots"
            ? summary.blindSpots
            : summary.stablePaths;
      return {
        records: ofKind.map((lesson) => ({
          id: lesson.id,
          at: lesson.lastAt,
          title: lesson.path ?? lesson.repository,
          status: lesson.kind,
          detail:
            `${lesson.lesson} Baseline break rate ${Math.round(lesson.baseRate * 100)}% vs observed ` +
            `${lesson.breakRatePercent}% · n=${lesson.resolved} resolved (label needs ≥${MIN_RESOLVED_FOR_LABEL})`,
          path: lesson.path,
          ref: null,
          prNumber: null,
          artifactId: lesson.id,
          raw: redactSecrets({
            lesson,
            baselineVsObserved: { baseRate: lesson.baseRate, breakRate: lesson.breakRate },
            sampleSize: lesson.resolved,
            thresholdGating: lesson.resolved >= MIN_RESOLVED_FOR_LABEL ? "labeled" : "below threshold",
          }) as Record<string, unknown>,
        })),
        cardCount,
      };
    }
  }
}

/** Records for one path drill-down: every joined verdict touching the path. */
export function buildPathRecords(input: ExplorerInput, path: string): ExplorerRecord[] {
  const touching = input.joined.filter((entry) => {
    const paths = entry.prediction.paths ?? (entry.prediction.path ? [entry.prediction.path] : []);
    return paths.some((p) => p === path || p.startsWith(`${path}/`) || path.startsWith(`${p}/`));
  });
  const lesson = input.lessons.find((l) => l.path === path);
  const records = predictionRecords(touching);
  if (lesson)
    records.unshift({
      id: lesson.id,
      at: lesson.lastAt,
      title: `Lesson: ${lesson.title}`,
      status: lesson.kind,
      detail: `${lesson.lesson} (${lesson.breaks}/${lesson.resolved} broke, confidence ${Math.round(lesson.confidence * 100)}%)`,
      path: lesson.path,
      ref: null,
      prNumber: null,
      artifactId: lesson.id,
      raw: redactSecrets({ lesson }) as Record<string, unknown>,
    });
  return records;
}

export const encodeCursor = (offset: number) =>
  Buffer.from(JSON.stringify({ o: offset }), "utf8").toString("base64url");

export function decodeCursor(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown };
    return typeof parsed.o === "number" && parsed.o >= 0 ? Math.floor(parsed.o) : 0;
  } catch {
    return 0;
  }
}

const csvCell = (value: unknown) => {
  const s = value == null ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Lesson ids are stableId(repository, path, kind) = enc(repo)|enc(path)|kind
 * with %XX escapes written as _XX. Parse one back to its repo for the
 * /artifact/:id resolver's authorization check (exact lesson match by id
 * is still verified against the loaded lessons afterwards).
 */
export function parseLessonArtifactId(
  id: string,
): { repository: string; path: string | null; kind: string } | null {
  const parts = id.split("|");
  if (parts.length !== 3) return null;
  const decode = (seg: string) => {
    try {
      return decodeURIComponent(seg.replace(/_([0-9A-Fa-f]{2})/g, "%$1"));
    } catch {
      return seg;
    }
  };
  const repository = decode(parts[0]!);
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)) return null;
  return {
    repository,
    path: parts[1] === "*" ? null : decode(parts[1]!),
    kind: parts[2]!,
  };
}

export function recordsToCsv(records: ExplorerRecord[]): string {
  const header = "id,at,title,status,path,ref,prNumber,detail";
  const lines = records.map((r) =>
    [r.id, r.at ?? "", r.title, r.status, r.path ?? "", r.ref ?? "", r.prNumber ?? "", r.detail]
      .map(csvCell)
      .join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}

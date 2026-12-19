import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import type { ConsequenceMemoryRecord } from "@/lib/consequence-records";
import { explainLesson } from "@/lib/consequence-explain";
import { readJsonSafe } from "@/lib/safe-json";

/**
 * Consequence Memory — one list, one line per item, nothing else.
 * Click any line to open the full explanation on its own page.
 * No filters, no search, no counts, no cards.
 */

type Row = {
  id: string;
  title: string;
  meta: string;
  dot: string;
  href: string;
  at: string;
};

const KIND_DOT: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "bg-amber-400",
  "blind-spot": "bg-rose-400",
  "over-guard": "bg-sky-400",
  "stable-path": "bg-emerald-400",
  unproven: "bg-slate-400",
};

const KIND_LABEL: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Protected",
  "blind-spot": "Blind spot",
  "over-guard": "Over-guarded",
  "stable-path": "Stable",
  unproven: "Watching",
};

const STATUS_DOT: Record<string, string> = {
  solved: "bg-emerald-500",
  open: "bg-rose-400",
  regressed: "bg-amber-400",
  mitigated: "bg-sky-400",
};

function placeName(lesson: ConsequenceLesson): string {
  if (!lesson.path) return lesson.repository;
  const segments = lesson.path.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? lesson.path;
}

function lessonRow(lesson: ConsequenceLesson, workspaceId: string): Row {
  const explain = explainLesson(lesson);
  return {
    id: lesson.id,
    title: placeName(lesson),
    meta: `${KIND_LABEL[lesson.kind]} · ${lesson.repository}${lesson.path ? ` · ${lesson.path}` : ""} · ${explain.what.slice(0, 90)}`,
    dot: KIND_DOT[lesson.kind],
    href: `/team/${workspaceId}?lesson=${encodeURIComponent(lesson.id)}`,
    at: lesson.lastAt,
  };
}

function recordRow(record: ConsequenceMemoryRecord, workspaceId: string): Row {
  return {
    id: record.id,
    title: record.previous_error?.summary ?? `${record.repository} error`,
    meta: `${record.resolution_status} · ${record.repository} · impact ${record.impact_count}`,
    dot: STATUS_DOT[record.resolution_status] ?? "bg-slate-400",
    href: `/team/${workspaceId}?record=${encodeURIComponent(record.id)}`,
    at: record.last_seen_at,
  };
}

export function WorkspaceConsequence({ workspaceId }: { workspaceId: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNote(null);

    const lessons = fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?limit=25&offset=0`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { lessons?: ConsequenceLesson[] } | null;
        if (!response.ok) throw new Error("Consequence lessons unavailable.");
        return Array.isArray(data?.lessons) ? data.lessons : [];
      })
      .catch(() => [] as ConsequenceLesson[]);

    const records = fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence-records?limit=25&offset=0`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as {
          records?: ConsequenceMemoryRecord[];
          note?: string;
        } | null;
        return { records: Array.isArray(data?.records) ? data.records : [], note: data?.note ?? null };
      })
      .catch(() => ({ records: [] as ConsequenceMemoryRecord[], note: null as string | null }));

    Promise.all([lessons, records]).then(([lessonRows, incidentData]) => {
      if (!active) return;
      const merged = [
        ...lessonRows.map((lesson) => lessonRow(lesson, workspaceId)),
        ...incidentData.records.map((record) => recordRow(record, workspaceId)),
      ].sort((a, b) => b.at.localeCompare(a.at));
      setRows(merged);
      setNote(incidentData.note);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  if (loading)
    return (
      <div className="text-muted-foreground mx-auto max-w-2xl py-10 text-xs">Loading…</div>
    );

  return (
    <div className="mx-auto max-w-2xl py-2">
      <h2 className="text-xl font-medium tracking-tight">Consequence Memory</h2>
      {note && <p className="text-muted-foreground mt-1 text-xs">{note}</p>}

      {rows.length === 0 ? (
        <p className="text-muted-foreground mt-6 text-sm">
          Nothing recorded yet. Napier writes this from real CI runs and reviewed changes.
        </p>
      ) : (
        <div className="mt-4">
          {rows.map((row) => (
            <a
              key={row.id}
              href={row.href}
              className="group block border-b border-border/60 py-3 last:border-b-0"
            >
              <span className="flex items-baseline gap-2.5">
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${row.dot}`}
                />
                <span className="min-w-0 flex-1 truncate text-sm group-hover:underline">
                  {row.title}
                </span>
              </span>
              <span className="text-muted-foreground mt-1 block truncate pl-4 text-xs">
                {row.meta}
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

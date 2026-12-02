import { useEffect, useMemo, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { ConsequencePanel } from "@/components/graph/ConsequencePanel";

/** Titles are deterministic per kind, so the client renders them itself. */
const KIND_TITLE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Treat this path as protected",
  "blind-spot": "Our guard was too confident here",
  "over-guard": "Our guard cried wolf here",
  "stable-path": "This path has been stable",
  unproven: "Not enough outcomes yet",
};

type Summary = {
  lessons: number;
  learned: number;
  protectedPaths: number;
  blindSpots: number;
  overGuards: number;
  stablePaths: number;
  averageConfidence: number;
  reviewsExplained: number;
  outcomesExplained: number;
};

type Props = { workspaceId: string };

/**
 * Company consequence memory. Shows what every agent and human has actually
 * paid for, and lets a lead look up any path before a change is made.
 */
export function WorkspaceConsequence({ workspaceId }: Props) {
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ConsequenceLesson | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence`)
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as {
              lessons: ConsequenceLesson[];
              summary: Summary;
            })
          : null,
      )
      .then((data) => {
        if (!active) return;
        setLessons(data?.lessons ?? []);
        setSummary(data?.summary ?? null);
      })
      .catch(() => {
        if (!active) return;
        setLessons([]);
        setSummary(null);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return lessons;
    return lessons.filter(
      (lesson) =>
        lesson.repository.toLowerCase().includes(needle) ||
        (lesson.path ?? "").toLowerCase().includes(needle) ||
        lesson.lesson.toLowerCase().includes(needle),
    );
  }, [lessons, query]);

  if (loading)
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" />
        Reading consequence memory…
      </div>
    );

  if (!lessons.length)
    return (
      <div className="py-10">
        <h2 className="text-sm font-semibold">What we learned here</h2>
        <p className="text-muted-foreground mt-1 text-xs">
          No consequence history yet. Nykst learns this from reviewed changes and the real CI or
          deploy outcome that follows. Connect a repository and review a change — the first lesson
          appears here.
        </p>
      </div>
    );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-semibold">Consequence memory</h2>
        <p className="text-muted-foreground mt-1 text-xs">
          What your company already paid for. Every lesson came from a reviewed change and a real CI
          or deploy outcome.
        </p>
      </div>
      {summary && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
          <span>
            <strong className="font-mono">{summary.learned}</strong> learned lessons
          </span>
          <span>
            <strong className="font-mono">{summary.protectedPaths}</strong> protected paths
          </span>
          <span>
            <strong className="font-mono">{summary.blindSpots}</strong> blind spots
          </span>
          <span>
            <strong className="font-mono">{summary.overGuards}</strong> over-guarded paths
          </span>
          <span>
            <strong className="font-mono">{summary.outcomesExplained}</strong> outcomes explained
          </span>
          <span>
            <strong className="font-mono">{Math.round(summary.averageConfidence * 100)}%</strong>{" "}
            avg confidence
          </span>
        </div>
      )}

      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-3.5" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter by repository, path or lesson"
          className="border-border bg-background focus-visible:border-primary w-full rounded-lg py-1.5 pr-3 pl-8 text-xs outline-none"
        />
      </div>

      {selected ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="text-muted-foreground hover:text-foreground text-xs"
          >
            ← All lessons
          </button>
          <div className="space-y-1">
            <p className="font-mono text-[11px] text-muted-foreground">
              {selected.repository}
              {selected.path ? ` · ${selected.path}` : ""}
            </p>
            <ConsequencePanel lesson={selected} />
          </div>
        </div>
      ) : (
        <ul className="divide-border divide-y">
          {filtered.map((lesson) => (
            <li key={lesson.id}>
              <button
                type="button"
                onClick={() => setSelected(lesson)}
                className="hover:bg-surface-2 w-full px-1 py-2.5 text-left transition-colors"
              >
                <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="text-foreground font-medium">
                    {KIND_TITLE[lesson.kind] ?? lesson.title}
                  </span>
                  <span className="text-muted-foreground font-mono text-[10px]">
                    {lesson.repository}
                    {lesson.path ? ` · ${lesson.path}` : ""}
                  </span>
                </div>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                  {lesson.lesson}
                </p>
              </button>
            </li>
          ))}
          {!filtered.length && (
            <li className="text-muted-foreground py-6 text-center text-xs">
              Nothing matches that filter.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

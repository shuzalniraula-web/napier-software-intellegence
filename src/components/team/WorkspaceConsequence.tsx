import { useEffect, useMemo, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { ConsequencePanel } from "@/components/graph/ConsequencePanel";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { fetchOrgCached } from "@/lib/org-cache";
import { explainLesson } from "@/lib/consequence-explain";
import { contractPathInScope } from "@/lib/contracts";
import type { BoundaryContract } from "@/lib/org-boundary";

type OrgView = {
  units: Array<{ id: string; name: string; leadLogin: string | null }>;
  repoToUnitId: Record<string, string>;
  boundaryContracts: BoundaryContract[];
};

function shortDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value.slice(0, 10) : d.toLocaleDateString();
}

function Eyebrow({ children }: { children: string }) {
  return (
    <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
      {children}
    </p>
  );
}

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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [org, setOrg] = useState<OrgView | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ConsequenceLesson | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence`,
        );
        const raw = await readJsonSafe(response);
        if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
        if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
        const data = raw as {
          lessons: ConsequenceLesson[];
          summary: Summary;
          degraded?: boolean;
          note?: string;
        };
        if (data.degraded && data.note) setLoadError(data.note);
        if (!active) return;
        setLessons(Array.isArray(data.lessons) ? data.lessons : []);
        setSummary(data.summary ?? null);
      } catch (cause) {
        if (!active) return;
        setLessons([]);
        setSummary(null);
        setLoadError(cause instanceof Error ? cause.message : "Could not load consequence memory.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    // Org context for team impact (fail-soft: sections degrade to plain repo/path).
    fetchOrgCached<OrgView>(workspaceId, async () => {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`);
      return response.ok ? ((await readJsonSafe(response)) as OrgView | null) : null;
    })
      .then((data) => {
        if (active && data) setOrg(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [workspaceId, retryNonce]);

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

  if (loadError)
    return (
      <div className="space-y-3 py-10">
        <h2 className="text-sm font-semibold">Consequence Memory</h2>
        <p role="alert" className="text-sm text-rose-300">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => setRetryNonce((n) => n + 1)}
          className="border-border hover:border-primary/40 rounded-lg border px-3 py-2 text-xs font-medium"
        >
          Try again
        </button>
      </div>
    );

  if (!lessons.length)
    return (
      <div className="py-10">
        <h2 className="text-sm font-semibold">Consequence Memory</h2>
        <p className="text-muted-foreground mt-1 text-xs">
          No consequence history yet. Napier learns this from reviewed changes and the real CI or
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
        <div className="space-y-5">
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

          {(() => {
            const explain = explainLesson(selected);
            const unitName = (id: string) => org?.units.find((u) => u.id === id)?.name ?? id;
            const ownerUnitId = org?.repoToUnitId[selected.repository];
            const ownerUnit = org?.units.find((u) => u.id === ownerUnitId);
            const publicForPath = (org?.boundaryContracts ?? []).filter(
              (c) =>
                c.visibility === "public" &&
                c.owner === selected.repository &&
                c.path &&
                selected.path &&
                contractPathInScope(c.path, [selected.path]),
            );
            const externalUnits = [
              ...new Set(publicForPath.flatMap((c) => c.externalConsumers.map((x) => x.unitId))),
            ].filter((u) => u !== ownerUnitId);
            const history: Array<[string, string]> = [
              ["Changes reviewed", String(selected.reviews)],
              ["Outcomes checked in CI", String(selected.resolved)],
              ["Broke", String(selected.breaks)],
              ["Caught before merge", String(selected.caught)],
              ["Missed (broke in CI)", String(selected.misses)],
              ["False alarms", String(selected.falseAlarms)],
            ];
            return (
              <>
                <section className="space-y-1.5">
                  <Eyebrow>What happened</Eyebrow>
                  <p className="max-w-2xl text-[13px] leading-relaxed">{explain.what}</p>
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>Impact on the team</Eyebrow>
                  {publicForPath.length > 0 ? (
                    <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                      This path is a public contract ({publicForPath.map((c) => c.name).join(", ")}
                      ). Other pods consume it:{" "}
                      {externalUnits.map(unitName).join(", ") || "its own pod"}. A break here does
                      not stay local — it reaches those pods.
                    </p>
                  ) : (
                    <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                      No public contract is recorded for this exact path in stored analysis, so the
                      impact stays inside {ownerUnit?.name ?? selected.repository} unless a consumer
                      outside it imports this code.
                    </p>
                  )}
                  {ownerUnit && (
                    <p className="text-muted-foreground text-[11px]">
                      Owning pod: {ownerUnit.name}
                      {ownerUnit.leadLogin ? ` · lead @${ownerUnit.leadLogin}` : ""}
                    </p>
                  )}
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>The history, in numbers</Eyebrow>
                  <div className="grid max-w-2xl grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
                    {history.map(([label, value]) => (
                      <p key={label} className="text-[11px]">
                        <span className="text-muted-foreground">{label}: </span>
                        <span className="font-mono font-medium">{value}</span>
                      </p>
                    ))}
                  </div>
                  <p className="text-muted-foreground text-[10px]">
                    First seen {shortDate(selected.firstAt)} · most recent{" "}
                    {shortDate(selected.lastAt)} · break rate {selected.breakRatePercent}% vs{" "}
                    {Math.round(selected.baseRate * 100)}% company baseline ({selected.lift}×)
                  </p>
                  {selected.evidenceRefs.length > 0 && (
                    <p className="text-muted-foreground font-mono text-[10px] leading-relaxed">
                      Evidence: {selected.evidenceRefs.join(" · ")}
                    </p>
                  )}
                </section>

                <section className="space-y-1.5">
                  <Eyebrow>How it was handled</Eyebrow>
                  <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
                    {explain.handled}
                  </p>
                </section>
              </>
            );
          })()}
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
                <p className="text-muted-foreground mt-1 font-mono text-[10px]">
                  {lesson.breaks}/{lesson.resolved} broke · {lesson.breakRatePercent}% · caught{" "}
                  {lesson.caught} · missed {lesson.misses} · last {shortDate(lesson.lastAt)}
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

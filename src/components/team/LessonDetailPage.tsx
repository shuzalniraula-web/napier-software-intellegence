import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { ConsequencePanel } from "@/components/graph/ConsequencePanel";
import {
  evidenceRefUrl,
  explainLesson,
  githubCodeUrl,
  lessonDisplay,
} from "@/lib/consequence-explain";
import { contractPathInScope } from "@/lib/contracts";
import { fetchOrgCached } from "@/lib/org-cache";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import type { BoundaryContract } from "@/lib/org-boundary";

/**
 * One lesson, fully opened: what happened, who it reaches, the numbers,
 * the evidence — and a direct jump to the exact code in the exact repo
 * (including cross-repository consumers). Reached from any lesson row in
 * Consequence Memory; back returns to the list with its state intact.
 */

type OrgView = {
  units: Array<{ id: string; name: string; leadLogin: string | null }>;
  repoToUnitId: Record<string, string>;
  boundaryContracts: BoundaryContract[];
};

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
      {children}
    </p>
  );
}

function shortDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value.slice(0, 10) : d.toLocaleDateString();
}

function clipCode(code: string): string {
  const lines = code.split("\n");
  return lines.length > 14 ? [...lines.slice(0, 14), "…"].join("\n") : code;
}

const KIND_TITLE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Treat this path as protected",
  "blind-spot": "Our guard was too confident here",
  "over-guard": "Our guard cried wolf here",
  "stable-path": "This path has been stable",
  unproven: "Not enough outcomes yet",
};

export function LessonDetailPage({
  workspaceId,
  lessonId,
}: {
  workspaceId: string;
  lessonId: string;
}) {
  const [lesson, setLesson] = useState<ConsequenceLesson | null>(null);
  const [related, setRelated] = useState<ConsequenceLesson[]>([]);
  const [org, setOrg] = useState<OrgView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?lessonId=${encodeURIComponent(lessonId)}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        const raw = await readJsonSafe(response);
        if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
        if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
        const data = raw as {
          lesson: ConsequenceLesson;
          related?: ConsequenceLesson[];
        };
        if (!active) return;
        setLesson(data.lesson);
        setRelated(Array.isArray(data.related) ? data.related : []);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : "Could not load this lesson.");
      } finally {
        if (active) setLoading(false);
      }
    })();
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
  }, [workspaceId, lessonId]);

  if (loading)
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" />
        Opening this lesson…
      </div>
    );

  if (error || !lesson)
    return (
      <div className="space-y-3 py-10">
        <button
          type="button"
          onClick={() => window.history.back()}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        >
          <ArrowLeft className="size-3.5" /> All lessons
        </button>
        <p role="alert" className="text-sm text-rose-300">
          {error ?? "Lesson not found."}
        </p>
      </div>
    );

  const explain = explainLesson(lesson);
  const display = lessonDisplay(lesson);
  const codeUrl = githubCodeUrl(lesson.repository, lesson.path);
  const unitName = (id: string) => org?.units.find((u) => u.id === id)?.name ?? id;
  const ownerUnitId = org?.repoToUnitId[lesson.repository];
  const ownerUnit = org?.units.find((u) => u.id === ownerUnitId);
  const publicForPath = (org?.boundaryContracts ?? []).filter(
    (c) =>
      c.visibility === "public" &&
      c.owner === lesson.repository &&
      c.path &&
      lesson.path &&
      contractPathInScope(c.path, [lesson.path]),
  );
  const history: Array<[string, string]> = [
    ["Changes reviewed", String(lesson.reviews)],
    ["Outcomes checked in CI", String(lesson.resolved)],
    ["Broke", String(lesson.breaks)],
    ["Caught before merge", String(lesson.caught)],
    ["Missed (broke in CI)", String(lesson.misses)],
    ["False alarms", String(lesson.falseAlarms)],
  ];

  return (
    <div className="animate-rise mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6">
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => window.history.back()}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        >
          <ArrowLeft className="size-3.5" /> All lessons
        </button>
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            {KIND_TITLE[lesson.kind] ?? lesson.title}
          </h2>
          <p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
            <span>
              {lesson.repository}
              {lesson.path ? ` · ${lesson.path}` : ""}
            </span>
            {codeUrl && (
              <a
                href={codeUrl}
                target="_blank"
                rel="noreferrer"
                className="text-primary inline-flex items-center gap-1 font-sans text-[11px] hover:underline"
              >
                View code on GitHub <ArrowUpRight className="size-3.5" />
              </a>
            )}
          </p>
        </div>
        <ConsequencePanel lesson={lesson} />
      </div>

      <section className="space-y-1.5">
        <Eyebrow>What happened</Eyebrow>
        <p className="max-w-2xl text-[13px] leading-relaxed">{explain.what}</p>
      </section>

      <section className="space-y-2">
        <Eyebrow>Impact on the team</Eyebrow>
        {publicForPath.length > 0 ? (
          <>
            <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
              This path is a public contract ({publicForPath.map((c) => c.name).join(", ")}).
              Consumed outside this unit by{" "}
              {[
                ...new Set(
                  publicForPath.flatMap((c) => c.externalConsumers.map((x) => unitName(x.unitId))),
                ),
              ].join(", ") || "its own pod"}
              . A break here does not stay local — it reaches those pods. Jump straight to the
              consuming code:
            </p>
            <ul className="space-y-1">
              {publicForPath.flatMap((c) =>
                c.externalConsumers.map((consumer, i) => {
                  const url = githubCodeUrl(consumer.repository, consumer.file);
                  return (
                    <li key={`${c.id}-${i}`} className="text-[12px]">
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary inline-flex items-center gap-1 font-mono text-[11px] hover:underline"
                        >
                          {consumer.repository} · {consumer.file}
                          <ArrowUpRight className="size-3" />
                        </a>
                      ) : (
                        <span className="font-mono text-[11px]">
                          {consumer.repository} · {consumer.file}
                        </span>
                      )}{" "}
                      <span className="text-muted-foreground">— {unitName(consumer.unitId)}</span>
                    </li>
                  );
                }),
              )}
            </ul>
          </>
        ) : (
          <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
            No public contract is recorded for this exact path in stored analysis, so the impact
            stays inside {ownerUnit?.name ?? lesson.repository} unless a consumer outside it imports
            this code.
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
          First seen {shortDate(lesson.firstAt)} · most recent {shortDate(lesson.lastAt)} · break
          rate {lesson.breakRatePercent}% vs {Math.round(lesson.baseRate * 100)}% company baseline (
          {lesson.lift}×)
        </p>
      </section>

      {lesson.evidenceRefs.length > 0 && (
        <section className="space-y-1.5">
          <Eyebrow>Evidence</Eyebrow>
          <ul className="space-y-1">
            {lesson.evidenceRefs.map((ref) => {
              const url = evidenceRefUrl(lesson.repository, ref);
              return (
                <li key={ref} className="text-[11px]">
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary inline-flex items-center gap-1 font-mono hover:underline"
                    >
                      {ref} <ArrowUpRight className="size-3" />
                    </a>
                  ) : (
                    <span className="text-muted-foreground font-mono">{ref}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="space-y-1.5">
        <Eyebrow>How it was handled</Eyebrow>
        <p className="text-muted-foreground max-w-2xl text-[12px] leading-relaxed">
          {explain.handled}
        </p>
      </section>

      {display.fix && (display.fix.before || display.fix.after) && (
        <section className="space-y-2.5">
          <Eyebrow>The prepared fix</Eyebrow>
          {display.fix.patternName && (
            <p className="text-muted-foreground text-[12px]">
              Pattern “{display.fix.patternName}”
              {display.fix.filePath ? (
                <>
                  {" "}
                  in <span className="font-mono">{display.fix.filePath}</span>
                </>
              ) : (
                ""
              )}
              .
            </p>
          )}
          {display.fix.before && (
            <div className="space-y-1">
              <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                Before
              </p>
              <pre className="text-muted-foreground max-w-2xl overflow-x-auto font-mono text-[11px] leading-relaxed">
                {clipCode(display.fix.before)}
              </pre>
            </div>
          )}
          {display.fix.after && (
            <div className="space-y-1">
              <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                After
              </p>
              <pre className="text-foreground max-w-2xl overflow-x-auto font-mono text-[11px] leading-relaxed">
                {clipCode(display.fix.after)}
              </pre>
            </div>
          )}
        </section>
      )}

      {related.length > 0 && (
        <section className="space-y-1.5 border-t border-border/60 pt-6">
          <Eyebrow>Related lessons in {lesson.repository}</Eyebrow>
          <ul className="divide-border divide-y">
            {related.map((rel) => (
              <li key={rel.id}>
                <a
                  href={`/team/${workspaceId}?lesson=${encodeURIComponent(rel.id)}`}
                  className="hover:bg-surface-2 block w-full px-1 py-3 text-left transition-colors"
                >
                  <span className="text-[13px] font-medium">
                    {KIND_TITLE[rel.kind] ?? rel.title}
                  </span>
                  <span className="text-muted-foreground ml-2 font-mono text-[11px]">
                    {rel.path ?? rel.repository} · {rel.breaks}/{rel.resolved} broke
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

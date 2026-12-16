import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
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
 * One lesson, on one page — Company-Lens style. A big plain title, the
 * story in simple words, a direct jump to the exact code in the exact
 * repo (including other repos that consume it), then the numbers as big
 * cards and two simple bars. No jargon rows, nothing buried.
 */

type OrgView = {
  units: Array<{ id: string; name: string; leadLogin: string | null }>;
  repoToUnitId: Record<string, string>;
  boundaryContracts: BoundaryContract[];
};

const KIND_TITLE: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Treat this path as protected",
  "blind-spot": "Our guard was too confident here",
  "over-guard": "Our guard cried wolf here",
  "stable-path": "This path has been stable",
  unproven: "Not enough outcomes yet",
};

const KIND_LABEL: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "Protected path",
  "blind-spot": "Blind spot",
  "over-guard": "Over-guarded",
  "stable-path": "Stable",
  unproven: "Still watching",
};

const KIND_DOT: Record<ConsequenceLesson["kind"], string> = {
  "protected-path": "bg-amber-400",
  "blind-spot": "bg-rose-400",
  "over-guard": "bg-sky-400",
  "stable-path": "bg-emerald-400",
  unproven: "bg-slate-400",
};

function shortDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value.slice(0, 10) : d.toLocaleDateString();
}

function clipCode(code: string): string {
  const lines = code.split("\n");
  return lines.length > 14 ? [...lines.slice(0, 14), "…"].join("\n") : code;
}

/** Small grey card label, Company-Lens style (“Time · age”). */
function Label({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

/** One big-number card: small label, huge number, one plain sub-line. */
function BigCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <section className="border-border bg-card rounded-2xl border p-5">
      <Label>{label}</Label>
      <p className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{value}</p>
      <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{sub}</p>
    </section>
  );
}

/** The guard's measured record on this path, in one plain sentence. */
function guardLine(lesson: ConsequenceLesson): string | null {
  const calibration = lesson.calibration;
  if (!calibration?.resolved) return null;
  const rate = calibration.breakRate
    ? `${Math.round(calibration.breakRate.center * 100)}% ±${Math.round((calibration.breakRate.high - calibration.breakRate.low) * 50)}`
    : "—";
  const flagged =
    calibration.falseAlarms + Math.round((calibration.recall ?? 0) * calibration.breaks);
  const right =
    calibration.gateRightPercent === null ? "—" : `${calibration.gateRightPercent}% (n=${flagged})`;
  return `Changes here break ${rate} of the time. Our guard was right ${right}.`;
}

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
      <div className="text-muted-foreground mx-auto flex max-w-3xl items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" />
        Opening this lesson…
      </div>
    );

  if (error || !lesson)
    return (
      <div className="mx-auto max-w-3xl space-y-3 py-8">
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
  const consumers = publicForPath.flatMap((c) =>
    c.externalConsumers.map((consumer, i) => ({ ...consumer, key: `${c.id}-${i}` })),
  );

  // Plain, honest arithmetic from the measured counts only.
  const held = lesson.resolved - lesson.breaks;
  const brokePercent =
    lesson.resolved > 0 ? Math.round((lesson.breaks / lesson.resolved) * 100) : 0;
  const brokeShare = lesson.resolved > 0 ? (lesson.breaks / lesson.resolved) * 100 : 0;
  const companyPercent = Math.round(lesson.baseRate * 100);
  const confidencePercent = Math.round(lesson.confidence * 100);
  const guard = guardLine(lesson);
  const place = lesson.path ?? lesson.repository;
  const fileName = lesson.path
    ? (lesson.path.split("/").filter(Boolean).pop() ?? lesson.path)
    : lesson.repository;

  return (
    <div className="animate-rise mx-auto max-w-3xl space-y-4 py-2">
      <button
        type="button"
        onClick={() => window.history.back()}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs transition-colors"
      >
        <ArrowLeft className="size-3.5" /> All lessons
      </button>

      {/* Title: the verdict big, the place right under it. */}
      <div>
        <p className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${KIND_DOT[lesson.kind]}`} />
          {KIND_LABEL[lesson.kind]}
          {lesson.path ? null : " · whole repository"}
        </p>
        <h2 className="mt-2 text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
          {KIND_TITLE[lesson.kind] ?? lesson.title}
        </h2>
        <p className="text-muted-foreground mt-2 text-sm sm:text-base">
          Everything you need to know about this place, on one page.
        </p>
        <p className="text-muted-foreground mt-2 font-mono text-[11px] break-all">
          {lesson.repository} · {place}
        </p>
      </div>

      {/* The story, in simple words. */}
      <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <Label>In simple words</Label>
        <p className="mt-2 text-sm leading-relaxed sm:text-[15px]">{explain.what}</p>
        <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{explain.handled}</p>
        {guard && <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{guard}</p>}
      </section>

      {/* Go to the exact code — this repo first, then any repo using it. */}
      <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <Label>Go to the code</Label>
        <div className="mt-3 divide-border/60 divide-y">
          {codeUrl ? (
            <a
              href={codeUrl}
              target="_blank"
              rel="noreferrer"
              className="group hover:bg-surface-2 -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{fileName}</span>
                <span className="text-muted-foreground block truncate font-mono text-[11px]">
                  {lesson.repository} · {place} — here
                </span>
              </span>
              <ArrowUpRight className="text-primary size-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          ) : (
            <p className="text-muted-foreground py-3 text-xs">
              {lesson.repository} · {place} — here
            </p>
          )}
          {consumers.map((consumer) => {
            const url = githubCodeUrl(consumer.repository, consumer.file);
            const inner = (
              <>
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[12px] font-medium">
                    {consumer.repository} · {consumer.file}
                  </span>
                  <span className="text-muted-foreground block text-[11px]">
                    uses this code — {unitName(consumer.unitId)}
                  </span>
                </span>
                {url && (
                  <ArrowUpRight className="text-primary size-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                )}
              </>
            );
            return url ? (
              <a
                key={consumer.key}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="group hover:bg-surface-2 -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors"
              >
                {inner}
              </a>
            ) : (
              <div key={consumer.key} className="flex items-center justify-between gap-3 px-2 py-3">
                {inner}
              </div>
            );
          })}
        </div>
        {consumers.length === 0 ? (
          <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
            Nothing outside {ownerUnit?.name ?? lesson.repository} is recorded as using this exact
            code, so a break here stays inside its own team.
          </p>
        ) : (
          <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
            A break here does not stay local — it reaches those teams too. Tap any line above to
            open that exact code in its own repo.
          </p>
        )}
        {ownerUnit && (
          <p className="text-muted-foreground mt-2 text-[11px]">
            Owning pod: {ownerUnit.name}
            {ownerUnit.leadLogin ? ` · lead @${ownerUnit.leadLogin}` : ""}
          </p>
        )}
      </section>

      {/* The one picture: held vs broke. */}
      <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <Label>Checked changes here</Label>
        <div className="bg-surface-2 mt-4 flex h-4 overflow-hidden rounded-full">
          {lesson.resolved > 0 ? (
            <>
              <div className="bg-emerald-500" style={{ width: `${100 - brokeShare}%` }} />
              <div className="bg-rose-500" style={{ width: `${brokeShare}%` }} />
            </>
          ) : (
            <div className="bg-muted-foreground/30 w-full" />
          )}
        </div>
        <div className="mt-2 flex items-center justify-between text-xs">
          <span>
            <span className="mr-1.5 inline-block size-2 rounded-full bg-emerald-500" />
            Held · {held}
          </span>
          <span>
            Broke · {lesson.breaks}
            <span className="mr-1.5 ml-3 inline-block size-2 rounded-full bg-rose-500" />
          </span>
        </div>
        <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
          {lesson.resolved === 0
            ? "No outcome checked yet — Napier is still watching this place."
            : lesson.breaks === 0
              ? "Nothing broke in this stretch."
              : `${lesson.breaks} of ${lesson.resolved} checked changes broke (${brokePercent}%).`}
        </p>
      </section>

      {/* The numbers, big and plain. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <BigCard
          label="Checked changes"
          value={String(lesson.resolved)}
          sub={`${lesson.reviews} change${lesson.reviews === 1 ? "" : "s"} reviewed in total`}
        />
        <BigCard
          label="Broke"
          value={lesson.resolved > 0 ? `${brokePercent}%` : "—"}
          sub={
            lesson.resolved > 0
              ? `${lesson.breaks} of ${lesson.resolved} checked changes broke`
              : "No outcome checked yet"
          }
        />
        <BigCard
          label="Caught in time"
          value={String(lesson.caught)}
          sub={
            lesson.breaks > 0 ? "Stopped before they shipped" : "Nothing broke, so nothing to catch"
          }
        />
        <BigCard
          label="Missed"
          value={String(lesson.misses)}
          sub={lesson.breaks > 0 ? "Broke later, in CI" : "Nothing slipped through"}
        />
      </div>
      {(lesson.falseAlarms > 0 || lesson.resolved > 0) && (
        <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
          {lesson.falseAlarms > 0 && (
            <>
              False alarms: {lesson.falseAlarms} — Napier flagged them, nothing broke.
              {lesson.resolved > 0 ? " " : ""}
            </>
          )}
          {lesson.resolved > 0 && (
            <>
              Trust in this lesson: {confidencePercent}% — backed by {lesson.resolved} checked
              outcome{lesson.resolved === 1 ? "" : "s"}.
            </>
          )}
        </p>
      )}

      {/* Here vs everywhere else. */}
      <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <Label>Here vs the company average</Label>
        <div className="mt-4 space-y-3">
          <div>
            <div className="flex items-center justify-between text-xs">
              <span>This place</span>
              <span className="font-medium">{lesson.resolved > 0 ? `${brokePercent}%` : "—"}</span>
            </div>
            <div className="bg-surface-2 mt-1.5 h-2.5 overflow-hidden rounded-full">
              <div
                className="bg-rose-500 h-full rounded-full"
                style={{ width: `${lesson.resolved > 0 ? brokePercent : 0}%` }}
              />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Everywhere else</span>
              <span className="text-muted-foreground font-medium">{companyPercent}%</span>
            </div>
            <div className="bg-surface-2 mt-1.5 h-2.5 overflow-hidden rounded-full">
              <div
                className="bg-muted-foreground/60 h-full rounded-full"
                style={{ width: `${companyPercent}%` }}
              />
            </div>
          </div>
        </div>
        <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
          {lesson.resolved > 0
            ? `Changes here broke ${brokePercent}% of the time; the company average is ${companyPercent}% (${lesson.lift}×).`
            : "Not enough checked outcomes here to compare yet."}
        </p>
      </section>

      {/* The proof behind it. */}
      {lesson.evidenceRefs.length > 0 && (
        <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
          <Label>The proof behind this lesson</Label>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {lesson.evidenceRefs.map((ref) => {
              const url = evidenceRefUrl(lesson.repository, ref);
              return url ? (
                <a
                  key={ref}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="border-border bg-surface-2 hover:border-primary/40 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors"
                >
                  {ref}
                  <ArrowUpRight className="size-3" />
                </a>
              ) : (
                <span
                  key={ref}
                  className="border-border bg-surface-2 text-muted-foreground rounded-full border px-2.5 py-1 font-mono text-[11px]"
                >
                  {ref}
                </span>
              );
            })}
          </div>
          <p className="text-muted-foreground mt-3 text-[11px] leading-relaxed">
            Commits and pull requests behind this lesson — tap one to open it on GitHub.
          </p>
        </section>
      )}

      {/* A prepared fix, when there is one. */}
      {display.fix && (display.fix.before || display.fix.after) && (
        <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
          <Label>A fix is already prepared</Label>
          {display.fix.patternName && (
            <p className="text-muted-foreground mt-2 text-xs">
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
            <div className="mt-3">
              <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                Before
              </p>
              <pre className="text-muted-foreground bg-surface-2 mt-1 overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
                {clipCode(display.fix.before)}
              </pre>
            </div>
          )}
          {display.fix.after && (
            <div className="mt-3">
              <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                After
              </p>
              <pre className="text-foreground bg-surface-2 mt-1 overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
                {clipCode(display.fix.after)}
              </pre>
            </div>
          )}
        </section>
      )}

      {/* More lessons in this repo — same simple cards. */}
      {related.length > 0 && (
        <section className="space-y-3 pt-2">
          <p className="text-base font-semibold tracking-tight">
            More lessons in {lesson.repository}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {related.map((rel, i) => (
              <a
                key={rel.id}
                href={`/team/${workspaceId}?lesson=${encodeURIComponent(rel.id)}`}
                className="group border-border bg-card hover:border-primary/40 block rounded-2xl border p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${KIND_DOT[rel.kind]}`}
                    />
                    {KIND_LABEL[rel.kind]}
                  </span>
                  <span className="text-muted-foreground/70 font-mono text-xs">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <p className="mt-3 line-clamp-2 text-base leading-snug font-semibold break-all">
                  {rel.path
                    ? (rel.path.split("/").filter(Boolean).pop() ?? rel.path)
                    : rel.repository}
                </p>
                <p className="text-muted-foreground mt-2 line-clamp-2 text-xs leading-relaxed">
                  {lessonDisplay(rel).summary}
                </p>
                <p className="text-muted-foreground mt-3 text-[11px]">
                  {rel.resolved > 0
                    ? `${rel.breaks} of ${rel.resolved} broke`
                    : "No outcome checked yet"}{" "}
                  ·{" "}
                  <span className="text-primary inline-flex items-center gap-0.5 font-medium opacity-0 transition-opacity group-hover:opacity-100">
                    Open <ArrowUpRight className="size-3" />
                  </span>
                </p>
              </a>
            ))}
          </div>
        </section>
      )}

      <p className="text-muted-foreground/80 pt-2 text-[11px] leading-relaxed">
        First seen {shortDate(lesson.firstAt)} · most recent {shortDate(lesson.lastAt)}. Every
        number comes from a reviewed change and its real CI outcome.
      </p>
    </div>
  );
}

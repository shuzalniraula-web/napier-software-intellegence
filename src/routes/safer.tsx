import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import type { SafetyTrend } from "@/lib/safety-trend.server";

/**
 * The promise, measured: "it gets safer every week, with nobody maintaining
 * that." This page is the evidence — a real break rate per week from real CI
 * outcomes, and the lessons that make a repeat failure impossible.
 */
export const Route = createFileRoute("/safer")({
  head: () => ({
    meta: [
      { title: "Getting safer — Nykst" },
      {
        name: "description",
        content:
          "Is your code measurably getting safer? The break rate per week, measured from real CI outcomes, and the lessons that make a repeat failure impossible.",
      },
    ],
  }),
  component: SaferPage,
});

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "ready"; trend: SafetyTrend };

const MIN_RATE = 0;
const MAX_RATE = 100;

function rateY(rate: number, height: number) {
  const clamped = Math.max(MIN_RATE, Math.min(MAX_RATE, rate));
  return height - (clamped / MAX_RATE) * height;
}

function SaferPage() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    fetch("/api/safer")
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as SafetyTrend;
      })
      .then((trend) => active && setState({ kind: "ready", trend }))
      .catch(() => active && setState({ kind: "missing" }));
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="bg-background min-h-screen px-4 py-10 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header>
          <p className="text-primary font-mono text-[10px] tracking-[0.24em] uppercase">
            The proof
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Is this company measurably getting safer?
          </h1>
          <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
            The only honest measure is what CI said after a change landed. Every point below comes
            from a real outcome — no targets, no projections.
          </p>
        </header>

        {state.kind === "loading" && (
          <p className="text-muted-foreground flex items-center gap-2 py-16 text-sm">
            <LoaderCircle className="size-4 animate-spin" /> Measuring…
          </p>
        )}

        {state.kind === "missing" && (
          <section className="border-border bg-card/60 rounded-2xl border p-8 text-center">
            <h2 className="text-lg font-semibold">Nothing to measure yet</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm leading-relaxed">
              Gate a change, merge it, and let CI report what happened. This page fills itself in
              from then on — no one maintains it.
            </p>
          </section>
        )}

        {state.kind === "ready" && (
          <>
            <section className="border-border bg-card/60 rounded-2xl border p-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    Break rate, latest measured week
                  </p>
                  <p className="mt-1 font-mono text-4xl font-semibold">
                    {state.trend.latestWeekRate === null
                      ? "—"
                      : `${state.trend.latestWeekRate}%`}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    {state.trend.improvement === null ? "Trend" : "Change since the first measured week"}
                  </p>
                  <p
                    className={
                      state.trend.improvement === null
                        ? "text-muted-foreground mt-1 font-mono text-2xl font-semibold"
                        : state.trend.improvement > 0
                          ? "mt-1 font-mono text-2xl font-semibold text-emerald-400"
                          : "mt-1 font-mono text-2xl font-semibold text-amber-400"
                    }
                  >
                    {state.trend.improvement === null
                      ? "needs 2 weeks"
                      : `${state.trend.improvement > 0 ? "−" : "+"}${Math.abs(state.trend.improvement)} pts`}
                  </p>
                </div>
              </div>

              <p className="text-muted-foreground mt-4 text-[12px] leading-relaxed">
                {state.trend.honest}
              </p>

              {state.trend.weeks.some((week) => week.resolved > 0) && <TrendChart trend={state.trend} />}
            </section>

            <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ["Verified outcomes", state.trend.totalResolved],
                ["Broke", state.trend.totalBreaks],
                ["Lessons held", state.trend.lessonsNow],
                ["Loop fired", state.trend.loopFirings],
                ["Repo-wide, excluded", state.trend.unattributed],
              ].map(([label, value]) => (
                <div key={String(label)} className="border-border bg-card/60 rounded-xl border p-3">
                  <p className="font-mono text-xl font-semibold">{String(value)}</p>
                  <p className="text-muted-foreground mt-0.5 text-[10px] tracking-wide uppercase">
                    {label}
                  </p>
                </div>
              ))}
            </section>

            <section className="border-border bg-card/60 rounded-2xl border p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="text-primary size-4" />
                <h2 className="text-sm font-semibold">Failures this company can no longer repeat silently</h2>
              </div>
              {state.trend.impossibleToRepeat.length === 0 ? (
                <p className="text-muted-foreground mt-3 text-[12px] leading-relaxed">
                  No outcome-backed lesson yet. Each one that arrives makes its failure permanently
                  visible to every human and agent — that is the list this becomes.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {state.trend.impossibleToRepeat.map((lesson, index) => (
                    <div key={`${lesson.path ?? "lesson"}-${index}`} className="border-l pl-3">
                      <p className="text-[12px] leading-relaxed">{lesson.lesson}</p>
                      <p className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                        {lesson.breaks} of {lesson.resolved} changes here broke something
                        {lesson.path ? ` · ${lesson.path}` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <p className="text-muted-foreground text-[11px] leading-relaxed">
              Nykst does not run tests or deploy. It reads what CI reported and says only what the
              stored events support.
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function TrendChart({ trend }: { trend: SafetyTrend }) {
  const width = 620;
  const height = 140;
  const padding = { top: 12, right: 8, bottom: 22, left: 30 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const step = trend.weeks.length > 1 ? plotWidth / (trend.weeks.length - 1) : plotWidth;
  const measured = trend.weeks.filter((week) => week.breakRate !== null);

  return (
    <div className="mt-6">
      <div className="text-muted-foreground mb-2 flex items-center gap-4 text-[10px]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-primary" /> measured week
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-muted-foreground/40" /> too few outcomes
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Break rate by week">
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={padding.top + rateY(tick, plotHeight)}
              y2={padding.top + rateY(tick, plotHeight)}
              stroke="currentColor"
              className="text-border"
              strokeWidth={1}
            />
            <text
              x={padding.left - 6}
              y={padding.top + rateY(tick, plotHeight) + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[8px]"
            >
              {tick}%
            </text>
          </g>
        ))}
        {measured.length > 1 && (
          <polyline
            points={measured
              .map((week) => {
                const index = trend.weeks.indexOf(week);
                return `${padding.left + index * step},${padding.top + rateY(week.breakRate!, plotHeight)}`;
              })
              .join(" ")}
            fill="none"
            stroke="currentColor"
            className="text-primary"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        )}
        {trend.weeks.map((week, index) => {
          const x = padding.left + index * step;
          const y = padding.top + rateY(week.breakRate ?? 0, plotHeight);
          return (
            <g key={week.weekStart}>
              {week.thin ? (
                <circle cx={x} cy={y} r={3} className="fill-muted-foreground/40" />
              ) : week.breakRate !== null ? (
                <circle cx={x} cy={y} r={4} className="fill-primary" />
              ) : null}
              <text
                x={x}
                y={height - 6}
                textAnchor="middle"
                className="fill-muted-foreground text-[8px]"
              >
                {new Date(week.weekStart).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="text-muted-foreground mt-1 text-[10px]">
        Weeks with fewer than three verified outcomes are shown as hollow — a flattering average
        from one week is a story, not a measurement.
      </p>
    </div>
  );
}
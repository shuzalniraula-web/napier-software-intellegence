import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Circle, LoaderCircle, Minus } from "lucide-react";
import type { LoopStatus } from "@/lib/loop-status.server";

/**
 * The nervous system, on one screen. Four stages, real counts, the chain that
 * has actually happened, and what to do next when a stage has never fired.
 * No login required — a first-time visitor sees the truth immediately.
 */
export const Route = createFileRoute("/loop")({
  head: () => ({
    meta: [
      { title: "The loop — Nykst" },
      {
        name: "description",
        content:
          "Is the consequence loop closing? Every checked change, every CI outcome, every retuned guard and every inherited lesson, from real events.",
      },
    ],
  }),
  component: LoopPage,
});

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "ready"; status: LoopStatus };

function LoopPage() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    fetch("/api/loop")
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as LoopStatus)
          : (() => {
              throw new Error(String(response.status));
            })(),
      )
      .then((status) => active && setState({ kind: "ready", status }))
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
            The nervous system
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Does Nykst learn from what really happens?
          </h1>
          <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
            Four steps make it work. Each one below is a real event, counted — not a plan.
          </p>
        </header>

        {state.kind === "loading" && (
          <p className="text-muted-foreground flex items-center gap-2 py-16 text-sm">
            <LoaderCircle className="size-4 animate-spin" /> Reading the loop…
          </p>
        )}

        {state.kind === "missing" && (
          <section className="border-border bg-card/60 rounded-2xl border p-8 text-center">
            <h2 className="text-lg font-semibold">Nothing to read yet</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm leading-relaxed">
              Connect a repository, gate one change, and let CI tell Nykst what happened. Then this
              page fills itself in — no setup.
            </p>
            <Link
              to="/"
              className="bg-primary text-primary-foreground mt-5 inline-block rounded-lg px-4 py-2.5 text-sm font-semibold"
            >
              Start with a repository →
            </Link>
          </section>
        )}

        {state.kind === "ready" && (
          <>
            <section
              className={
                state.status.closed
                  ? "rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5"
                  : "border-border bg-card/60 rounded-2xl border p-5"
              }
            >
              <p className="text-sm leading-relaxed">{state.status.verdict}</p>
              <p className="text-muted-foreground mt-1 text-[11px]">
                {state.status.repository} · last 45 days · read from stored events
              </p>
            </section>

            <section className="grid gap-3 sm:grid-cols-2">
              {state.status.stages.map((stage, index) => (
                <div
                  key={stage.id}
                  className="border-border bg-card/60 flex items-start gap-3 rounded-xl border p-4"
                >
                  <div
                    className={
                      stage.running
                        ? "text-primary mt-0.5"
                        : "text-muted-foreground/40 mt-0.5"
                    }
                  >
                    {stage.running ? (
                      <Check className="size-4" />
                    ) : index === state.status.stages.findIndex((item) => !item.running) ? (
                      <Circle className="size-4" />
                    ) : (
                      <Minus className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {index + 1}. {stage.label}
                      <span className="text-muted-foreground ml-2 font-mono text-[11px]">
                        {stage.count}
                      </span>
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-[12px] leading-relaxed">
                      {stage.running
                        ? stage.plain
                        : `${stage.plain} — has not fired yet.`}
                    </p>
                    {!stage.running && (
                      <p className="text-primary mt-1.5 text-[11px]">{stage.next}</p>
                    )}
                  </div>
                </div>
              ))}
            </section>

            <section className="border-border bg-card/60 rounded-2xl border p-5">
              <h2 className="text-sm font-semibold">The chain, as it happened</h2>
              {state.status.links.length === 0 ? (
                <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
                  No CI outcome has been joined to a checked change yet. The moment one is, the whole
                  chain appears here with its timestamps.
                </p>
              ) : (
                <ol className="mt-3 space-y-3">
                  {state.status.links.map((link) => (
                    <li key={`${link.at}-${link.ref ?? link.path ?? ""}`} className="flex gap-3">
                      <span className="border-border mt-1 h-1.5 w-1.5 shrink-0 rounded-full border bg-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-[12px] leading-relaxed">{link.detail}</p>
                        <p className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                          {new Date(link.at).toLocaleString()}
                          {link.path ? ` · ${link.path}` : ""}
                          {link.ref ? ` · ${link.ref.slice(0, 8)}` : ""}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {state.status.lessons.length > 0 && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <h2 className="text-sm font-semibold">What the company learned</h2>
                <div className="mt-3 space-y-3">
                  {state.status.lessons.map((lesson, index) => (
                    <div key={`${lesson.path ?? "lesson"}-${index}`} className="border-l pl-3">
                      <p className="text-[12px] font-medium">{lesson.title}</p>
                      <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                        {lesson.breaks} of {lesson.resolved} changes here broke something ·
                        confidence {Math.round(lesson.confidence * 100)}%
                      </p>
                      <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                        {lesson.lesson}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <p className="text-muted-foreground text-[11px] leading-relaxed">
              Every number on this page comes from a stored event. A stage showing zero means it has
              not happened — that is the number worth watching, not hiding.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
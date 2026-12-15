import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

/**
 * The old way vs the Napier way — the same pull request, played twice.
 *
 * The old way is *paced* slowly on purpose: hours of latency, approvals
 * without evidence, discovery by users at 2am. The Napier way snaps:
 * deterministic Rust pre-flight flags the cross-repo consumer in seconds,
 * before review even starts. Timelines are illustrative (labelled as such)
 * — the feelings are the argument, the numbers are narrative, never
 * presented as measured data. Real measured numbers live in the Scorecard.
 */

type Tone = "muted" | "rose" | "cyan" | "green";
type DemoStep = { time: string; title: string; detail: string; tone: Tone };
type DemoMode = {
  id: "old" | "napier";
  label: string;
  stepMs: number;
  caption: string;
  steps: DemoStep[];
};

const MODES: DemoMode[] = [
  {
    id: "old",
    label: "The old way",
    stepMs: 1050,
    caption: "Four humans, thirty hours, one incident — discovered by your users.",
    steps: [
      {
        time: "T+0m",
        title: "PR opened: chargeCard signature change",
        detail:
          "pod:payments changes a billing contract. Nobody sees the consumer in pod:checkout.",
        tone: "muted",
      },
      {
        time: "T+2h",
        title: "“LGTM” from a busy reviewer",
        detail: "Approved without seeing who calls chargeCard — approval is not evidence.",
        tone: "muted",
      },
      {
        time: "T+9h",
        title: "CI green. Merged.",
        detail: "Every check that ran was inside one repository. The blast radius was in another.",
        tone: "muted",
      },
      {
        time: "T+26h",
        title: "Checkout breaks in production",
        detail: "pod:checkout deploys against the old signature. Users find it first.",
        tone: "rose",
      },
      {
        time: "T+30h",
        title: "2am rollback and hotfix",
        detail: "Two pods, one weekend, zero record of why — until it happens again.",
        tone: "rose",
      },
    ],
  },
  {
    id: "napier",
    label: "With Napier",
    stepMs: 480,
    caption: "Eight seconds to the warning. Zero pager.",
    steps: [
      {
        time: "T+0m",
        title: "PR opened: chargeCard signature change",
        detail: "The same change your team would otherwise discover in production.",
        tone: "muted",
      },
      {
        time: "T+8s",
        title: "Rust pre-flight flags the consumer",
        detail: "chargeCard is consumed by pod:checkout — one active edit in flight right now.",
        tone: "cyan",
      },
      {
        time: "T+11s",
        title: "Collision verdict on the PR",
        detail: "Computed from the graph deterministically. No model call, no queue.",
        tone: "cyan",
      },
      {
        time: "T+12m",
        title: "Both pods review together",
        detail: "The consumer updates in the same release train. Nothing merges blind.",
        tone: "green",
      },
      {
        time: "T+2h",
        title: "Merged clean — lesson recorded",
        detail: "The outcome joins this path's history, so the next reviewer inherits the warning.",
        tone: "green",
      },
    ],
  },
];

const DOT: Record<Tone, string> = {
  muted: "bg-slate-400",
  rose: "bg-rose-400",
  cyan: "bg-cyan-300",
  green: "bg-emerald-400",
};

export function OldWayDemo() {
  const [modeId, setModeId] = useState<"old" | "napier">("old");
  const [revealed, setRevealed] = useState(0);
  const mode = MODES.find((m) => m.id === modeId) ?? MODES[0]!;
  const finished = revealed >= mode.steps.length;

  useEffect(() => {
    setRevealed(0);
  }, [modeId]);

  useEffect(() => {
    if (finished) return;
    const t = setTimeout(() => setRevealed((r) => r + 1), mode.stepMs);
    return () => clearTimeout(t);
  }, [revealed, finished, mode.stepMs, mode.steps.length]);

  return (
    <section aria-label="The old way versus the Napier way, illustrated">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Same change. Two mornings.</h2>
        <p className="text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
          Illustrative — timelines compressed
        </p>
      </div>

      <div className="mt-4 flex items-center gap-1" role="tablist" aria-label="Choose workflow">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={modeId === m.id}
            onClick={() => setModeId(m.id)}
            className={`rounded-full px-3.5 py-1.5 text-[12px] transition-colors ${
              modeId === m.id
                ? m.id === "napier"
                  ? "bg-primary/15 text-primary font-medium"
                  : "bg-rose-400/10 font-medium text-rose-300"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {m.label}
          </button>
        ))}
        {finished && (
          <button
            type="button"
            onClick={() => setRevealed(0)}
            className="text-muted-foreground hover:text-foreground ml-auto text-[11px] transition-colors"
          >
            Replay
          </button>
        )}
      </div>

      <AnimatePresence mode="wait">
        <motion.ol
          key={mode.id}
          aria-live="polite"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, y: -6, transition: { duration: 0.22 } }}
          className="mt-6"
        >
          {mode.steps.slice(0, revealed).map((step, i) => (
            <motion.li
              key={step.title}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex gap-3.5 pb-5 last:pb-0"
            >
              <div className="relative flex w-4 shrink-0 justify-center">
                {i < mode.steps.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="bg-border/70 absolute top-3 bottom-0 left-1/2 w-px -translate-x-1/2"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`relative mt-1.5 size-2 shrink-0 rounded-full ${DOT[step.tone]}`}
                />
              </div>
              <div className="min-w-0">
                <p>
                  <span className="text-muted-foreground mr-2.5 font-mono text-[10px]">
                    {step.time}
                  </span>
                  <span className="text-[13px] font-medium">{step.title}</span>
                </p>
                <p className="text-muted-foreground mt-0.5 max-w-md text-[11px] leading-relaxed">
                  {step.detail}
                </p>
              </div>
            </motion.li>
          ))}
        </motion.ol>
      </AnimatePresence>

      <AnimatePresence>
        {finished && (
          <motion.p
            key={mode.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className={`mt-5 max-w-md text-[13px] leading-relaxed ${
              mode.id === "napier" ? "text-cyan-200" : "text-rose-200"
            }`}
          >
            {mode.caption}
          </motion.p>
        )}
      </AnimatePresence>
    </section>
  );
}

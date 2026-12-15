import { useEffect, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";

/**
 * Pre-connection preview of consequence memory: the learn loop, animated.
 *
 * Shown only while a workspace has no lesson with a checked outcome — the
 * moment real lessons exist it disappears. Every scenario is labelled
 * sample data; nothing here is presented as the team's evidence. When
 * GitHub is connected/installed, this same surface fills with the team's
 * real reviewed changes and CI outcomes.
 */

type Tone = "cyan" | "green" | "rose" | "muted";
type Step = { kicker: string; title: string; detail: string; tone: Tone };
type Scenario = { id: string; label: string; steps: Step[] };

const SCENARIOS: Scenario[] = [
  {
    id: "broke",
    label: "A change breaks checkout",
    steps: [
      {
        kicker: "Reviewed",
        title: "PR #88 changes the chargeCard signature",
        detail: "pod:payments · acme/billing — Napier scores the blast radius before merge.",
        tone: "cyan",
      },
      {
        kicker: "Impact found",
        title: "Consumed by pod:checkout",
        detail: "Contract acme/billing:export:chargeCard — one downstream pod, one active edit.",
        tone: "cyan",
      },
      {
        kicker: "CI outcome",
        title: "Checkout broke two hours later",
        detail:
          "The real CI result joins to the review — the outcome the verdict is scored against.",
        tone: "rose",
      },
      {
        kicker: "Lesson recorded",
        title: "chargeCard is now a protected path",
        detail: "The next change here gets stronger review — and cites this breakage as evidence.",
        tone: "cyan",
      },
    ],
  },
  {
    id: "held",
    label: "A change holds",
    steps: [
      {
        kicker: "Reviewed",
        title: "PR #91 refactors money rounding",
        detail: "pod:payments · acme/billing — internal path, no exported surface touched.",
        tone: "cyan",
      },
      {
        kicker: "Impact found",
        title: "Nothing downstream depends on it",
        detail: "No contract, no external consumer — the change stays inside its own pod.",
        tone: "muted",
      },
      {
        kicker: "CI outcome",
        title: "CI green, deploy clean",
        detail: "The outcome confirms the review: this path has never broken a build.",
        tone: "green",
      },
      {
        kicker: "Lesson recorded",
        title: "src/lib/money is a stable path",
        detail: "Changed often, never broke — move fast here and spend review elsewhere.",
        tone: "cyan",
      },
    ],
  },
  {
    id: "learns",
    label: "The guard learns",
    steps: [
      {
        kicker: "Reviewed",
        title: "PR #93 touches the retry helper",
        detail: "pod:platform · history on this path is thin, so scrutiny starts high.",
        tone: "cyan",
      },
      {
        kicker: "Flagged",
        title: "Guard says: risky",
        detail: "A cautious verdict — recorded as a prediction, not yet a fact.",
        tone: "muted",
      },
      {
        kicker: "CI outcome",
        title: "Nothing broke",
        detail: "The flag was wrong this time — a false alarm, counted as such.",
        tone: "green",
      },
      {
        kicker: "Lesson recorded",
        title: "Scrutiny loosened on this path",
        detail: "Over-guarded paths relax automatically, so real risks stay visible.",
        tone: "cyan",
      },
    ],
  },
  {
    id: "collision",
    label: "Collision caught across repos",
    steps: [
      {
        kicker: "Reviewed",
        title: "Two PRs open within the hour",
        detail:
          "acme/billing changes chargeCard; acme/store changes checkout.ts — different repos.",
        tone: "cyan",
      },
      {
        kicker: "Impact found",
        title: "Same contract, both sides moving",
        detail:
          "Rust pre-flight links them through acme/billing:export:chargeCard — no model call, pure graph.",
        tone: "cyan",
      },
      {
        kicker: "Verdict",
        title: "Both PRs flagged before merge",
        detail: "Shared-contract collision: each pod sees the other's change before either ships.",
        tone: "rose",
      },
      {
        kicker: "Lesson recorded",
        title: "Contract changes ship with their consumers",
        detail: "The living invariant: cross-repo contract changes get joint review, or they wait.",
        tone: "cyan",
      },
    ],
  },
];

const DOT: Record<Tone, string> = {
  cyan: "bg-cyan-300",
  green: "bg-emerald-400",
  rose: "bg-rose-400",
  muted: "bg-slate-400",
};

const KICKER: Record<Tone, string> = {
  cyan: "text-cyan-300",
  green: "text-emerald-400",
  rose: "text-rose-400",
  muted: "text-muted-foreground",
};

const listVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.55, delayChildren: 0.15 } },
};

const stepVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: SPRING_TACTILE },
};

export function ConsequencePreview() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setIndex((i) => (i + 1) % SCENARIOS.length), 5600);
    return () => clearInterval(t);
  }, [index]);

  const scenario = SCENARIOS[index]!;

  return (
    <section
      aria-label="Preview of how consequence memory learns from real changes"
      className="border-border/60 border-t pt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
          How memory learns
        </p>
        <p className="font-mono text-[10px] tracking-[0.14em] text-amber-300/80 uppercase">
          Preview — sample data
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1">
        {SCENARIOS.map((s, i) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setIndex(i)}
            aria-pressed={i === index}
            className={`text-[11px] transition-colors ${
              i === index
                ? "text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span className="mr-1.5 font-mono text-[9px]">0{i + 1}</span>
            {s.label}
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.ol
          key={scenario.id}
          variants={listVariants}
          initial="hidden"
          animate="show"
          exit={{ opacity: 0, y: -8, transition: { duration: 0.25 } }}
          className="mt-6"
        >
          {scenario.steps.map((step, i) => (
            <motion.li
              key={step.title}
              variants={stepVariants}
              className="relative flex gap-4 pb-5 last:pb-0"
            >
              <div className="relative flex w-4 shrink-0 justify-center">
                {i < scenario.steps.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="bg-border/70 absolute top-3 bottom-0 left-1/2 w-px -translate-x-1/2"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`relative mt-1 size-2 shrink-0 rounded-full ${DOT[step.tone]}`}
                />
              </div>
              <div className="min-w-0">
                <p
                  className={`font-mono text-[9px] font-medium tracking-[0.18em] uppercase ${KICKER[step.tone]}`}
                >
                  {step.kicker}
                </p>
                <p className="mt-0.5 text-[13px] font-medium">{step.title}</p>
                <p className="text-muted-foreground mt-0.5 max-w-md text-[11px] leading-relaxed">
                  {step.detail}
                </p>
              </div>
            </motion.li>
          ))}
        </motion.ol>
      </AnimatePresence>

      <p className="text-muted-foreground mt-5 max-w-md text-[11px] leading-relaxed">
        Your real lessons replace this preview after your first reviewed change meets its CI outcome
        — connect GitHub and Napier starts learning from that moment, live.
      </p>
    </section>
  );
}

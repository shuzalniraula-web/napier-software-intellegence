import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BrandMark } from "@/components/BrandMark";

const STAGES = [
  { label: "Reading repository metadata", detail: "Identity, visibility, default branch" },
  { label: "Reading files & source", detail: "Understanding structure and code" },
  { label: "Identifying modules & languages", detail: "Directories and technology" },
  { label: "Mapping imports & dependencies", detail: "Relationships between components" },
  { label: "Reading change history", detail: "Commits and changed files" },
  { label: "Recovering collaboration context", detail: "Branches, pull requests & issues" },
];

/**
 * Post-connect mapping progress — calm by design.
 *
 * No percentages jumping in steps, no checklist ticking away: just the
 * Napier mark breathing, the current step fading in place, and one thin
 * line easing forward. The stage text still tracks the real sequence
 * (metadata → files → imports → history); the timer only paces the
 * presentation, and completion is driven by the parent's `complete`.
 */
export function ConnectionProgress({
  provider,
  org,
  complete = false,
  onDone,
}: {
  provider: string;
  org: string;
  complete?: boolean;
  onDone: () => void;
}) {
  const [stage, setStage] = useState(0);

  useEffect(() => {
    if (complete) {
      setStage(STAGES.length);
      const timer = window.setTimeout(onDone, 700);
      return () => window.clearTimeout(timer);
    }
    if (stage >= STAGES.length) return;
    const timer = window.setTimeout(() => setStage((current) => current + 1), 600);
    return () => window.clearTimeout(timer);
  }, [complete, onDone, stage]);

  const visibleStage = Math.min(stage, STAGES.length);
  const pct = Math.round((visibleStage / STAGES.length) * 100);
  const current = STAGES[Math.min(stage, STAGES.length - 1)] ?? { label: "", detail: "" };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-md">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <BrandMark variant={complete ? "none" : "loop"} size={72} className="text-white" />

        <h2 className="mt-5 text-lg font-semibold tracking-tight">
          {complete ? "Your system map is ready" : `Mapping ${org}`}
        </h2>
        <p className="text-muted-foreground mt-1.5 h-4 text-[12px] leading-relaxed">
          {complete
            ? "The evidence is indexed — explore your map."
            : `Reading through a read-only ${provider} connection.`}
        </p>

        <div className="mt-6 flex h-5 items-center">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={complete ? "done" : current.label}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
              className="text-muted-foreground text-[12px]"
            >
              {complete ? "All evidence indexed" : current.label}
              {!complete && <span className="text-muted-foreground/70"> · {current.detail}</span>}
            </motion.p>
          </AnimatePresence>
        </div>

        <div
          className="bg-surface-2 mt-3 h-[3px] w-56 overflow-hidden rounded-full"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={complete ? "Mapping complete" : current.label}
        >
          <div
            className="bg-primary h-full rounded-full transition-[width] duration-700 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

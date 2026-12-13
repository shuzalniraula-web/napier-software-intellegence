import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Napier brand mark motion — recreated from the reference logo animation:
 * one circle stroke draws itself, a second overlapping circle intertwines
 * into the monogram, then the wordmark slices in letter by letter.
 *
 * Variants:
 *  - "once"  — the full draw-in sequence, then still (landing entrance).
 *  - "loop"  — a calm, continuous partial-draw breathing (loading states).
 *  - "none"  — static mark (connected/complete states).
 *
 * Colors inherit via currentColor (white on black in the reference;
 * Napier cyan works too). Total "once" run is ~1.6s — satisfying, not slow.
 */
const SILK = [0.16, 1, 0.3, 1] as const;

export function BrandMark({
  variant = "once",
  wordmark = false,
  size = 88,
  className,
}: {
  variant?: "once" | "loop" | "none";
  wordmark?: boolean;
  size?: number;
  className?: string;
}) {
  const circleProps = (delay: number) => {
    if (variant === "loop") {
      return {
        initial: { pathLength: 0.72, opacity: 0.85 },
        animate: { pathLength: [0.72, 1, 0.72], opacity: [0.85, 1, 0.85] },
        transition: {
          duration: 2.6,
          repeat: Infinity,
          ease: "easeInOut" as const,
          delay,
        },
      };
    }
    if (variant === "once") {
      return {
        initial: { pathLength: 0, opacity: 1 },
        animate: { pathLength: 1 },
        transition: { duration: 0.55, delay, ease: SILK },
      };
    }
    return {
      initial: { pathLength: 1, opacity: 1 },
      animate: { pathLength: 1 },
      transition: { duration: 0 },
    };
  };

  return (
    <span className={cn("inline-flex items-center gap-4", className)}>
      <svg
        width={size}
        height={(size * 2) / 3}
        viewBox="0 0 96 64"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <motion.circle
          cx="38"
          cy="32"
          r="19"
          stroke="currentColor"
          strokeWidth="6.5"
          strokeLinecap="round"
          {...circleProps(0)}
        />
        <motion.circle
          cx="56"
          cy="32"
          r="19"
          stroke="currentColor"
          strokeWidth="6.5"
          strokeLinecap="round"
          {...circleProps(0.32)}
        />
      </svg>
      {wordmark && (
        <span
          className="flex overflow-hidden text-[28px] leading-none font-bold tracking-[0.14em]"
          aria-label="Napier"
        >
          {"NAPIER".split("").map((letter, i) => (
            <span key={i} className="inline-block overflow-hidden" aria-hidden="true">
              <motion.span
                className="inline-block"
                initial={{ x: "115%" }}
                animate={{ x: 0 }}
                transition={{
                  duration: variant === "once" ? 0.5 : 0,
                  delay: variant === "once" ? 0.82 + i * 0.05 : 0,
                  ease: SILK,
                }}
              >
                {letter}
              </motion.span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

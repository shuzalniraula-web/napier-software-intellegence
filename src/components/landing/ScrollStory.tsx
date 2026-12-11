import { useState } from "react";
import {
  AnimatePresence,
  motion,
  useScroll,
  useSpring,
  useTransform,
  type Variants,
} from "motion/react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { GUIDES, PRODUCTION_ORIGIN, TOKEN_PLACEHOLDER } from "@/lib/mcp-guides";
import { bouncyOverlay, tactile } from "@/lib/motion";
import { CodeBlock } from "@/components/mcp/CodeBlock";
import { OneClickConnect } from "@/components/landing/OneClickConnect";

/**
 * The landing page's two scrolls. Nothing here is a feature list: each scroll
 * makes one claim, proves it in one breath, and gets out of the way. The copy
 * is written for engineers who distrust marketing — precision over adjectives.
 */

/** A long, even glide — no spring bounce on scroll. A spring here reads as
 *  the page turning; this reads as the content arriving as you arrive. */
const reveal: Variants = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1] } },
};

const viewport = { once: true, amount: 0.25 } as const;

const TENETS = [
  {
    number: "01",
    title: "Nothing is buried.",
    body: "Every connection is visible before you reach for it. No digging through a system that has outlived the people who wrote it.",
  },
  {
    number: "02",
    title: "Nothing is lost.",
    body: "What broke, what held, and why — still there when the next person arrives. Understanding compounds instead of evaporating.",
  },
  {
    number: "03",
    title: "Nothing is guessed.",
    body: "Engineers and agents read the same evidence. The map is not a picture of the system. It is the system, made legible.",
  },
];

export function ScrollStory() {
  const [activeAgent, setActiveAgent] = useState<string | null>(null);
  // Scroll position is smoothed by a soft spring and drives a slow parallax
  // wash behind the story. The page itself never springs or snaps.
  const { scrollYProgress } = useScroll();
  const glide = useSpring(scrollYProgress, {
    stiffness: 90,
    damping: 26,
    restDelta: 0.0005,
  });
  const washY = useTransform(glide, [0, 1], [40, -60]);
  const guide = GUIDES.find((item) => item.id === activeAgent);
  const snippet = guide?.snippets[0];
  const context = { url: `${PRODUCTION_ORIGIN}/api/mcp`, token: TOKEN_PLACEHOLDER };

  return (
    <>
      {/* Scroll one: what the system gives a team. */}
      <section className="scroll-story-section relative w-full px-5 pt-14 pb-24 sm:px-6 sm:pt-20 sm:pb-32 lg:px-10">
        <motion.div
          aria-hidden="true"
          style={{ y: washY }}
          className="pointer-events-none absolute inset-x-0 top-0 h-full"
        >
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_55%_45%_at_50%_45%,rgb(139_92_246/0.07),transparent_70%)]" />
        </motion.div>
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <motion.div
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="mx-auto max-w-3xl"
        >
          <p className="font-mono text-[10px] font-semibold tracking-[0.24em] text-cyan-300/80 uppercase">
            One system
          </p>
          <h2 className="font-display mt-5 text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.04em] text-foreground sm:text-[3.4rem]">
            What you build should never
            <br />
            become a mystery to you.
          </h2>
          <p className="text-muted-foreground mt-6 max-w-2xl text-[15px] leading-[1.75]">
            Nykst keeps one living record of your company&apos;s software — what connects, what
            changed, what it cost. Not another dashboard. A memory the whole company can read.
          </p>
        </motion.div>

        <div className="mt-14 grid gap-8 sm:grid-cols-3 sm:gap-10">
          {TENETS.map((tenet, index) => (
            <motion.div
              key={tenet.number}
              variants={reveal}
              initial="hidden"
              whileInView="visible"
              viewport={viewport}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] as const, delay: index * 0.09 }}
              className="border-t border-white/10 pt-5"
            >
              <p className="font-mono text-[10px] text-cyan-300/70">{tenet.number}</p>
              <h3 className="font-display mt-3 text-lg font-semibold tracking-tight text-foreground">
                {tenet.title}
              </h3>
              <p className="text-muted-foreground mt-2 text-[13px] leading-relaxed">{tenet.body}</p>
            </motion.div>
          ))}
        </div>

        <motion.p
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="font-display mt-16 text-2xl font-semibold tracking-[-0.02em] text-foreground/90 sm:text-3xl"
        >
          True clarity begins where imitation ends.
        </motion.p>
      </section>

      {/* Scroll two: Nykst inside the tools people already use. */}
      <section className="scroll-story-section relative w-full px-5 pt-14 pb-24 sm:px-6 sm:pt-20 sm:pb-32 lg:px-10">
        <motion.div
          aria-hidden="true"
          style={{ y: washY }}
          className="pointer-events-none absolute inset-x-0 top-0 h-full"
        >
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_55%_45%_at_50%_45%,rgb(139_92_246/0.07),transparent_70%)]" />
        </motion.div>
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <motion.div
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="mx-auto max-w-3xl"
        >
          <p className="font-mono text-[10px] font-semibold tracking-[0.24em] text-cyan-300/80 uppercase">
            In your tools
          </p>
          <h2 className="font-display mt-5 text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.04em] text-foreground sm:text-[3.4rem]">
            Every great agent wants
            <br />
            the same thing you do.
          </h2>
          <p className="text-muted-foreground mt-6 max-w-2xl text-[15px] leading-[1.75]">
            To know what the code actually does. Not guess. Not hope. Know. Nykst is that knowing —
            beside the agent you already use, inside the work you already do.
          </p>
        </motion.div>

        <motion.div
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="mt-12 flex flex-wrap gap-2"
        >
          {GUIDES.map((item) => (
            <motion.button
              key={item.id}
              type="button"
              onClick={() => setActiveAgent(activeAgent === item.id ? null : item.id)}
              {...tactile}
              className={`rounded-full border px-3.5 py-2 text-xs font-medium ${
                activeAgent === item.id
                  ? "border-cyan-300/50 bg-cyan-300/10 text-cyan-200"
                  : "border-white/10 bg-white/[0.03] text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.name}
            </motion.button>
          ))}
        </motion.div>

        <AnimatePresence mode="wait">
          {guide && snippet && (
            <motion.div
              key={guide.id}
              variants={bouncyOverlay}
              initial="hidden"
              animate="visible"
              exit="exit"
              style={{ originY: 0 }}
              className="mx-auto mt-6 max-w-2xl"
            >
              <p className="text-muted-foreground mb-3 text-[13px] leading-relaxed">
                {guide.summary}
              </p>
              <CodeBlock
                key={`${guide.id}-${snippet.title}`}
                title={snippet.title}
                code={snippet.code(context)}
                language={snippet.language}
                reveal
              />
              <OneClickConnect guide={guide} context={context} />
              <div className="mt-3 flex items-center gap-4 text-[11px]">
                <Link
                  to="/mcp"
                  className="text-primary inline-flex items-center gap-1.5 hover:underline"
                >
                  Create a token + full guide <ArrowRight className="size-3" />
                </Link>
                <Link
                  to="/mcp"
                  hash="floating-nykst"
                  className="text-muted-foreground hover:text-foreground"
                >
                  Get the floating Nykst
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.p
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="font-display relative mt-20 border-t border-white/10 pt-10 text-center text-[1.9rem] leading-[1.2] font-semibold tracking-[-0.03em] text-foreground sm:text-[3rem]"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 -top-10 h-40 bg-[radial-gradient(ellipse_50%_60%_at_50%_50%,rgb(34_211_238/0.1),transparent_70%)]"
          />
          <span className="relative">Before Nykst, you hoped.</span>
          <br />
          <span className="relative">
            After Nykst, <span className="text-cyan-300">you know.</span>
          </span>
        </motion.p>
      </section>
    </>
  );
}

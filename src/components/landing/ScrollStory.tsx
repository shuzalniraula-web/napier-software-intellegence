import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { GUIDES, PRODUCTION_ORIGIN, TOKEN_PLACEHOLDER } from "@/lib/mcp-guides";
import { bouncyOverlay, SPRING_SHEET, tactile } from "@/lib/motion";
import { CodeBlock } from "@/components/mcp/CodeBlock";

/**
 * The landing page's two scrolls. Nothing here is a feature list: each scroll
 * makes one claim, proves it in one breath, and gets out of the way. The copy
 * is written for engineers who distrust marketing — precision over adjectives.
 */

const reveal = {
  hidden: { opacity: 0, y: 24 },
  visible: { opacity: 1, y: 0, transition: SPRING_SHEET },
};

const viewport = { once: true, amount: 0.25 } as const;

const TENETS = [
  {
    number: "01",
    title: "See the whole",
    body: "What connects to what. What sits behind every change — before it ships, not after.",
  },
  {
    number: "02",
    title: "Keep what was learned",
    body: "Real outcomes, not guesses. What broke, where, and what held — remembered for the next person.",
  },
  {
    number: "03",
    title: "Move as one",
    body: "One living source of truth for engineers, leads and agents. No archaeology, no tribal memory.",
  },
];

export function ScrollStory() {
  const [activeAgent, setActiveAgent] = useState<string | null>(null);
  const guide = GUIDES.find((item) => item.id === activeAgent);
  const snippet = guide?.snippets[0];
  const context = { url: `${PRODUCTION_ORIGIN}/api/mcp`, token: TOKEN_PLACEHOLDER };

  return (
    <>
      {/* Scroll one: what the system gives a team. */}
      <section className="relative mx-auto max-w-6xl px-5 py-24 sm:px-6 sm:py-32">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <motion.div
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="max-w-3xl"
        >
          <p className="font-mono text-[10px] font-semibold tracking-[0.24em] text-cyan-300/80 uppercase">
            One system
          </p>
          <h2 className="font-display mt-5 text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.04em] text-foreground sm:text-[3.4rem]">
            Before you change a line,
            <br />
            you already know what it touches.
          </h2>
          <p className="text-muted-foreground mt-6 max-w-2xl text-[15px] leading-[1.75]">
            Nykst holds one living model of your company&apos;s software — the code, the
            connections, the decisions, the outcomes. Every change is read against the whole. Every
            lesson stays for the next person who touches it.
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
              transition={{ ...SPRING_SHEET, delay: index * 0.09 }}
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
          Less archaeology. More building.
        </motion.p>
      </section>

      {/* Scroll two: Nykst inside the tools people already use. */}
      <section className="relative mx-auto max-w-6xl px-5 py-24 sm:px-6 sm:py-32">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <motion.div
          variants={reveal}
          initial="hidden"
          whileInView="visible"
          viewport={viewport}
          className="max-w-3xl"
        >
          <p className="font-mono text-[10px] font-semibold tracking-[0.24em] text-cyan-300/80 uppercase">
            In your tools
          </p>
          <h2 className="font-display mt-5 text-[2.25rem] leading-[1.08] font-semibold tracking-[-0.04em] text-foreground sm:text-[3.4rem]">
            Nykst works where you work.
          </h2>
          <p className="text-muted-foreground mt-6 max-w-2xl text-[15px] leading-[1.75]">
            One connection. Every agent reads the same living system. Nykst opens as a board beside
            your work — answering from evidence instead of memory, never replacing the agent you
            chose.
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
              className="mt-6 max-w-2xl"
            >
              <p className="text-muted-foreground mb-3 text-[13px] leading-relaxed">
                {guide.summary}
              </p>
              <CodeBlock
                title={snippet.title}
                code={snippet.code(context)}
                language={snippet.language}
              />
              <div className="mt-3 flex items-center gap-4 text-[11px]">
                <Link
                  to="/mcp"
                  className="text-primary inline-flex items-center gap-1.5 hover:underline"
                >
                  Create a token + full guide <ArrowRight className="size-3" />
                </Link>
                <Link to="/companion" className="text-muted-foreground hover:text-foreground">
                  See the floating board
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
          className="font-display mt-20 border-t border-white/10 pt-10 text-[1.8rem] leading-[1.2] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.8rem]"
        >
          Before Nykst, you helped.
          <br />
          <span className="text-muted-foreground/70">After Nykst, you know.</span>
        </motion.p>
      </section>
    </>
  );
}

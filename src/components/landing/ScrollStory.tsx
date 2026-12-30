import { useState } from "react";
import {
  AnimatePresence,
  motion,
  type Variants,
} from "motion/react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { GUIDES, PRODUCTION_ORIGIN, TOKEN_PLACEHOLDER } from "@/lib/mcp-guides";
import { bouncyOverlay, tactile } from "@/lib/motion";
import { CodeBlock } from "@/components/mcp/CodeBlock";
import { OneClickConnect } from "@/components/landing/OneClickConnect";

const reveal: Variants = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1] } },
};

const viewport = { once: true, amount: 0.25 } as const;

export function ScrollStory() {
  const [activeAgent, setActiveAgent] = useState<string | null>(null);
  const guide = GUIDES.find((item) => item.id === activeAgent);
  const snippet = guide?.snippets[0];
  const context = { url: `${PRODUCTION_ORIGIN}/api/mcp`, token: TOKEN_PLACEHOLDER };

  return (
    <section className="scroll-story-section relative w-full px-5 pt-14 pb-24 sm:px-6 sm:pt-20 sm:pb-32 lg:px-10">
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
          Every great agent wants
          <br />
          the same thing you do.
        </h2>
        <p className="text-muted-foreground mt-6 max-w-2xl text-[15px] leading-[1.75]">
          To know what the code actually does. Not guess. Not hope. Know. Napier is that knowing —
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
            className="mt-6 max-w-2xl"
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
                hash="floating-napier"
                className="text-muted-foreground hover:text-foreground"
              >
                Get the floating Napier
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

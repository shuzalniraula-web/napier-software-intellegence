import { createFileRoute, Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { PaymentReceipt } from "@/components/graph/PaymentReceipt";
import { SPRING_BOUNCY, SPRING_TACTILE } from "@/lib/motion";

/**
 * Membership — "pay for outcome", made to be felt.
 *
 * Layout rule (unchanged): price on the left, value on the right. What
 * changes is the experience around it:
 *   - Every tier shows its top highlights first. One quiet button —
 *     "See everything you get" — expands the full value list with a
 *     spring, BEFORE anyone reaches the pay button. No surprises.
 *   - Hover lifts with a spring tap; lists stagger in; the Pro tier
 *     glows. Cloudflare/Datadog clarity, Napier calm.
 *
 * Prices: Free $0 · Pro $8.80–$19.99 (never above $20 — in writing) ·
 * Team $250/flat for the WHOLE company, never per person.
 * Checkout here is simulated (preview build); terms live in /terms.
 */

type PaidTier = "outcome" | "ultra";

type ValueItem = { lead: string; text: string };

const PRO_VALUE: ValueItem[] = [
  {
    lead: "Up to 10 repositories, one system",
    text: "Every repo your team connects folds into a single graph — shared contracts, cross-repo dependencies, one shared memory.",
  },
  {
    lead: "Six months of legacy history",
    text: "Why the code exists, what broke in it, and which issues keep coming back — Napier remembers per path, so nobody re-learns the hard way.",
  },
  {
    lead: "Know before you write a line",
    text: "Blast radius and dependencies on every change, before merge: what breaks, who consumes it, which pods are downstream.",
  },
  {
    lead: "The Napier window, always with you",
    text: "Ask, check impact, and hand work to coding agents without leaving your flow — natively inside Napier, on your own keys or subscription.",
  },
  {
    lead: "Proof it works, in numbers",
    text: "Caught breaks, blind spots, and calibration measured against your own CI — an outcome scorecard you can show your team.",
  },
  {
    lead: "Our promise, in writing",
    text: "Your price never exceeds $20 a month — worst case, guaranteed. And every verdict carries its evidence, or it is not presented as a verdict.",
  },
];

const TEAM_VALUE: ValueItem[] = [
  {
    lead: "Everything in Pro, for the whole organization",
    text: "Pods, domains, and the full company roll-up — each level sees only what crossed its boundary, with one-click drill-down to the exact commit.",
  },
  {
    lead: "Unlimited members — one flat price",
    text: "Every engineer, lead, and director in one workspace for $250 total. Not per person, not per seat, ever.",
  },
  {
    lead: "A full year of legacy understanding",
    text: "Twelve months of history and consequence memory: what broke, what held, and what your guard has learned — compounding every week.",
  },
  {
    lead: "Every Napier feature, unlocked",
    text: "Merge bundles, root-cause threads, native Claude and Cursor workspaces, agent routing with checkpoints and rollback, free-model runs in Buildspace.",
  },
  {
    lead: "Value that compounds quietly",
    text: "The longer your teams work in Napier, the sharper its per-path lessons and predictions get — value your successor tools start from zero to match.",
  },
  {
    lead: "Priority support, real humans",
    text: "Same-business-day response, and a price that stays exactly where it is — $250 a month for everyone, no surprises at renewal.",
  },
];

function ValueList({ items, from = 0 }: { items: ValueItem[]; from?: number }) {
  return (
    <ul className="space-y-3">
      {items.map((item, i) => (
        <motion.li
          key={item.lead}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...SPRING_TACTILE, delay: (i + from) * 0.05 }}
          className="flex items-start gap-2.5 text-sm leading-relaxed"
        >
          <motion.span
            initial={{ scale: 0.4 }}
            animate={{ scale: 1 }}
            transition={{ ...SPRING_BOUNCY, delay: (i + from) * 0.05 }}
            className="bg-primary/15 mt-0.5 grid size-4 shrink-0 place-items-center rounded-full"
          >
            <Check className="text-primary size-2.5" />
          </motion.span>
          <span>
            <span className="font-medium">{item.lead}. </span>
            <span className="text-muted-foreground">{item.text}</span>
          </span>
        </motion.li>
      ))}
    </ul>
  );
}

function TierRow({
  eyebrow,
  eyebrowClass = "text-muted-foreground",
  price,
  priceSuffix,
  perLine,
  promise,
  promiseClass = "border-border bg-background text-foreground",
  ctaLabel,
  processing,
  onPay,
  values,
  highlighted = false,
  delay = 0,
}: {
  eyebrow: string;
  eyebrowClass?: string;
  price: string;
  priceSuffix?: string;
  perLine: string;
  promise?: string;
  promiseClass?: string;
  ctaLabel: string;
  processing: boolean;
  onPay: () => void;
  values: ValueItem[];
  highlighted?: boolean;
  delay?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? values : values.slice(0, 3);
  const hiddenCount = values.length - visible.length;

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING_TACTILE, delay }}
      whileHover={{ y: -3 }}
      className={
        highlighted
          ? "border-primary/40 bg-primary/5 shadow-[0_0_60px_-18px_rgba(34,211,238,0.45)] grid gap-6 rounded-3xl border p-6 sm:p-8 md:grid-cols-[260px_1fr]"
          : "border-border bg-card/70 grid gap-6 rounded-3xl border p-6 transition-colors hover:border-primary/25 sm:p-8 md:grid-cols-[260px_1fr]"
      }
    >
      <div>
        <p className={`font-mono text-[10px] tracking-[0.22em] uppercase ${eyebrowClass}`}>
          {eyebrow}
        </p>
        <p className="mt-3 text-[42px] leading-none font-semibold tracking-tight">
          {price}
          {priceSuffix && (
            <span className="text-muted-foreground text-xl font-medium">{priceSuffix}</span>
          )}
        </p>
        <p className="text-muted-foreground mt-1.5 text-sm">{perLine}</p>
        {promise && (
          <p
            className={`mt-4 rounded-xl border px-3.5 py-2.5 text-[11px] leading-relaxed font-medium ${promiseClass}`}
          >
            {promise}
          </p>
        )}

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="text-primary mt-6 inline-flex items-center gap-1.5 text-[12px] font-semibold hover:underline"
        >
          {expanded ? "Show less" : "See everything you get"}
          <motion.span
            animate={{ rotate: expanded ? 180 : 0 }}
            transition={SPRING_TACTILE}
            className="inline-flex"
          >
            <ArrowDown className="size-3.5" />
          </motion.span>
          {!expanded && hiddenCount > 0 && (
            <span className="text-muted-foreground font-normal">+{hiddenCount} more</span>
          )}
        </button>

        <motion.button
          type="button"
          disabled={processing}
          onClick={onPay}
          whileTap={{ scale: 0.96 }}
          transition={SPRING_TACTILE}
          className="bg-primary text-primary-foreground shadow-primary/25 mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-lg transition-opacity hover:opacity-95 disabled:opacity-60 sm:w-auto"
        >
          {processing ? "Processing…" : ctaLabel}
          <ArrowRight className="size-4" />
        </motion.button>
        <p className="text-muted-foreground mt-3 text-[10px] leading-relaxed">
          Simulated checkout in this preview — no card is charged.
        </p>
      </div>

      <div>
        <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
          What you get
        </p>
        <div className="mt-3">
          <ValueList items={visible} />
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                key="rest"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={SPRING_TACTILE}
                className="overflow-hidden"
              >
                <div className="pt-3">
                  <ValueList items={values.slice(3)} from={3} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.section>
  );
}

export const Route = createFileRoute("/membership")({
  component: () => {
    const [payment, setPayment] = useState<{
      status: "idle" | "processing" | "success";
      tier: PaidTier | null;
      amount: number;
    }>({ status: "idle", tier: null, amount: 0 });

    const beginPayment = (tier: PaidTier, amount: number) => {
      setPayment({ status: "processing", tier, amount });
    };

    const resetPayment = () => setPayment({ status: "idle", tier: null, amount: 0 });

    // Simulated checkout for this preview build; the receipt flow is real
    // UI over a simulated charge. See /terms for billing terms.
    useEffect(() => {
      if (payment.status !== "processing") return;
      const t = setTimeout(() => setPayment((prev) => ({ ...prev, status: "success" })), 2_000);
      return () => clearTimeout(t);
    }, [payment.status]);

    return (
      <main className="nykst-surface relative min-h-screen overflow-hidden px-4 py-10 sm:px-8 sm:py-16">
        {/* Quiet glow field — atmosphere, not decoration. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="bg-primary/10 absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full blur-[140px]" />
          <div className="bg-primary/5 absolute right-[-10rem] bottom-[-8rem] h-80 w-80 rounded-full blur-[120px]" />
        </div>

        <div className="relative mx-auto max-w-5xl">
          <Link
            to="/"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
          >
            <ArrowLeft className="size-4" /> Back to Napier
          </Link>

          <motion.header
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_TACTILE}
            className="mt-10 mb-12 max-w-2xl"
          >
            <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">
              Membership
            </p>
            <h1 className="mt-3 bg-gradient-to-br from-foreground via-foreground to-foreground/60 bg-clip-text text-5xl font-semibold tracking-tight text-transparent sm:text-6xl">
              Pay for outcome.
            </h1>
            <p className="text-muted-foreground mt-4 text-lg leading-relaxed">
              Price on the left. Value on the right. Tap “See everything you get” before you pay a
              cent — and the price never surprises you.
            </p>
          </motion.header>

          <div className="space-y-4">
            {/* Free */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.05 }}
              whileHover={{ y: -3 }}
              className="border-border bg-card/70 grid gap-6 rounded-3xl border p-6 transition-colors hover:border-primary/25 sm:p-8 md:grid-cols-[260px_1fr]"
            >
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
                  Free
                </p>
                <p className="mt-3 text-[42px] leading-none font-semibold tracking-tight">$0</p>
                <p className="text-muted-foreground mt-1.5 text-sm">forever</p>
                <motion.span
                  whileTap={{ scale: 0.96 }}
                  transition={SPRING_TACTILE}
                  className="mt-6 block sm:inline-block"
                >
                  <Link
                    to="/graph"
                    className="border-border hover:border-primary/40 inline-flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors"
                  >
                    Start free <ArrowRight className="size-4" />
                  </Link>
                </motion.span>
              </div>
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  What you get
                </p>
                <div className="mt-3">
                  <ValueList
                    items={[
                      {
                        lead: "One connected repository",
                        text: "with the full deterministic engine — system graph, dependencies, and blast radius on every change.",
                      },
                      {
                        lead: "Outcome basics",
                        text: "caught breaks and blind spots, measured against your own CI.",
                      },
                    ]}
                  />
                </div>
              </div>
            </motion.section>

            <TierRow
              eyebrow="Pro · Pay for outcome"
              eyebrowClass="text-primary"
              price="$8.80"
              priceSuffix=" – $19.99"
              perLine="per month, scales with outcomes"
              promise="Our promise: your price will never exceed $20 a month. Worst case, you pay $20 — that is the ceiling, in writing."
              promiseClass="border-primary/30 bg-primary/10 text-foreground"
              ctaLabel="Start at $8.80"
              processing={payment.status === "processing" && payment.tier === "outcome"}
              onPay={() => beginPayment("outcome", 8.8)}
              values={PRO_VALUE}
              highlighted
              delay={0.12}
            />

            <TierRow
              eyebrow="Team · whole company"
              price="$250"
              priceSuffix=" /month"
              perLine="flat — every member, every pod, one price"
              promise="Not per person, not per seat. $250 covers your entire organization, however many people join."
              ctaLabel="Go Team — $250 for everyone"
              processing={payment.status === "processing" && payment.tier === "ultra"}
              onPay={() => beginPayment("ultra", 250)}
              values={TEAM_VALUE}
              delay={0.19}
            />
          </div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.35 }}
            className="text-muted-foreground mt-10 max-w-2xl text-sm leading-relaxed"
          >
            Napier membership is separate from your Claude or Cursor subscription — those stay
            yours, billed by their makers. Full terms in{" "}
            <Link to="/terms" className="text-primary hover:underline">
              Terms of Service
            </Link>
            . Not sure yet? Start free on one repository — upgrade from inside the workspace
            whenever the value is obvious.
          </motion.p>
        </div>

        {payment.status === "success" && payment.tier && (
          <PaymentReceipt
            tier={payment.tier}
            amount={payment.amount}
            onClose={resetPayment}
            onDownload={() => {
              // TODO: wire to real receipt download
            }}
          />
        )}
      </main>
    );
  },
});

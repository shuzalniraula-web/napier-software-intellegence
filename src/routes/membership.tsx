import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { PaymentReceipt } from "@/components/graph/PaymentReceipt";

/**
 * Membership — "pay for outcome".
 *
 * One layout rule everywhere on this page: price on the left, value on the
 * right. You always see what you pay next to exactly what you get.
 *
 *   Free  $0            one repository, the core engine
 *   Pro   $8.80–$19.99  pay-for-outcome pricing with a hard promise:
 *                       never more than $20/month, worst case
 *   Team  $250/month    unlimited members, a year of legacy history,
 *                       every Napier feature
 *
 * Checkout in this preview build is simulated in the browser (see the
 * per-tier note); real billing terms live in /terms.
 */

type PaidTier = "outcome" | "ultra";

const PRO_VALUE: Array<{ lead: string; text: string }> = [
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

const TEAM_VALUE: Array<{ lead: string; text: string }> = [
  {
    lead: "Everything in Pro, for the whole organization",
    text: "Pods, domains, and the full company roll-up — each level sees only what crossed its boundary, with one-click drill-down to the exact commit.",
  },
  {
    lead: "Unlimited members",
    text: "Every engineer, lead, and director in one workspace. No per-seat math, no inviting anxiety.",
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
    text: "Same-business-day response, and a price that stays exactly where it is — $250 a month, no surprises at renewal.",
  },
];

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
      <main className="nykst-surface relative min-h-screen px-4 py-10 sm:px-8 sm:py-16">
        <div className="relative mx-auto max-w-5xl">
          <Link
            to="/"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
          >
            <ArrowLeft className="size-4" /> Back to Napier
          </Link>

          <header className="mt-10 mb-12 max-w-2xl">
            <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">
              Membership
            </p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
              Pay for outcome.
            </h1>
            <p className="text-muted-foreground mt-4 text-lg leading-relaxed">
              Price on the left. Value on the right. You always know what you pay and what you get —
              and the price never surprises you.
            </p>
          </header>

          <div className="space-y-4">
            {/* Free */}
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45 }}
              className="border-border bg-card/60 grid gap-6 rounded-2xl border p-6 sm:p-8 md:grid-cols-[240px_1fr]"
            >
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  Free
                </p>
                <p className="mt-3 text-4xl font-semibold tracking-tight">$0</p>
                <p className="text-muted-foreground mt-1 text-sm">forever</p>
                <Link
                  to="/graph"
                  className="border-border hover:border-primary/40 mt-6 inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors"
                >
                  Start free <ArrowRight className="size-4" />
                </Link>
              </div>
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  What you get
                </p>
                <ul className="mt-3 space-y-2.5">
                  {[
                    "One connected repository with the full deterministic engine",
                    "System graph, dependencies, and blast radius on every change",
                    "Outcome basics — caught breaks and blind spots, measured against your CI",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed">
                      <Check className="text-primary mt-0.5 size-4 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.section>

            {/* Pro — pay for outcome */}
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.08 }}
              className="border-primary/40 bg-primary/5 grid gap-6 rounded-2xl border p-6 sm:p-8 md:grid-cols-[240px_1fr]"
            >
              <div>
                <p className="text-primary font-mono text-[10px] tracking-[0.18em] uppercase">
                  Pro · Pay for outcome
                </p>
                <p className="mt-3 text-4xl font-semibold tracking-tight">
                  $8.80<span className="text-muted-foreground text-xl"> – $19.99</span>
                </p>
                <p className="text-muted-foreground mt-1 text-sm">per month</p>
                <p className="border-primary/30 bg-primary/10 mt-4 rounded-lg border px-3 py-2 text-[11px] leading-relaxed font-medium">
                  Our promise: your price will never exceed $20 a month. Worst case, you pay $20 —
                  that is the ceiling, in writing.
                </p>
                <button
                  type="button"
                  disabled={payment.status === "processing" && payment.tier === "outcome"}
                  onClick={() => beginPayment("outcome", 8.8)}
                  className="bg-primary text-primary-foreground mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60 sm:w-auto"
                >
                  {payment.status === "processing" && payment.tier === "outcome"
                    ? "Processing…"
                    : "Start at $8.80"}
                  <ArrowRight className="size-4" />
                </button>
                <p className="text-muted-foreground mt-3 text-[10px] leading-relaxed">
                  Simulated checkout in this preview — no card is charged.
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  What you get
                </p>
                <ul className="mt-3 space-y-3">
                  {PRO_VALUE.map((item) => (
                    <li
                      key={item.lead}
                      className="flex items-start gap-2.5 text-sm leading-relaxed"
                    >
                      <Check className="text-primary mt-0.5 size-4 shrink-0" />
                      <span>
                        <span className="font-medium">{item.lead}. </span>
                        <span className="text-muted-foreground">{item.text}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.section>

            {/* Team */}
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.16 }}
              className="border-border bg-card/60 grid gap-6 rounded-2xl border p-6 sm:p-8 md:grid-cols-[240px_1fr]"
            >
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  Team
                </p>
                <p className="mt-3 text-4xl font-semibold tracking-tight">
                  $250<span className="text-muted-foreground text-xl"> /month</span>
                </p>
                <p className="text-muted-foreground mt-1 text-sm">flat, whole organization</p>
                <p className="border-border bg-background mt-4 rounded-lg border px-3 py-2 text-[11px] leading-relaxed">
                  One price for every member — the value compounds with every pod that joins.
                </p>
                <button
                  type="button"
                  disabled={payment.status === "processing" && payment.tier === "ultra"}
                  onClick={() => beginPayment("ultra", 250)}
                  className="bg-primary text-primary-foreground mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60 sm:w-auto"
                >
                  {payment.status === "processing" && payment.tier === "ultra"
                    ? "Processing…"
                    : "Go Team"}
                  <ArrowRight className="size-4" />
                </button>
                <p className="text-muted-foreground mt-3 text-[10px] leading-relaxed">
                  Simulated checkout in this preview — no card is charged.
                </p>
              </div>
              <div>
                <p className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
                  What you get
                </p>
                <ul className="mt-3 space-y-3">
                  {TEAM_VALUE.map((item) => (
                    <li
                      key={item.lead}
                      className="flex items-start gap-2.5 text-sm leading-relaxed"
                    >
                      <Check className="text-primary mt-0.5 size-4 shrink-0" />
                      <span>
                        <span className="font-medium">{item.lead}. </span>
                        <span className="text-muted-foreground">{item.text}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.section>
          </div>

          <p className="text-muted-foreground mt-10 max-w-2xl text-sm leading-relaxed">
            Napier membership is separate from your Claude or Cursor subscription — those stay
            yours, billed by their makers. Full terms in{" "}
            <Link to="/terms" className="text-primary hover:underline">
              Terms of Service
            </Link>
            . Not sure yet? Start free on one repository — upgrade from inside the workspace
            whenever the value is obvious.
          </p>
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

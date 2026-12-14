import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { PaymentReceipt } from "@/components/graph/PaymentReceipt";
import { SPRING_TACTILE } from "@/lib/motion";

/**
 * Membership — three boxes, nothing else.
 *
 * Apple/Claude-simple: plan name, one line, one huge price, one pill
 * button, five short lines of what you get. Max is highlighted
 * ("Most popular"); Team is the solid heavy card.
 *
 *   Free  $0                 1 repository, the full engine
 *   Max   $8.80–$19.99/mo    pay for outcome — never above $20, in writing
 *   Team  $250/mo flat       the whole company, every member included
 *
 * Checkout in this preview is simulated; terms live in /terms.
 */

type PaidTier = "outcome" | "ultra" | "golden";

const FREE_ITEMS = [
  "1 connected repository",
  "Full system graph",
  "Blast radius on every change",
  "Outcome basics vs your CI",
];

const MAX_ITEMS = [
  "Up to 10 repositories, one system",
  "6 months of legacy history",
  "Know before you write a line",
  "The Napier window, always with you",
  "Proof in numbers: your outcome scorecard",
];

const GOLDEN_ITEMS = [
  "9 months of legacy code understanding",
  "30% off every future subscription, forever",
  "A human, always — never a queue",
  "Founding number — 1 of only 50, ever",
  "Founder line, roadmap vote, early access",
];

const TEAM_ITEMS = [
  "Unlimited members — one flat price",
  "1 year of legacy understanding",
  "Every feature, unlocked",
  "Priority support, real humans",
];

function CheckList({ items, intro }: { items: string[]; intro?: string }) {
  return (
    <>
      {intro && <p className="text-muted-foreground mb-2.5 text-xs">{intro}</p>}
      <ul className="space-y-2">
        {items.map((item, i) => (
          <motion.li
            key={item}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...SPRING_TACTILE, delay: 0.25 + i * 0.05 }}
            className="flex items-start gap-2.5 text-sm leading-relaxed"
          >
            <Check className="text-primary mt-0.5 size-4 shrink-0" />
            <span>{item}</span>
          </motion.li>
        ))}
      </ul>
    </>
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

    // Simulated checkout for this preview build; see /terms for billing terms.
    useEffect(() => {
      if (payment.status !== "processing") return;
      const t = setTimeout(() => setPayment((prev) => ({ ...prev, status: "success" })), 2_000);
      return () => clearTimeout(t);
    }, [payment.status]);

    return (
      <main className="nykst-surface relative min-h-screen px-4 py-8 sm:px-8 sm:py-10">
        <div className="relative mx-auto max-w-6xl">
          <Link
            to="/"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
          >
            <ArrowLeft className="size-4" /> Back to Napier
          </Link>

          <motion.header
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_TACTILE}
            className="mt-6 mb-8 text-center"
          >
            <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">
              Membership
            </p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
              Plans that grow with you.
            </h1>
            <p className="text-muted-foreground mx-auto mt-4 max-w-xl text-lg leading-relaxed">
              Pay for outcome. Max never costs more than $20 a month.
            </p>
          </motion.header>

          <div className="grid items-stretch gap-5 md:grid-cols-2 lg:grid-cols-4">
            {/* Free */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.05 }}
              whileHover={{ y: -6 }}
              className="border-border bg-card/70 group relative flex flex-col overflow-hidden rounded-[28px] border p-6 transition-colors hover:border-primary/30"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight">Free</h2>
              <p className="text-muted-foreground mt-1 text-sm">Meet Napier</p>
              <p className="mt-5 text-5xl font-semibold tracking-tight">
                $0
                <span className="text-muted-foreground ml-2 align-middle text-sm font-normal">
                  forever
                </span>
              </p>
              <motion.span
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="mt-6 block"
              >
                <Link
                  to="/graph"
                  className="bg-surface-2 hover:bg-surface block w-full rounded-full py-3.5 text-center text-sm font-semibold transition-colors"
                >
                  Start free
                </Link>
              </motion.span>
              <p className="text-muted-foreground mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-border mt-6 border-t pt-6">
                <CheckList items={FREE_ITEMS} />
              </div>
            </motion.section>

            {/* Max — most popular */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.12 }}
              whileHover={{ y: -6 }}
              className="border-primary relative group relative flex flex-col overflow-hidden rounded-[28px] border-2 bg-card/80 p-6 shadow-[0_0_70px_-20px_rgba(34,211,238,0.5)]"
            >
              <span className="bg-primary text-primary-foreground absolute -top-3 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap">
                Most popular
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight">Max</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Pay for outcome. It will never exceed $20.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight">$8.80</span>
                <span className="text-muted-foreground pb-1 text-xs leading-tight font-normal">
                  USD
                  <br />/ month
                </span>
              </p>
              <p className="text-foreground/80 mt-2 text-xs font-medium">
                Guaranteed: never more than $20/month — worst case $20, in writing.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "outcome"}
                onClick={() => beginPayment("outcome", 8.8)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="bg-primary text-primary-foreground mt-6 w-full rounded-full py-3.5 text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
              >
                {payment.status === "processing" && payment.tier === "outcome"
                  ? "Processing…"
                  : "Get Max plan"}
              </motion.button>
              <p className="text-muted-foreground mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-border mt-6 border-t pt-6">
                <CheckList items={MAX_ITEMS} intro="Everything in Free, plus:" />
              </div>
            </motion.section>

            {/* Team — the heavy solid card */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.19 }}
              whileHover={{ y: -6 }}
              className="border-border bg-card/70 group relative flex flex-col overflow-hidden rounded-[28px] border p-6 transition-colors hover:border-primary/30"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight">Team</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                For the whole company, at full speed.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight">$250</span>
                <span className="text-muted-foreground pb-1 text-xs leading-tight font-normal">
                  USD
                  <br />/ month
                </span>
              </p>
              <p className="text-muted-foreground mt-1 text-xs">
                Flat for everyone — not per person, not per seat.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "ultra"}
                onClick={() => beginPayment("ultra", 250)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="bg-primary text-primary-foreground mt-6 w-full rounded-full py-3.5 text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
              >
                {payment.status === "processing" && payment.tier === "ultra"
                  ? "Processing…"
                  : "Get Team plan"}
              </motion.button>
              <p className="text-muted-foreground mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-border mt-6 border-t pt-6">
                <CheckList items={TEAM_ITEMS} intro="Everything in Max, plus:" />
              </div>
            </motion.section>

            {/* Golden — founding, 50 only */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.26 }}
              whileHover={{ y: -6 }}
              className="border-amber-400/50 relative group relative flex flex-col overflow-hidden rounded-[28px] border-2 bg-gradient-to-b from-amber-400/15 via-card/80 to-card/80 p-6 shadow-[0_0_70px_-18px_rgba(245,197,66,0.45)]"
            >
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-black">
                Founding · 50 only
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight">Golden</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                The founding membership. Once in a lifetime — when the 50 are gone, Golden never
                opens again.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight">$39</span>
                <span className="text-muted-foreground pb-1 text-xs leading-tight font-normal">
                  one-time
                  <br />
                  claim
                </span>
              </p>
              <p className="text-amber-300/90 mt-2 text-xs font-medium">
                70 days of Max included — not 30. Plus 30% off every subscription you ever take,
                forever.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "golden"}
                onClick={() => beginPayment("golden", 39)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="mt-6 w-full rounded-full bg-amber-400 py-3.5 text-sm font-semibold text-black transition-opacity hover:opacity-95 disabled:opacity-60"
              >
                {payment.status === "processing" && payment.tier === "golden"
                  ? "Claiming…"
                  : "Claim Golden — 1 of 50"}
              </motion.button>
              <p className="text-muted-foreground mt-3 text-center text-xs">
                No commitment · Cancel anytime · Simulated checkout in this preview
              </p>
              <div className="border-amber-400/25 mt-6 border-t pt-6">
                <CheckList items={GOLDEN_ITEMS} intro="Everything in Max, for 70 days:" />
              </div>
            </motion.section>
          </div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4 }}
            className="text-muted-foreground mx-auto mt-10 max-w-xl text-center text-xs leading-relaxed"
          >
            Napier membership is separate from your Claude or Cursor subscription — those stay
            yours, billed by their makers. Checkout here is simulated in this preview — no card is
            charged.{" "}
            <Link to="/terms" className="text-primary hover:underline">
              Terms
            </Link>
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

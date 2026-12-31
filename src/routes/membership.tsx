import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { PaymentReceipt } from "@/components/graph/PaymentReceipt";
import { SPRING_TACTILE } from "@/lib/motion";
import { openPaddleCheckout } from "@/lib/paddle";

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
 * Checkout runs through Paddle (sandbox catalog wired in src/lib/paddle.ts);
 * terms live in /terms.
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
      {intro && <p className="text-[#4b5563] mb-2.5 text-xs">{intro}</p>}
      <ul className="space-y-2">
        {items.map((item, i) => (
          <motion.li
            key={item}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...SPRING_TACTILE, delay: 0.25 + i * 0.05 }}
            className="flex items-start gap-2.5 text-sm leading-relaxed"
          >
            <Check className="text-[#0d0d0f] mt-0.5 size-4 shrink-0" />
            <span className="text-[#0d0d0f]">{item}</span>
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
    const [checkoutError, setCheckoutError] = useState<string | null>(null);

    // Real Paddle overlay checkout (sandbox until live keys are configured).
    const beginPayment = async (tier: PaidTier, amount: number) => {
      setCheckoutError(null);
      setPayment({ status: "processing", tier, amount });
      try {
        await openPaddleCheckout(tier, {
          onCompleted: () => setPayment({ status: "success", tier, amount }),
          onClosed: () =>
            setPayment((prev) =>
              prev.status === "processing" ? { status: "idle", tier: null, amount: 0 } : prev,
            ),
        });
      } catch (cause) {
        setPayment({ status: "idle", tier: null, amount: 0 });
        setCheckoutError(
          cause instanceof Error ? cause.message : "Checkout could not be opened. Please try again.",
        );
      }
    };

    const resetPayment = () => setPayment({ status: "idle", tier: null, amount: 0 });

    return (
      <main
        className="membership-theme relative min-h-screen overflow-x-clip px-4 py-8 text-[#0d0d0f] sm:px-8 sm:py-10"
        style={{
          color: "#0d0d0f",
          background: "linear-gradient(#ffffff, #e0f2fe 40%, #e0f2fe 70%, #ffffff)",
        }}
      >
        <style>{`.membership-theme{color:#0d0d0f}.membership-theme h1,.membership-theme h2,.membership-theme h3{color:#0d0d0f}.membership-theme :focus-visible{outline:2px solid #2b7bb9;outline-offset:2px}.membership-theme input,.membership-theme select,.membership-theme textarea{border-color:#7a9bb5}.membership-theme .orb{position:absolute;border-radius:9999px;filter:blur(70px);pointer-events:none}.membership-theme .orb-a{width:520px;height:520px;background:#ffffff;opacity:.75;top:-140px;left:-100px;animation:orbDrift 16s ease-in-out infinite alternate}.membership-theme .orb-b{width:640px;height:640px;background:#e0f2fe;opacity:.9;bottom:-240px;right:-140px;animation:orbDrift2 20s ease-in-out infinite alternate}@keyframes orbDrift{from{transform:translate(0,0) scale(1)}to{transform:translate(70px,50px) scale(1.12)}}@keyframes orbDrift2{from{transform:translate(0,0) scale(1.05)}to{transform:translate(-60px,-40px) scale(.94)}}@media (prefers-reduced-motion:reduce){.membership-theme .orb-a,.membership-theme .orb-b{animation:none}}`}</style>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="orb orb-a" />
          <div className="orb orb-b" />
        </div>
        <div className="relative mx-auto max-w-6xl">
          <Link
            to="/"
            className="text-[#4b5563] hover:text-[#0d0d0f] inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
          >
            <ArrowLeft className="size-4" /> Back to Napier
          </Link>

          <motion.header
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_TACTILE}
            className="mt-6 mb-8 text-center"
          >
            <p className="text-[#0d0d0f] font-mono text-[10px] tracking-[0.22em] uppercase">
              Membership
            </p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[#0d0d0f] sm:text-5xl">
              Plans that grow with you.
            </h1>
            <motion.span
              aria-hidden="true"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ delay: 0.35, duration: 0.7, ease: [0.22, 0.9, 0.28, 1] }}
              className="mx-auto mt-5 block h-[3px] w-28 origin-center rounded-full bg-[#0d0d0f]"
            />
            <p className="text-[#4b5563] mx-auto mt-4 max-w-xl text-lg leading-relaxed">
              Pay for outcome. Max starts at $10/month and never exceeds $26.60.
            </p>
            {checkoutError && (
              <p role="alert" className="mx-auto mt-4 max-w-xl text-sm font-medium text-[#0d0d0f]">
                {checkoutError}
              </p>
            )}
          </motion.header>

          <div className="grid items-stretch gap-5 md:grid-cols-2 lg:grid-cols-4">
            {/* Free */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.05 }}
              whileHover={{ y: -6 }}
              className="border-transparent bg-[rgba(255,255,255,0.7)] group relative flex flex-col overflow-hidden rounded-[18px] border p-6 transition-colors"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight text-[#0d0d0f]">Free</h2>
              <p className="text-[#4b5563] mt-1 text-sm">Meet Napier</p>
              <p className="mt-5 text-5xl font-semibold tracking-tight text-[#0d0d0f]">
                $0
                <span className="text-[#4b5563] ml-2 align-middle text-sm font-normal">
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
                  className="group relative block w-full overflow-hidden rounded-lg bg-[#0d0d0f] py-3.5 text-center text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                  />
                  Start free
                </Link>
              </motion.span>
              <p className="text-[#4b5563] mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-[#7a9bb5]/30 mt-6 border-t pt-6">
                <CheckList items={FREE_ITEMS} />
              </div>
            </motion.section>

            {/* Max — most popular */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.12 }}
              whileHover={{ y: -6 }}
              className="border-transparent relative group flex flex-col overflow-hidden rounded-[18px] border bg-[rgba(255,255,255,0.7)] p-6"
            >
              <span className="bg-[#0d0d0f] text-white absolute -top-3 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap">
                Most popular
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight text-[#0d0d0f]">Max</h2>
              <p className="text-[#4b5563] mt-1 text-sm">
                Pay for outcome. Starts at $10/month, capped at $26.60.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight text-[#0d0d0f]">$10.00</span>
                <span className="text-[#4b5563] pb-1 text-xs leading-tight font-normal">
                  USD
                  <br />/ month
                </span>
              </p>
              <p className="text-[#4b5563] mt-2 text-xs font-medium">
                Starts at $10/month and rises with outcome to a $26.60/month cap — in writing.
                7-day free trial included.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "outcome"}
                onClick={() => void beginPayment("outcome", 10)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="group relative overflow-hidden bg-[#0d0d0f] text-white mt-6 w-full rounded-lg py-3.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                />
                {payment.status === "processing" && payment.tier === "outcome"
                  ? "Processing…"
                  : "Get Max plan"}
              </motion.button>
              <p className="text-[#4b5563] mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-[#7a9bb5]/30 mt-6 border-t pt-6">
                <CheckList items={MAX_ITEMS} intro="Everything in Free, plus:" />
              </div>
            </motion.section>

            {/* Team — the heavy solid card */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.19 }}
              whileHover={{ y: -6 }}
              className="border-transparent bg-[rgba(255,255,255,0.7)] group relative flex flex-col overflow-hidden rounded-[18px] border p-6 transition-colors"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight text-[#0d0d0f]">Team</h2>
              <p className="text-[#4b5563] mt-1 text-sm">
                For the whole company, at full speed.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight text-[#0d0d0f]">$250</span>
                <span className="text-[#4b5563] pb-1 text-xs leading-tight font-normal">
                  USD
                  <br />/ month
                </span>
              </p>
              <p className="text-[#4b5563] mt-1 text-xs">
                Flat for everyone — not per person, not per seat.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "ultra"}
                onClick={() => void beginPayment("ultra", 250)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="group relative overflow-hidden bg-[#0d0d0f] text-white mt-6 w-full rounded-lg py-3.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                />
                {payment.status === "processing" && payment.tier === "ultra"
                  ? "Processing…"
                  : "Get Team plan"}
              </motion.button>
              <p className="text-[#4b5563] mt-3 text-center text-xs">
                No commitment · Cancel anytime
              </p>
              <div className="border-[#7a9bb5]/30 mt-6 border-t pt-6">
                <CheckList items={TEAM_ITEMS} intro="Everything in Max, plus:" />
              </div>
            </motion.section>

            {/* Golden — founding, 50 only */}
            <motion.section
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: 0.26 }}
              whileHover={{ y: -6 }}
              className="border-transparent relative group flex flex-col overflow-hidden rounded-[18px] border bg-[rgba(255,255,255,0.7)] p-6"
            >
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#0d0d0f] px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-white">
                Founding · 50 only
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
              />
              <h2 className="text-2xl font-semibold tracking-tight text-[#0d0d0f]">Golden</h2>
              <p className="text-[#4b5563] mt-1 text-sm">
                The founding membership. Once in a lifetime — when the 50 are gone, Golden never
                opens again.
              </p>
              <p className="mt-5 flex items-end gap-2">
                <span className="text-5xl leading-none font-semibold tracking-tight text-[#0d0d0f]">$44.99</span>
                <span className="text-[#4b5563] pb-1 text-xs leading-tight font-normal">
                  one-time
                  <br />
                  claim
                </span>
              </p>
              <p className="text-[#4b5563] mt-2 text-xs font-medium">
                70 days of Max included — not 30. Plus 30% off every subscription you ever take,
                forever.
              </p>
              <motion.button
                type="button"
                disabled={payment.status === "processing" && payment.tier === "golden"}
                onClick={() => void beginPayment("golden", 44.99)}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                transition={SPRING_TACTILE}
                className="group relative overflow-hidden mt-6 w-full rounded-lg bg-[#0d0d0f] py-3.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                />
                {payment.status === "processing" && payment.tier === "golden"
                  ? "Claiming…"
                  : "Claim Golden — 1 of 50"}
              </motion.button>
              <p className="text-[#4b5563] mt-3 text-center text-xs">
                No commitment · Cancel anytime · Secure checkout by Paddle (test mode)
              </p>
              <div className="border-[#7a9bb5]/30 mt-6 border-t pt-6">
                <CheckList items={GOLDEN_ITEMS} intro="Everything in Max, for 70 days:" />
              </div>
            </motion.section>
          </div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4 }}
            className="text-[#4b5563] mx-auto mt-10 max-w-xl text-center text-xs leading-relaxed"
          >
            Napier membership is separate from your Claude or Cursor subscription — those stay
            yours, billed by their makers. Checkout is securely powered by Paddle — currently in
            sandbox test mode, so please use a test card; no real charge is made.{" "}
            <Link to="/terms" className="text-[#0d0d0f] hover:underline">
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

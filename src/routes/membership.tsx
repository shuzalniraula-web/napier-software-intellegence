import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Crown, ShieldCheck, Target, X } from "lucide-react";
import { PaymentReceipt } from "@/components/graph/PaymentReceipt";

export const Route = createFileRoute("/membership")({
  component: () => {
    const [payment, setPayment] = useState<{
      status: "idle" | "processing" | "success";
      tier: "outcome" | "max" | "ultra" | null;
      amount: number;
    }>({ status: "idle", tier: null, amount: 0 });

    const tierAmounts: Record<"outcome" | "max" | "ultra", number> = {
      outcome: 0,
      max: 29,
      ultra: 99,
    };

    const beginPayment = (tier: "outcome" | "max" | "ultra", amount: number) => {
      setPayment({ status: "processing", tier, amount });
    };

    const completePayment = () => {
      setPayment((prev) => ({ ...prev, status: "success" }));
    };

    const resetPayment = () => {
      setPayment({ status: "idle", tier: null, amount: 0 });
    };

    // Simulate payment processing → success so the receipt animation is
    // demonstrable. Replace with real payment backend + webhook later.
    useEffect(() => {
      if (payment.status !== "processing") return;
      const t = setTimeout(() => completePayment(), 2_000);
      return () => clearTimeout(t);
    }, [payment.status]);

    return (
      <main className="nykst-surface relative min-h-screen overflow-hidden px-4 py-10 sm:px-8 sm:py-16">
        {/* Decorative ambient layer */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-purple-100 rounded-full mix-blend-overlay filter blur-[120px] opacity-30 animate-pulse" />
          <div className="absolute bottom-0 right-1/2 translate-x-1/2 w-[70px] h-[70px] bg-blue-200 rounded-full mix-blend-overlay filter blur-[96px] opacity-40" />
          <div className="absolute top-1/4 left-1/4 w-[40px] h-[40px] bg-pink-200 rounded-full mix-blend-overlay filter blur-[64px] opacity-30 animate-[bounce_4s_infinite]" />
        </div>

        <div className="relative mx-auto max-w-7xl">
          {/* Always-visible way out: a back link and an X close button. */}
          <div className="flex items-center justify-between gap-3">
            <Link
              to="/"
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors"
            >
              <ArrowLeft className="size-4" /> Back to Napier
            </Link>
            <Link
              to="/"
              aria-label="Close membership page"
              title="Close"
              className="border-border bg-surface/60 hover:bg-surface-2 text-muted-foreground hover:text-foreground rounded-full border p-2.5 transition-colors"
            >
              <X className="size-4" />
            </Link>
          </div>

          <header className="text-center mb-16">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono font-semibold tracking-wider uppercase mb-4"
            >
              <span className="size-1.5 rounded-full bg-current" /> Membership
            </motion.div>
            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              className="mt-2 text-4xl font-display font-bold tracking-tight text-foreground sm:text-6xl lg:text-7xl"
            >
              Pick your engine.
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="mt-6 max-w-2xl mx-auto text-muted-foreground text-lg leading-relaxed sm:text-xl"
            >
              Three ways to run Napier. Pick the one that matches how your team ships. You can
              tell me exactly what goes inside each one whenever you're ready.
            </motion.p>
          </header>

          {/* Three tier cards */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.3 }}
            className="grid gap-6 sm:grid-cols-3 items-stretch"
          >
            {/* Tier 1 — Pay for Outcome */}
            <TierCard
              variant="outcome"
              name="Pay for Outcome"
              tagline="Pay when the guard actually catches something."
              icon={<Target className="size-6" />}
              accent="border-emerald-500/30 bg-emerald-50/40 text-emerald-600"
              features={[
                "No upfront seat fee",
                "Charged per real break prevented",
                "Full blast-radius guard included",
                "Company consequence memory",
              ]}
              ctaLabel="Start outcome tier"
              ctaVariant="emerald"
              note="Placeholder content — tell me what belongs here."
              isProcessing={payment.status === "processing" && payment.tier === "outcome"}
              onClickPayment={() => beginPayment("outcome", tierAmounts.outcome)}
            />

            {/* Tier 2 — Max */}
            <TierCard
              variant="max"
              name="Max"
              tagline="Everything Napier can prove, for every engineer."
              icon={<ShieldCheck className="size-6" />}
              accent="border-blue-500/30 bg-blue-50/40 text-blue-600"
              features={[
                "Unlimited repositories",
                "Guarded PRs on every merge",
                "Rust/WASM authoritative verdicts",
                "Full MCP agent tool surface",
              ]}
              ctaLabel="Go Max"
              ctaVariant="blue"
              note="Placeholder content — tell me what belongs here."
              isProcessing={payment.status === "processing" && payment.tier === "max"}
              onClickPayment={() => beginPayment("max", tierAmounts.max)}
            />

            {/* Tier 3 — Ultra */}
            <TierCard
              variant="ultra"
              name="Ultra"
              tagline="The full company model, compounding memory."
              icon={<Crown className="size-6" />}
              accent="border-violet-500/30 bg-violet-50/40 text-violet-600"
              features={[
                "All Max features",
                "ClickHouse + Qdrant + Redis live path",
                "Go orchestration in production",
                "Dedicated consequence memory for your company",
              ]}
              ctaLabel="Go Ultra"
              ctaVariant="violet"
              note="Placeholder content — tell me what belongs here."
              isProcessing={payment.status === "processing" && payment.tier === "ultra"}
              onClickPayment={() => beginPayment("ultra", tierAmounts.ultra)}
            />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.5 }}
            className="mt-16 text-center text-muted-foreground text-sm"
          >
            Not sure which one? Connect a repository first — the deterministic engine is free
            for a single repository. You can upgrade from inside the workspace.
          </motion.div>
        </div>

        {/* Payment receipt overlay */}
        {payment.status === "success" && payment.tier && (
          <PaymentReceipt
            tier={payment.tier}
            amount={tierAmounts[payment.tier]}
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

type TierCardProps = {
  variant: "outcome" | "max" | "ultra";
  name: string;
  tagline: string;
  icon: React.ReactNode;
  accent: string;
  features: string[];
  ctaLabel: string;
  ctaVariant: "emerald" | "blue" | "violet";
  note: string;
  isProcessing: boolean;
  onClickPayment: () => void;
};

function TierCard({
  variant,
  name,
  tagline,
  icon,
  accent,
  features,
  ctaLabel,
  ctaVariant,
  note,
  isProcessing,
  onClickPayment,
}: TierCardProps) {
  const ctaStyles = {
    emerald: "bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-900/20",
    blue: "bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-900/20",
    violet: "bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-900/20",
  }[ctaVariant];

  return (
    <motion.div
      whileHover={{ y: -8, scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      className={`
        relative rounded-3xl border p-8 flex flex-col transition-all duration-300
        bg-card/80 backdrop-blur-sm
        ${accent}
      `}
    >
      <div className="flex items-center gap-2 mb-4">
        <div className="p-2 rounded-xl bg-surface border border-border">
          {icon}
        </div>
        <motion.span
          whileHover={{ scale: 1.1 }}
          className="text-xl font-bold text-foreground tracking-tight"
        >
          {name}
        </motion.span>
      </div>

      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="text-muted-foreground text-sm leading-relaxed mb-6"
      >
        {tagline}
      </motion.p>

      <ul className="space-y-3 mb-8 flex-1">
        {features.map((feature, i) => (
          <motion.li
            key={feature}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.15 + i * 0.08 }}
            className="flex items-start gap-2.5 text-sm text-foreground/90"
          >
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-primary/30 bg-primary/10">
              <Check className="size-2.5 text-primary" />
            </span>
            <span className="leading-relaxed">{feature}</span>
          </motion.li>
        ))}
      </ul>

      <button
        disabled={isProcessing}
        onClick={onClickPayment}
        className={`
          w-full py-3.5 rounded-2xl font-semibold text-sm tracking-wider transition-all flex
          items-center justify-center gap-2 ${ctaStyles} ${isProcessing ? "opacity-70 cursor-not-allowed" : ""}
        `}
      >
        {isProcessing ? (
          <>
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
              className="size-4 rounded-full border-2 border-white/40 border-t-white"
            />
            Processing payment…
          </>
        ) : (
          <>
            {ctaLabel}
            <ArrowRight className="size-4" />
          </>
        )}
      </button>

      <p className="mt-4 text-[10px] text-muted-foreground/60 italic text-center">
        {note}
      </p>
    </motion.div>
  );
}

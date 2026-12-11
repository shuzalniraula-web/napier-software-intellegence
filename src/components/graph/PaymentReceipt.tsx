/**
 * PaymentReceipt — post-payment confirmation UI.
 *
 * Motion-first receipt: checkmark draw-in, slide-up panel, stagger line items,
 * soft glow bursts, and a "download / print" CTA. Designed to feel like a
 * premium receipt experience after paying for a Napier tier.
 */

import { motion, AnimatePresence } from "motion/react";
import {
  CheckCircle2,
  CreditCard,
  Crown,
  FileText,
  Rocket,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";

type TierKey = "outcome" | "max" | "ultra";

const TIER_DATA: Record<TierKey, { name: string; icon: React.ReactNode; color: string }> = {
  outcome: {
    name: "Pay for Outcome",
    icon: <Target className="size-5" />,
    color: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  },
  max: {
    name: "Max",
    icon: <ShieldCheck className="size-5" />,
    color: "border-blue-500/40 bg-blue-500/10 text-blue-600",
  },
  ultra: {
    name: "Ultra",
    icon: <Crown className="size-5" />,
    color: "border-violet-500/40 bg-violet-500/10 text-violet-600",
  },
};

interface PaymentReceiptProps {
  tier: TierKey;
  amount: number;
  onClose: () => void;
  onDownload?: () => void;
}

export function PaymentReceipt({ tier, amount, onClose, onDownload }: PaymentReceiptProps) {
  const tierInfo = TIER_DATA[tier];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
        onClick={onClose}
      >
        {/* Backdrop glow burst */}
        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1.4, opacity: 0.15 }}
          transition={{ duration: 0.8, type: "spring", damping: 12 }}
          className="absolute inset-0 rounded-full bg-emerald-500/10 blur-[120px] pointer-events-none"
        />
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.9, opacity: 0 }}
          transition={{ type: "spring", damping: 22, stiffness: 300 }}
          className="relative w-full max-w-xs sm:max-w-md bg-card rounded-3xl border border-border/60 shadow-2xl shadow-black/30 overflow-hidden flex flex-col"
        >
          {/* Confetti / sparkle accents */}
          <div className="absolute top-4 left-4 text-emerald-400/60 animate-bounce">
            <Sparkles className="size-6" />
          </div>
          <div className="absolute top-4 right-4 text-blue-400/60 animate-pulse delay-700">
            <Sparkles className="size-5" />
          </div>
          <div className="absolute bottom-4 right-4 text-violet-400/60 animate-bounce delay-500">
            <Sparkles className="size-5" />
          </div>

          {/* Header: checkmark */}
          <div className="relative flex items-center justify-center py-8 px-6">
            <motion.div
              initial={{ scale: 0, rotate: -45 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 17 }}
              className="relative size-20"
            >
              <div className="absolute inset-0 rounded-full border-4 border-emerald-200" />
              <motion.div
                initial={{ length: 0 }}
                animate={{ length: 64 }}
                transition={{ duration: 0.7, ease: "easeOut" }}
                className="absolute inset-0 rounded-full border-4 border-emerald-500 border-t-transparent"
                style={{ strokeDasharray: 64, strokeDashoffset: 64 }}
              />
              <CheckCircle2 className="size-12 text-emerald-500 fill-emerald-500" />
            </motion.div>
          </div>

          <div className="px-6 pb-8">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3, duration: 0.4 }}
              className="text-center"
            >
              <h3 className="text-2xl font-display font-bold tracking-tight text-foreground mb-2">
                Payment successful
              </h3>
              <p className="text-muted-foreground text-sm">
                Your Napier {tierInfo.name} membership is now active.
              </p>
            </motion.div>

            {/* Receipt card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6, duration: 0.4 }}
              className="mt-6 rounded-2xl border border-border bg-surface/40 p-5"
            >
              <div className="flex justify-between items-start mb-4">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
                    NyKST RECEIPT
                  </p>
                  <p className="mt-0.5 text-lg font-mono font-bold text-foreground">
                    #{Math.floor(Math.random() * 900000) + 100000}
                  </p>
                </div>
                <CreditCard className="size-4 text-muted-foreground/50" />
              </div>

              <div className="space-y-3 mb-5">
                {/* Plan */}
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{tierInfo.name} tier</span>
                  <span className="font-medium text-foreground">${amount}.00</span>
                </div>
                <div className="flex justify-between text-sm border-t border-border/40 pt-2">
                  <span className="text-muted-foreground">Tax</span>
                  <span className="font-medium text-foreground">$0.00</span>
                </div>
                <div className="flex justify-between text-sm border-t border-border/40 pt-2 font-bold text-base">
                  <span className="text-foreground">Total</span>
                  <span className="text-foreground">${amount}.00</span>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border p-3 text-xs">
                <span className="flex items-center gap-2 text-muted-foreground/70">
                  <Zap className="size-3.5" />
                  Deterministic engine included
                </span>
                <span className="text-emerald-600 font-semibold">
                  Active
                </span>
              </div>

              <div className="mt-6 flex gap-2">
                <button
                  onClick={onDownload}
                  className="flex-1 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-secondary hover:text-primary"
                >
                  <FileText className="size-4 mr-2" />
                  Download receipt
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-emerald-900/25 transition-colors hover:bg-emerald-500"
                >
                  <Rocket className="size-4 mr-2" />
                  Go to workspace
                </button>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.2, duration: 0.4 }}
              className="mt-4 text-center text-[10px] text-muted-foreground/50 uppercase tracking-widest"
            >
              Napier · Consequence memory for your software
            </motion.div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

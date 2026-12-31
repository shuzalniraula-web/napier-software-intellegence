/**
 * PaymentReceipt — post-payment confirmation UI.
 *
 * Motion-first receipt: checkmark draw-in, slide-up panel, stagger line items,
 * soft glow bursts, and a "download / print" CTA. Designed to feel like a
 * premium receipt experience after paying for a Napier tier.
 */

import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Crown,
  FileText,
  ShieldCheck,
  Target,
} from "lucide-react";
import { cn } from "@/lib/utils";

type TierKey = "outcome" | "max" | "ultra" | "golden";

const TIER_DATA: Record<TierKey, { name: string; icon: React.ReactNode; color: string }> = {
  outcome: {
    name: "Max · Pay for Outcome",
    icon: <Target className="size-5" />,
    color: "border-[#7a9bb5]/40 bg-[#e0f2fe]/60 text-[#0d0d0f]",
  },
  max: {
    name: "Max",
    icon: <ShieldCheck className="size-5" />,
    color: "border-[#7a9bb5]/40 bg-[#e0f2fe]/60 text-[#0d0d0f]",
  },
  ultra: {
    name: "Team",
    icon: <Crown className="size-5" />,
    color: "border-[#7a9bb5]/40 bg-[#e0f2fe]/60 text-[#0d0d0f]",
  },
  golden: {
    name: "Golden Founding — 1 of 50",
    icon: <Crown className="size-5" />,
    color: "border-[#7a9bb5]/40 bg-[#e0f2fe]/60 text-[#0d0d0f]",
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
        className="fixed inset-0 z-50 bg-[rgba(13,13,15,0.4)] backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
        onClick={onClose}
      >
        {/* Backdrop glow burst */}
        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1.4, opacity: 0.15 }}
          transition={{ duration: 0.8, type: "spring", damping: 12 }}
          className="absolute inset-0 rounded-full bg-[rgba(224,242,254,0.6)] blur-[120px] pointer-events-none"
        />
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.9, opacity: 0 }}
          transition={{ type: "spring", damping: 22, stiffness: 300 }}
          className="relative w-full max-w-xs sm:max-w-md bg-[rgba(255,255,255,0.7)] rounded-[20px] border border-transparent overflow-hidden flex flex-col"
        >
          {/* Header: checkmark */}
          <div className="relative flex items-center justify-center py-8 px-6">
            <motion.div
              initial={{ scale: 0, rotate: -45 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 17 }}
              className="relative size-20"
            >
              <div className="absolute inset-0 rounded-full border-4 border-[#7a9bb5]" />
              <motion.div
                initial={{ length: 0 }}
                animate={{ length: 64 }}
                transition={{ duration: 0.7, ease: "easeOut" }}
                className="absolute inset-0 rounded-full border-4 border-[#0d0d0f] border-t-transparent"
                style={{ strokeDasharray: 64, strokeDashoffset: 64 }}
              />
              <CheckCircle2 className="size-12 text-[#0d0d0f] fill-[#0d0d0f]" />
            </motion.div>
          </div>

          <div className="px-6 pb-8">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3, duration: 0.4 }}
              className="text-center"
            >
              <h3 className="text-2xl font-display font-bold tracking-tight text-[#0d0d0f] mb-2">
                Payment successful
              </h3>
              <p className="text-[#4b5563] text-sm">
                Your Napier {tierInfo.name} membership is now active.
              </p>
            </motion.div>

            {/* Receipt card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6, duration: 0.4 }}
              className="mt-6 rounded-2xl border border-[#7a9bb5]/30 bg-[rgba(255,255,255,0.7)] p-5"
            >
              <div className="flex justify-between items-start mb-4">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-[#4b5563] font-medium">
                    NAPIER RECEIPT
                  </p>
                  <p className="mt-0.5 text-lg font-mono font-bold text-[#0d0d0f]">
                    #{Math.floor(Math.random() * 900000) + 100000}
                  </p>
                </div>
                <CreditCard className="size-4 text-[#4b5563]" />
              </div>

              <div className="space-y-3 mb-5">
                {/* Plan */}
                <div className="flex justify-between text-sm">
                  <span className="text-[#4b5563]">{tierInfo.name} tier</span>
                  <span className="font-medium text-[#0d0d0f]">${amount}.00</span>
                </div>
                <div className="flex justify-between text-sm border-t border-[#7a9bb5]/30 pt-2">
                  <span className="text-[#4b5563]">Tax</span>
                  <span className="font-medium text-[#0d0d0f]">$0.00</span>
                </div>
                <div className="flex justify-between text-sm border-t border-[#7a9bb5]/30 pt-2 font-bold text-base">
                  <span className="text-[#0d0d0f]">Total</span>
                  <span className="text-[#0d0d0f]">${amount}.00</span>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#7a9bb5]/30 p-3 text-xs">
                <span className="flex items-center gap-2 text-[#4b5563]">
                  <CheckCircle2 className="size-3.5" />
                  Deterministic engine included
                </span>
                <span className="text-[#0d0d0f] font-semibold">Active</span>
              </div>

              <div className="mt-6 flex gap-2">
                <button
                  onClick={onDownload}
                  className="flex-1 rounded-lg border border-[#7a9bb5] bg-transparent px-4 py-2.5 text-sm font-medium text-[#0d0d0f] transition-colors hover:bg-[#e0f2fe]"
                >
                  <FileText className="size-4 mr-2" />
                  Download receipt
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 rounded-lg bg-[#0d0d0f] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
                >
                  <ArrowRight className="size-4 mr-2" />
                  Go to workspace
                </button>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 1.2, duration: 0.4 }}
              className="mt-4 text-center text-[10px] text-[#4b5563] uppercase tracking-widest"
            >
              Napier · Consequence memory for your software
            </motion.div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

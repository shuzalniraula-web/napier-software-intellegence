import type { ReactNode } from "react";
import { AlertTriangle, Clock, GitCommit, TrendingUp } from "lucide-react";
import type { LegacyEvidence } from "@/lib/evidence";

/**
 * The legacy/history card: one number a person can read in a second.
 *
 * Risk level is the headline, the break rate is the big number, and everything
 * else — range, pills, company comparison, latest change, outages — supports it.
 * No walls of text, no hunting for the number that matters.
 */

const TONE = {
  high: {
    text: "text-rose-400",
    border: "border-rose-500/40",
    bg: "bg-rose-500/10",
    bar: "bg-rose-500",
    pill: "border-rose-500/40 text-rose-300",
  },
  medium: {
    text: "text-amber-400",
    border: "border-amber-500/40",
    bg: "bg-amber-500/10",
    bar: "bg-amber-500",
    pill: "border-amber-500/40 text-amber-300",
  },
  low: {
    text: "text-emerald-400",
    border: "border-emerald-500/40",
    bg: "bg-emerald-500/10",
    bar: "bg-emerald-500",
    pill: "border-emerald-500/40 text-emerald-300",
  },
} as const;

function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${className}`}
    >
      {children}
    </span>
  );
}

function shortDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value.slice(0, 10)
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function LegacyRiskCard({ legacy }: { legacy: LegacyEvidence }) {
  const tone = TONE[legacy.riskLevel];
  const percent = Math.round(legacy.breakRate * 100);
  const [low, high] = legacy.breakRateInterval;
  const companyPercent = Math.round(legacy.companyBaseRate * 100);
  const showComparison =
    legacy.companyBaseRate > 0 &&
    legacy.breakCount > 0 &&
    legacy.comparisonToBaseRate !== 1;

  return (
    <div className={`space-y-3 rounded-xl border p-4 ${tone.border} ${tone.bg}`}>
      {/* Headline: risk level on the left, the one big number on the right */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-[9px] font-semibold tracking-[0.15em] uppercase">
            Risk level
          </p>
          <p className={`text-lg font-bold ${tone.text}`}>{legacy.riskLevel.toUpperCase()}</p>
        </div>
        <div className="text-right">
          <p className={`text-4xl leading-none font-bold tabular-nums ${tone.text}`}>{percent}%</p>
          <p className="text-muted-foreground mt-1 text-[10px]">break rate</p>
        </div>
      </div>

      {/* Range and real sample size — honesty in small print */}
      <p className="text-muted-foreground text-[11px]">
        range {Math.round(low * 100)}–{Math.round(high * 100)}% · from{" "}
        <span className="text-foreground font-medium">{legacy.changeCount}</span> real change(s)
      </p>

      {/* Pills: the three numbers a lead asks for */}
      <div className="flex flex-wrap gap-1.5">
        <Pill className="border-border text-muted-foreground">
          <GitCommit className="mr-1 size-3" />
          {legacy.changeCount} changes
        </Pill>
        <Pill className="border-border text-muted-foreground">
          <AlertTriangle className="mr-1 size-3" />
          {legacy.breakCount} breaks
        </Pill>
        {showComparison && (
          <Pill className={tone.pill}>
            <TrendingUp className="mr-1 size-3" />
            {legacy.comparisonToBaseRate}× company avg ({companyPercent}%)
          </Pill>
        )}
      </div>

      {/* Two bars: this file vs the company — the comparison at a glance */}
      {showComparison && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[10px]">This file</span>
            <div className="bg-background/60 h-1.5 flex-1 rounded-full">
              <div
                className={`h-full rounded-full ${tone.bar}`}
                style={{ width: `${Math.max(percent, 1)}%` }}
              />
            </div>
            <span className="w-8 shrink-0 text-right text-[10px] tabular-nums">{percent}%</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground w-20 shrink-0 text-[10px]">Company avg</span>
            <div className="bg-background/60 h-1.5 flex-1 rounded-full">
              <div
                className="bg-muted-foreground/40 h-full rounded-full"
                style={{ width: `${Math.max(companyPercent, 1)}%` }}
              />
            </div>
            <span className="text-muted-foreground w-8 shrink-0 text-right text-[10px] tabular-nums">
              {companyPercent}%
            </span>
          </div>
        </div>
      )}

      {/* Latest change — the most recent proof */}
      {legacy.latestChange && (
        <div className="border-border/60 bg-background/50 flex items-start gap-2 rounded-lg border p-2.5">
          <Clock className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] leading-snug font-medium">{legacy.latestChange.message}</p>
            <p className="text-muted-foreground mt-0.5 font-mono text-[10px]">
              {legacy.latestChange.sha.slice(0, 7)} · {shortDate(legacy.latestChange.date)}
            </p>
          </div>
        </div>
      )}

      {/* Outages — what really happened, never invented */}
      {legacy.outages.length > 0 && (
        <div className="space-y-1 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold text-rose-300">
            <AlertTriangle className="size-3" /> Outage history
          </p>
          {legacy.outages.slice(0, 3).map((outage, i) => (
            <p key={i} className="text-[11px] leading-snug text-rose-200/90">
              <span className="font-mono text-rose-300/70">{shortDate(outage.date)}</span> —{" "}
              {outage.summary.slice(0, 100)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
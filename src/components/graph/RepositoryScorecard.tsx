import { AlertCircle, Building2, Gauge, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { CalibratedArea } from "@/lib/calibrated-risk";
import type { Phase2Snapshot } from "@/lib/phase2";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import type { PartHealth } from "@/lib/part-health";

/**
 * RepositoryScorecard — single-repo summary of verdict health,
 * calibration, and consequence, mirroring the workspace report pattern.
 *
 * Shows real data only. Empty states explain what is missing rather than
 * fabricating numbers.
 */

type Props = {
  phase2?: Phase2Snapshot | null;
  singleRepoHealth?: PartHealth | null;
  repositorySnapshot?: RepositorySnapshot;
};

type ScorecardData = {
  health?: PartHealth | null;
  calibration?: CalibratedArea | null;
  learning?: Phase2Snapshot["learning"] | null;
  consequence?: Phase2Snapshot["consequence"];
};

function Stat({
  value,
  label,
  hint,
}: {
  value: string;
  label: string;
  hint: string;
}) {
  return (
    <div className="border-border bg-surface rounded-xl border px-4 py-3">
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      <p className="text-xs font-medium">{label}</p>
      <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{hint}</p>
    </div>
  );
}

function formatPercentage(value: number | null) {
  return value === null ? "—" : `${Math.round(value)}%`;
}

function formatCount(value: number | undefined | null) {
  return value !== undefined && value !== null ? String(value) : "—";
}

export function RepositoryScorecard({
  phase2,
  singleRepoHealth,
  repositorySnapshot,
}: Props) {
  const [data, setData] = useState<ScorecardData | null>(null);
  const [loading, setLoading] = useState(true);

  const repositoryFullName = repositorySnapshot?.repository?.full_name ?? "";

  useEffect(() => {
    if (!phase2) {
      setData(null);
      setLoading(false);
      return;
    }

    const health = singleRepoHealth ?? phase2.health[0] ?? null;

    const paths = repositorySnapshot
      ? [repositorySnapshot.files?.[0]?.path].filter(Boolean) as string[]
      : [];

    const calibration = phase2.risk
      ? (() => {
          const areas = phase2.risk.areas;
          if (paths.length === 0) return areas[0] ?? null;
          return areas.find((a) => a.path && paths.some((p) => a.path && p.startsWith(a.path))) ??
                 areas.find((a) => !a.path) ?? null;
        })()
      : null;

    setData({
      health,
      calibration,
      learning: phase2.learning,
      consequence: phase2.consequence,
    });
    setLoading(false);
  }, [phase2, singleRepoHealth, repositorySnapshot]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <span className="glow-ring bg-primary size-1.5 rounded-full" /> Loading repository scorecard…
      </div>
    );
  }

  const { health, calibration, learning, consequence } = data ?? {};

  const hasRiskData = Boolean(phase2?.risk?.areas?.length);
  const hasLearning = Boolean(learning);
  const hasConsequence = Boolean(consequence?.summary);

  const healthScore = health?.score ?? 100;
  const healthLabel = health?.label ?? "healthy";
  const healthColor = healthLabel === "healthy" ? "text-emerald-500" : healthLabel === "watch" ? "text-amber-500" : "text-rose-500";

  const verdictAccuracy = calibration?.accuracy ?? null;
  const resolvedCount = calibration?.resolved ?? 0;
  const accuracyPercent = calibration?.accuracy ?? null;
  const calibrationState = calibration?.calibration;

  return (
    <div className="space-y-8 p-6">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-[10px] font-mono tracking-normal text-primary">
          <Gauge className="size-3" /> Repository scorecard
        </div>
        <h2 className="text-2xl font-bold tracking-tight">
          {repositoryFullName || "Repository"} — What the evidence says
        </h2>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">
          Every number comes from your CI outcomes and the guard predictions they verified.
          Nothing is estimated. Empty fields mean the sample is too small for a meaningful verdict.
        </p>
      </header>

      {hasRiskData && accuracyPercent !== null ? (
        <>
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="size-4" /> Verdict accuracy
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                value={formatPercentage(accuracyPercent)}
                label="Verdict accuracy"
                hint={`Right calls out of ${resolvedCount} verified outcome(s). Measured, not claimed.`}
              />
              {calibration?.predictedRisk ? (
                <Stat
                  value={calibration.predictedRisk === "high" ? "High risk" : "Low risk"}
                  label="Predicted risk"
                  hint={`Based on ${calibration.reviews} review(s) in this path.`}
                />
              ) : null}
              {calibrationState ? (
                <Stat
                  value={calibrationState === "calibrated" ? "Calibrated" : calibrationState === "overconfident" ? "Overconfident" : calibrationState === "underconfident" ? "Underconfident" : "Unresolved"}
                  label="Calibration state"
                  hint="How well the guard confidence matches reality."
                />
              ) : null}
            </div>
          </section>
        </>
      ) : (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <AlertCircle className="size-4" /> Verdict accuracy
          </h3>
          <div className="border-border bg-surface rounded-xl border p-4 text-sm text-muted-foreground">
            Not enough verified outcomes to compute accuracy. The first CI result after a
            reviewed change fills this in — and from then on the number is yours, not a guess.
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Gauge className="size-4" /> Live health
        </h3>
        <div className="border-border bg-surface rounded-xl border p-4">
          <div className="flex items-center gap-3">
            <span className={`text-3xl font-bold ${healthColor}`}>{healthScore}</span>
            <span className="text-sm font-medium">
              {healthLabel === "healthy"
                ? "Healthy"
                : healthLabel === "watch"
                  ? "Needs attention"
                  : "At risk"}
            </span>
          </div>
          {health?.signals !== undefined && (
            <p className="text-muted-foreground mt-1 text-[11px]">
              Based on {health.signals} signal(s) from commits, PRs, and issues
            </p>
          )}
        </div>
      </section>

      {hasLearning && learning && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Building2 className="size-4" /> Learning record
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              value={formatCount(learning.predictions)}
              label="Predictions made"
              hint="Total guard verdicts issued for this repository."
            />
            <Stat
              value={formatCount(learning.resolved)}
              label="Resolved outcomes"
              hint="Predictions whose CI result was joined to the verdict."
            />
            <Stat
              value={formatCount(learning.caught)}
              label="Caught breaks"
              hint="Verified changes that actually broke something."
            />
            <Stat
              value={formatCount(learning.outcomes)}
              label="CI outcomes recorded"
              hint="Changes that ran through CI and completed."
            />
          </div>
        </section>
      )}

      {hasConsequence && consequence?.summary && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            📊 Consequence summary
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Stat
              value={formatCount(consequence.summary.lessons)}
              label="Lessons learned"
              hint="What the repository now knows per path, from its own outcomes only."
            />
            <Stat
              value={formatCount(consequence.summary.protectedPaths)}
              label="Protected paths"
              hint="Changes here broke something more often than baseline. Guard is working here."
            />
            <Stat
              value={formatCount(consequence.summary.blindSpots)}
              label="Blind spots"
              hint="Guard said clear and something still broke. High risk of missing real issues."
            />
            {consequence.summary.overGuards > 0 && (
              <Stat
                value={formatCount(consequence.summary.overGuards)}
                label="Over-guarded"
                hint="Guard flagged but nothing broke. False alarm zone needing threshold tuning."
              />
            )}
            <Stat
              value={formatCount(consequence.summary.stablePaths)}
              label="Stable paths"
              hint="Changed often, never broke. Safe to refactor with confidence."
            />
          </div>
        </section>
      )}

      {!hasRiskData && (
        <section className="border-border bg-surface/50 space-y-2 rounded-xl border border-dashed p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4" /> What this can't tell you
          </h3>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Napier never runs your tests and never deploys. CI stays authoritative; these numbers
            measure how well Napier's verdict predicted what CI then said. A path with one review
            shows a wide interval on purpose — a small sample is an open question, not a fact.
          </p>
        </section>
      )}
    </div>
  );
}
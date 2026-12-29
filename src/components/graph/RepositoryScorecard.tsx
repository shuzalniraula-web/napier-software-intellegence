import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { SPRING_TACTILE } from "@/lib/motion";
import { calibrationForPaths, type CalibratedArea } from "@/lib/calibrated-risk";
import type { Phase2Snapshot } from "@/lib/phase2";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import type { PartHealth } from "@/lib/part-health";
import { liveStateFromSnapshot } from "@/lib/single-repo-live-state";
import { TelemetryPanel } from "@/components/observability/TelemetryPanel";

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
  /** Re-run the phase2/ledger load after a backfill completes. */
  onBackfillDone?: () => void;
};

type EvidenceEntry = {
  at: string;
  prediction: { path: string | null; verdict: string | null; ref: string | null; prNumber: number | null };
  outcome: { summary: string; broke: boolean | null; at: string } | null;
  attribution: string;
  broke: boolean | null;
};

type ScorecardData = {
  health?: PartHealth | null;
  calibration?: CalibratedArea | null;
  learning?: Phase2Snapshot["learning"] | null;
  consequence?: Phase2Snapshot["consequence"];
};

/**
 * Plain-words explanations — every card answers "what does this number
 * actually mean, in the simplest way?" when tapped. No jargon, no claims
 * beyond what the number counts.
 */
const EXPLAIN: Record<string, { plain: string; detail: string; source: string }> = {
  accuracy: {
    plain: "Of every change Napier judged, this share turned out right.",
    detail:
      "We wait for CI to finish, then compare Napier's verdict with what actually happened. Only verified matches count — if CI hasn't run, it isn't in this number.",
    source: "Napier verdicts × joined CI outcomes",
  },
  predicted: {
    plain: "Napier's current risk call for changes in this area.",
    detail:
      "High means recent changes here kept breaking things, so guard harder. Low means changes here have been landing cleanly.",
    source: "Recent verdicts and outcomes in this path",
  },
  calibration: {
    plain: "Whether Napier's confidence matches reality.",
    detail:
      "Calibrated = when it says “probably safe”, it's usually right. Overconfident = it says safe too often. Underconfident = it cries wolf too much.",
    source: "Predicted confidence vs joined CI outcomes",
  },
  health: {
    plain: "One number for how this repository is doing right now.",
    detail:
      "Made from live signals — recent commits, pull requests and issues. Healthy needs no action; watch means keep an eye; at risk means look at the signals before shipping.",
    source: "Commits, PRs and issues signals",
  },
  predictions: {
    plain: "Every time Napier made a judgment call about a change, that's one prediction.",
    detail:
      "Predictions are recorded when a change is reviewed. They only become knowledge once CI finishes and we can check who was right.",
    source: "Guard verdict log",
  },
  resolved: {
    plain: "Predictions we could check against real CI results.",
    detail:
      "A prediction resolves when its CI run finishes and gets joined to the verdict. Unresolved predictions are still waiting — they don't count for or against accuracy yet.",
    source: "Verdicts joined to CI outcomes",
  },
  caught: {
    plain: "Changes Napier flagged that genuinely broke things.",
    detail:
      "These are the saves: the guard said “careful here” and CI proved it right. A high caught count with low false alarms is the goal.",
    source: "Flagged verdicts confirmed by CI",
  },
  outcomes: {
    plain: "Changes that ran through CI to completion.",
    detail:
      "Every finished CI run Napier knows about. This is the raw material accuracy is measured from — more outcomes, sharper numbers.",
    source: "CI completion records",
  },
  lessons: {
    plain: "Things this repository has learned about itself, per path.",
    detail:
      "Each lesson comes only from this repo's own outcomes — never another company's data. Example: “changes touching payments break often”.",
    source: "This repository's joined outcomes",
  },
  protected: {
    plain: "Paths where changes break often enough that the guard is earning its keep.",
    detail:
      "Napier watches these paths hardest because history says they bite. If a path appears here, slow down there — tests first.",
    source: "Per-path break rates (above baseline)",
  },
  blindspots: {
    plain: "The dangerous one: Napier said “clear” and something still broke.",
    detail:
      "Blind spots show where the guard couldn't see. A growing count means thresholds or signals need tuning — look at those paths first.",
    source: "Clear verdicts contradicted by CI",
  },
  overguards: {
    plain: "Napier flagged it, nothing broke — a false alarm.",
    detail:
      "Some false alarms are cheap insurance; many mean the guard is crying wolf and people will start ignoring it. Tune the threshold for these paths.",
    source: "Flagged verdicts cleared by CI",
  },
  stable: {
    plain: "Paths changed often that have never broken.",
    detail:
      "Safe to move fast here — history says changes land cleanly. Still run CI, but Napier won't slow you down.",
    source: "Per-path outcomes with zero breaks",
  },
  files: {
    plain: "Files Napier actually mapped in this repository.",
    detail:
      "Counted from the repository snapshot Napier built from GitHub — not an estimate. This is the surface the graph, health and checks run over.",
    source: "Repository snapshot (analysis / file tree)",
  },
  commits: {
    plain: "Recent commits Napier tracked for this repository.",
    detail:
      "Real commits from the snapshot's history. Fix/bug/revert commits count as health signals; clean commits are activity, not proof of safety.",
    source: "Repository snapshot history",
  },
  pullrequests: {
    plain: "Pull requests Napier tracked for this repository.",
    detail:
      "Real PRs from the snapshot's history, with the files they touched where GitHub provided them.",
    source: "Repository snapshot history",
  },
  issues: {
    plain: "Open issues Napier tracked for this repository.",
    detail:
      "Real issues from the snapshot. Labelled bugs count as health signals where they touch a mapped path.",
    source: "Repository snapshot issues",
  },
};

function ExplainPanel({ selected, ids }: { selected: string | null; ids: string[] }) {
  const ex = selected && ids.includes(selected) ? EXPLAIN[selected] : undefined;
  return (
    <AnimatePresence initial={false}>
      {ex && (
        <motion.div
          key={selected}
          initial={{ opacity: 0, y: 6, height: 0 }}
          animate={{ opacity: 1, y: 0, height: "auto" }}
          exit={{ opacity: 0, y: -4, height: 0 }}
          transition={SPRING_TACTILE}
          className="overflow-hidden"
        >
          <div className="border-primary/30 bg-primary/5 rounded-xl border p-4">
            <p className="text-primary font-mono text-[9px] tracking-[0.18em] uppercase">
              In simple words
            </p>
            <p className="mt-1.5 text-[15px] leading-relaxed font-medium">{ex.plain}</p>
            <p className="text-muted-foreground mt-1 text-[12px] leading-relaxed">{ex.detail}</p>
            <p className="text-muted-foreground/70 mt-2 font-mono text-[9px]">
              Source: {ex.source}
            </p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Stat({
  id,
  value,
  label,
  hint,
  selected,
  onToggle,
  href,
}: {
  id: string;
  value: string;
  label: string;
  hint: string;
  selected: boolean;
  onToggle?: () => void;
  /** Full-page explorer link: renders a real <a> (middle-click/new-tab safe). */
  href?: string;
}) {
  const className = cn(
    "border-border bg-surface hover:border-primary/40 block w-full rounded-xl border px-4 py-3 text-left transition-colors",
    selected && "border-primary/50 bg-primary/5",
  );
  const inner = (
    <>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      <p className="text-xs font-medium">{label}</p>
      <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{hint}</p>
      <p className="text-primary mt-1.5 text-[9px] font-medium">
        {href ? "View evidence →" : selected ? "Tap to close" : "Tap to understand →"}
      </p>
    </>
  );
  if (href)
    return (
      <a id={id} href={href} className={className}>
        {inner}
      </a>
    );
  return (
    <motion.button
      type="button"
      onClick={onToggle}
      aria-expanded={selected}
      whileTap={{ scale: 0.98 }}
      transition={SPRING_TACTILE}
      className={className}
    >
      {inner}
    </motion.button>
  );
}

function formatPercentage(value: number | null) {
  return value === null ? "—" : `${Math.round(value)}%`;
}

function formatCount(value: number | undefined | null) {
  return value !== undefined && value !== null ? String(value) : "—";
}

export function RepositoryScorecard({ phase2, singleRepoHealth, repositorySnapshot, onBackfillDone }: Props) {
  const [data, setData] = useState<ScorecardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<EvidenceEntry[] | null>(null);
  const toggle = (id: string) => setSelected((current) => (current === id ? null : id));

  const repositoryFullName = repositorySnapshot?.repository?.full_name ?? "";
  const explorerHref = (metric: string) =>
    repositoryFullName
      ? `/scorecard/${metric}?repo=${encodeURIComponent(repositoryFullName)}`
      : undefined;

  useEffect(() => {
    // Snapshot-derived health needs no team workspace: it is measured from
    // the connected repo's own commits, PRs and issues. Compute it here as
    // a fallback too, so the single-repo Scorecard shows data even when
    // the caller didn't pass it (or phase2 exists but is empty for this repo).
    const snapshotHealth = (() => {
      if (singleRepoHealth) return singleRepoHealth;
      if (!repositorySnapshot) return null;
      const paths = [
        ...(repositorySnapshot.analysis?.files ?? []).map((f) => f.path),
        ...(repositorySnapshot.files ?? []).flatMap((f) => (f.path ? [f.path] : [])),
        ...(repositorySnapshot.history?.commits ?? []).flatMap((c) => c.files ?? []),
        ...(repositorySnapshot.history?.pullRequests ?? []).flatMap((p) => p.files ?? []),
      ];
      const seeds = [
        ...new Set([
          ...paths.map((p) => p.split("/")[0]).filter(Boolean),
          ...paths,
        ]),
      ];
      return seeds.length ? liveStateFromSnapshot(repositorySnapshot, seeds) : null;
    })();

    if (!phase2) {
      setData({ health: snapshotHealth, calibration: null, learning: null });
      setLoading(false);
      return;
    }

    // Repository health = weakest part, not whichever part was listed first.
    // A phase2 part with zero signals (score 100 by default) must not hide
    // real snapshot signals — prefer a part that actually measured something.
    const phase2Parts = [...(phase2.health ?? [])].sort((a, b) => a.score - b.score);
    const health =
      phase2Parts.find((part) => part.signals > 0) ??
      (snapshotHealth && snapshotHealth.signals > 0 ? snapshotHealth : null) ??
      phase2Parts[0] ??
      snapshotHealth;

    const paths =
      repositorySnapshot?.analysis?.files.map((f) => f.path) ??
      (repositorySnapshot?.files ?? []).flatMap((f) => (f.path ? [f.path] : []));

    const calibration =
      calibrationForPaths(phase2.risk ?? null, paths) ?? phase2.risk?.areas[0] ?? null;

    setData({
      health,
      calibration,
      learning: phase2.learning,
      consequence: phase2.consequence,
    });
    setLoading(false);
  }, [phase2, singleRepoHealth, repositorySnapshot]);

  // Causal drill-down: tapping a Learning Record stat shows the actual
  // joined prediction → CI outcome pairs for THIS repo (tenant-scoped).
  useEffect(() => {
    const evidenceIds = ["predictions", "resolved", "caught", "outcomes"];
    if (!selected || !evidenceIds.includes(selected) || !repositoryFullName) {
      setEvidence(null);
      return;
    }
    let alive = true;
    fetch(
      `/api/scorecard/evidence?repo=${encodeURIComponent(repositoryFullName)}&limit=10`,
      { cache: "no-store" },
    )
      .then((r) => r.json())
      .then((body) => {
        if (!alive) return;
        setEvidence(Array.isArray(body?.entries) ? body.entries : []);
      })
      .catch(() => {
        if (alive) setEvidence([]);
      });
    return () => {
      alive = false;
    };
  }, [selected, repositoryFullName]);

  const runBackfill = async () => {
    if (!repositoryFullName || backfillBusy) return;
    setBackfillBusy(true);
    setBackfillMsg(null);
    try {
      const res = await fetch("/api/scorecard/backfill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repository: repositoryFullName }),
      });
      const body = (await res.json().catch(() => null)) as {
        resolved?: number;
        caught?: number;
        outcomes?: number;
        error?: string;
      } | null;
      if (!res.ok || body?.error) {
        setBackfillMsg(body?.error ?? `Backfill failed (HTTP ${res.status}).`);
        return;
      }
      setBackfillMsg(
        `Backfill complete: ${body.resolved ?? 0} resolved, ${body.caught ?? 0} caught, from ${body.outcomes ?? 0} stored CI outcomes for ${repositoryFullName}.`,
      );
      onBackfillDone?.();
    } catch {
      setBackfillMsg("Backfill could not reach Napier. Try again in a moment.");
    } finally {
      setBackfillBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <span className="glow-ring bg-primary size-1.5 rounded-full" /> Loading repository
        scorecard…
      </div>
    );
  }

  const { health, calibration, learning, consequence } = data ?? {};

  const hasRiskData = Boolean(phase2?.risk?.areas?.length);
  const hasLearning = Boolean(learning);
  const hasConsequence = Boolean(consequence?.summary);

  // Real snapshot activity — always available for a connected single repo,
  // even before any CI-verified guard outcomes exist. Counts only; no
  // accuracy is claimed from these.
  const activityFiles =
    repositorySnapshot?.analysis?.files?.length ??
    (repositorySnapshot?.files ?? []).filter((f) => f.path).length;
  const activityCommits =
    repositorySnapshot?.history?.commits?.length ?? repositorySnapshot?.commits?.length ?? 0;
  const activityPulls =
    repositorySnapshot?.history?.pullRequests?.length ??
    repositorySnapshot?.pull_requests?.length ??
    0;
  const activityIssues = repositorySnapshot?.issues?.length ?? 0;
  const hasActivity = Boolean(repositorySnapshot) && (activityFiles > 0 || activityCommits > 0 || activityPulls > 0 || activityIssues > 0);

  // No health record means NO score — never a fabricated perfect 100.
  const healthScore = health?.score;
  const healthLabel = health?.label;
  const healthColor =
    healthLabel === "healthy"
      ? "text-emerald-500"
      : healthLabel === "watch"
        ? "text-amber-500"
        : "text-rose-500";

  const verdictAccuracy = calibration?.accuracy ?? null;
  const resolvedCount = calibration?.resolved ?? 0;
  const accuracyPercent = calibration?.accuracy ?? null;
  const calibrationState = calibration?.calibration;

  return (
    <div className="space-y-8 p-6">
      <header className="space-y-2">
        <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">
          Repository scorecard
        </p>
        <h2 className="text-2xl font-bold tracking-tight">
          {repositoryFullName || "Repository"} — What the evidence says
        </h2>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">
          Every number comes from your CI outcomes and the guard predictions they verified. Nothing
          is estimated. Empty fields mean the sample is too small for a meaningful verdict.
        </p>
      </header>

      {/* Real measured health first — the one number every connected repo
          has. Accuracy below only exists once CI-verified outcomes do. */}
      <section className="space-y-3">
        <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
          Live health
        </h3>
        {health ? (
          <>
        <motion.button
          type="button"
          onClick={() => toggle("health")}
          aria-expanded={selected === "health"}
          whileTap={{ scale: 0.99 }}
          transition={SPRING_TACTILE}
          className={cn(
            "border-border bg-surface hover:border-primary/40 w-full rounded-xl border p-4 text-left transition-colors",
            selected === "health" && "border-primary/50 bg-primary/5",
          )}
        >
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
              Based on {health.signals} real signal(s) from commits, PRs and issues
              {health.path ? ` · weakest area: ${health.path}` : ""}
            </p>
          )}
          <p className="text-primary mt-1.5 text-[9px] font-medium">
            {selected === "health" ? "Tap to close" : "Tap to understand →"}
          </p>
        </motion.button>
        <ExplainPanel selected={selected} ids={["health"]} />
          </>
        ) : (
          <div className="border-border bg-surface rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            No health signals yet. Connect a repository and run an analysis — health is measured
            from real commits, pull requests and issues, never assumed.
          </div>
        )}
      </section>

      {hasActivity && (
        <section className="space-y-3">
          <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Repository activity
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              id="files"
              selected={selected === "files"}
              href={explorerHref("files-mapped")}
              value={formatCount(activityFiles)}
              label="Files mapped"
              hint="Files in the snapshot the graph and checks run over."
            />
            <Stat
              id="commits"
              selected={selected === "commits"}
              href={explorerHref("commits-tracked")}
              value={formatCount(activityCommits)}
              label="Commits tracked"
              hint="Recent commits in this repository's history."
            />
            <Stat
              id="pullrequests"
              selected={selected === "pullrequests"}
              href={explorerHref("pull-requests-tracked")}
              value={formatCount(activityPulls)}
              label="Pull requests tracked"
              hint="Pull requests in this repository's history."
            />
            <Stat
              id="issues"
              selected={selected === "issues"}
              href={explorerHref("issues-tracked")}
              value={formatCount(activityIssues)}
              label="Issues tracked"
              hint="Issues in this repository's snapshot."
            />
          </div>
          <ExplainPanel selected={selected} ids={["files", "commits", "pullrequests", "issues"]} />
        </section>
      )}

      {hasRiskData && accuracyPercent !== null ? (
        <>
          <section className="space-y-3">
            <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Verdict accuracy
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                id="accuracy"
                selected={selected === "accuracy"}
                href={explorerHref("verdict-accuracy")}
                value={formatPercentage(accuracyPercent)}
                label="Verdict accuracy"
                hint={`Right calls out of ${resolvedCount} verified outcome(s). Measured, not claimed.`}
              />
              {calibration?.predictedRisk ? (
                <Stat
                  id="predicted"
                  selected={selected === "predicted"}
                  href={explorerHref("predicted-risk")}
                  value={calibration.predictedRisk === "high" ? "High risk" : "Low risk"}
                  label="Predicted risk"
                  hint={`Based on ${calibration.reviews} review(s) in this path.`}
                />
              ) : null}
              {calibrationState ? (
                <Stat
                  id="calibration"
                  selected={selected === "calibration"}
                  href={explorerHref("calibration-state")}
                  value={
                    calibrationState === "calibrated"
                      ? "Calibrated"
                      : calibrationState === "overconfident"
                        ? "Overconfident"
                        : calibrationState === "underconfident"
                          ? "Underconfident"
                          : "Unresolved"
                  }
                  label="Calibration state"
                  hint="How well the guard confidence matches reality."
                />
              ) : null}
            </div>
            <ExplainPanel selected={selected} ids={["accuracy", "predicted", "calibration"]} />
          </section>
        </>
      ) : (
        <section className="space-y-3">
          <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Verdict accuracy
          </h3>
          <div className="border-border bg-surface space-y-3 rounded-xl border p-4 text-sm text-muted-foreground">
            <p>
              Not enough verified outcomes to compute accuracy. The first CI result after a reviewed
              change fills this in — and from then on the number is yours, not a guess.
            </p>
            {repositoryFullName && (
              <>
                <button
                  type="button"
                  onClick={() => void runBackfill()}
                  disabled={backfillBusy}
                  className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
                >
                  {backfillBusy ? "Backfilling…" : "Run historical backfill"}
                </button>
                <p className="text-[11px] leading-relaxed">
                  Re-joins this repository&apos;s stored predictions and CI outcomes with normalized
                  SHA/PR keys. It never invents CI results — repos connected before webhooks were
                  installed only have outcomes captured since.
                </p>
                {backfillMsg && <p className="text-xs text-emerald-300">{backfillMsg}</p>}
              </>
            )}
          </div>
        </section>
      )}

      {hasLearning && learning && (
        <section className="space-y-3">
          <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Learning record
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              id="predictions"
              selected={selected === "predictions"}
              href={explorerHref("predictions")}
              value={formatCount(learning.predictions)}
              label="Predictions made"
              hint="Total guard verdicts issued for this repository."
            />
            <Stat
              id="resolved"
              selected={selected === "resolved"}
              href={explorerHref("resolved")}
              value={formatCount(learning.resolved)}
              label="Resolved outcomes"
              hint="Predictions whose CI result was joined to the verdict."
            />
            <Stat
              id="caught"
              selected={selected === "caught"}
              href={explorerHref("caught-breaks")}
              value={formatCount(learning.caught)}
              label="Caught breaks"
              hint="Verified changes that actually broke something."
            />
            <Stat
              id="outcomes"
              selected={selected === "outcomes"}
              href={explorerHref("ci-outcomes")}
              value={formatCount(learning.outcomes)}
              label="CI outcomes recorded"
              hint="Changes that ran through CI and completed."
            />
          </div>
          <ExplainPanel
            selected={selected}
            ids={["predictions", "resolved", "caught", "outcomes"]}
          />
          {evidence !== null && selected && ["predictions", "resolved", "caught", "outcomes"].includes(selected) && (
            <div className="border-border/60 space-y-1.5 rounded-xl border p-3">
              <p className="text-[11px] font-semibold">Evidence for {repositoryFullName}</p>
              {evidence.length === 0 ? (
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  No joined prediction → CI pairs yet for this repository. Run the historical
                  backfill above, or wait for the first CI result after a reviewed change.
                </p>
              ) : (
                evidence.map((entry, i) => (
                  <p key={i} className="text-muted-foreground text-[11px] leading-relaxed">
                    <span className="text-foreground font-mono">
                      {entry.prediction.ref?.slice(0, 12) ??
                        (entry.prediction.prNumber ? `#${entry.prediction.prNumber}` : "change")}
                    </span>{" "}
                    · {entry.prediction.path ?? "repository"} · guard said{" "}
                    <span className="text-foreground">{entry.prediction.verdict ?? "—"}</span> → CI{" "}
                    <span className="text-foreground">
                      {entry.broke === null ? "pending" : entry.broke ? "broke" : "held"}
                    </span>{" "}
                    · {entry.attribution} match · {new Date(entry.at).toLocaleDateString()}
                    {entry.outcome?.summary ? ` · ${entry.outcome.summary}` : ""}
                  </p>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {hasConsequence && consequence?.summary && (
        <section className="space-y-3">
          <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Consequence summary
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Stat
              id="lessons"
              selected={selected === "lessons"}
              href={explorerHref("lessons")}
              value={formatCount(consequence.summary.lessons)}
              label="Lessons learned"
              hint="What the repository now knows per path, from its own outcomes only."
            />
            <Stat
              id="protected"
              selected={selected === "protected"}
              href={explorerHref("protected-paths")}
              value={formatCount(consequence.summary.protectedPaths)}
              label="Protected paths"
              hint="Changes here broke something more often than baseline. Guard is working here."
            />
            <Stat
              id="blindspots"
              selected={selected === "blindspots"}
              href={explorerHref("blind-spots")}
              value={formatCount(consequence.summary.blindSpots)}
              label="Blind spots"
              hint="Guard said clear and something still broke. High risk of missing real issues."
            />
            {consequence.summary.overGuards > 0 && (
              <Stat
                id="overguards"
                selected={selected === "overguards"}
                onToggle={() => toggle("overguards")}
                value={formatCount(consequence.summary.overGuards)}
                label="Over-guarded"
                hint="Guard flagged but nothing broke. False alarm zone needing threshold tuning."
              />
            )}
            <Stat
              id="stable"
              selected={selected === "stable"}
              href={explorerHref("stable-paths")}
              value={formatCount(consequence.summary.stablePaths)}
              label="Stable paths"
              hint="Changed often, never broke. Safe to refactor with confidence."
            />
          </div>
          <ExplainPanel
            selected={selected}
            ids={["lessons", "protected", "blindspots", "overguards", "stable"]}
          />
        </section>
      )}

      <TelemetryPanel repo={repositoryFullName || undefined} />

      {!hasRiskData && (
        <section className="border-border bg-surface/50 space-y-2 rounded-xl border border-dashed p-4">
          <h3 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            What this can't tell you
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

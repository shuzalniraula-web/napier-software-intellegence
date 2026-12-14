import { useEffect, useState } from "react";
import { Building2, Gauge, LineChart, ShieldCheck, Target, HelpCircle, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

/**
 * The Report tab: everything the company report used to answer, one click
 * from the workspace. Deliberately plain — what we know, how sure we are,
 * what the guard is worth, and what is still unanswered.
 */

type IndustryPrior = {
  bucket: { role: string; domain: string; kind: string };
  breakRatePercent: number | null;
  catchRatePercent: number | null;
  samples: number;
  outcomes: number;
  companies: number;
  headline: string;
  detail: string;
};

type VerdictRow = {
  ref: string;
  path: string | null;
  verdict: string;
  at: string;
  outcome: boolean | null;
  attribution: string;
};

type Report = {
  workspaceId: string;
  generatedAt: string;
  scorecard: {
    verifiedOutcomes: number;
    lessons: number;
    protectedPaths: number;
    blindSpots: number;
    overGuards: number;
    stablePaths: number;
    reviews: number;
  };
  calibration: {
    resolved: number;
    accuracy: number | null;
    gateRightPercent: number | null;
    flagged: number;
  };
  consequence: {
    lessons: Array<{
      id: string;
      repository: string;
      path: string | null;
      kind: string;
      title: string;
      lesson: string;
      confidence: number;
      reviews: number;
      resolved: number;
      breaks: number;
      caught: number;
      misses: number;
      breakRatePercent: number;
      calibration: {
        resolved: number;
        breaks: number;
        breakRatePercent: number | null;
        intervalPoints: number | null;
        gateRightPercent: number | null;
        accuracyPercent: number | null;
        misses: number;
        falseAlarms: number;
      } | null;
    }>;
  };
  attribution?: { exact: number; causal: number; repository: number };
  outstanding?: number;
  verdicts?: VerdictRow[];
  industry?: IndustryPrior[];
  industryAvailable?: boolean;
};

function Stat({ value, label, hint }: { value: string; label: string; hint: string }) {
  return (
    <div className="border-border bg-surface rounded-xl border px-4 py-3">
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      <p className="text-xs font-medium">{label}</p>
      <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{hint}</p>
    </div>
  );
}

export function WorkspaceReport({ workspaceId }: { workspaceId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/team/workspaces/${workspaceId}/consequence`)
      .then(async (response) => {
        const raw = await readJsonSafe(response);
        if (!response.ok) throw new Error(apiErrorMessage(raw, response.status));
        if (raw === null) throw new Error(apiErrorMessage(raw, response.status));
        return raw;
      })
      .then((data) => {
        if (!alive) return;
        setReport(data as Report);
        setError("");
      })
      .catch((cause) => {
        if (alive)
          setError(cause instanceof Error ? cause.message : "The report could not be loaded.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [workspaceId]);

  if (loading)
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <span className="glow-ring bg-primary size-1.5 rounded-full" /> Loading your company's
        measured record…
      </div>
    );

  if (error)
    return (
      <div className="border-border bg-surface rounded-xl border p-4 text-sm text-rose-400">
        {error}
      </div>
    );

  if (!report) return null;

  const calibration = report.calibration;
  const lessons = report.consequence?.lessons ?? [];
  const learned = lessons.filter((lesson) => lesson.kind !== "unproven");

  return (
    <div className="space-y-8 p-6">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-[10px] font-mono tracking-normal text-primary">
          <Building2 className="size-3" /> Company report
        </div>
        <h2 className="text-2xl font-bold tracking-tight">
          What your company knows, and how sure it is
        </h2>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">
          Every number here comes from a change Napier reviewed joined to the real CI outcome that
          followed it. Nothing is estimated. When the evidence is thin, this page says so.
        </p>
      </header>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Gauge className="size-4" /> How good is the guard, really?
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            value={
              calibration.resolved
                ? `${calibration.accuracy === null ? "—" : `${Math.round(calibration.accuracy * 100)}%`}`
                : "—"
            }
            label="Verdict accuracy"
            hint={`Right calls out of ${calibration.resolved || "no"} verified outcome(s). Measured, not claimed.`}
          />
          <Stat
            value={calibration.gateRightPercent === null ? "—" : `${calibration.gateRightPercent}%`}
            label="Right when it flagged"
            hint={`Of the ${calibration.flagged || 0} change(s) the guard blocked, how many really broke something.`}
          />
          <Stat
            value={report.scorecard.verifiedOutcomes ? `${report.scorecard.verifiedOutcomes}` : "0"}
            label="Verified outcomes"
            hint="Changes whose real CI result came back and was joined to the prediction."
          />
          <Stat
            value={`${report.scorecard.lessons}`}
            label="Lessons learned"
            hint="What the company now knows per path, from its own outcomes only."
          />
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Target className="size-4" /> Where the landmines are
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            value={`${report.scorecard.protectedPaths}`}
            label="Protected paths"
            hint="Changes here broke something more often than your baseline."
          />
          <Stat
            value={`${report.scorecard.blindSpots}`}
            label="Blind spots"
            hint="The guard said clear and something still broke. The expensive kind."
          />
          <Stat
            value={`${report.scorecard.overGuards}`}
            label="Over-guarded"
            hint="The guard cried wolf here and nothing broke. Noise to fix."
          />
          <Stat
            value={`${report.scorecard.stablePaths}`}
            label="Stable paths"
            hint="Changed often, never broke. Safe to move fast in."
          />
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <LineChart className="size-4" /> The calibrated record, path by path
        </h3>
        {learned.length ? (
          <ul className="space-y-2">
            {learned.slice(0, 12).map((lesson) => {
              const calibration = lesson.calibration;
              const rate = calibration?.breakRatePercent ?? lesson.breakRatePercent;
              const interval = calibration?.intervalPoints;
              return (
                <li
                  key={lesson.id}
                  className="border-border bg-surface rounded-xl border px-4 py-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="text-xs font-medium">
                      {lesson.path ?? "Whole repository"} · {lesson.repository}
                    </span>
                    <span className="text-muted-foreground font-mono text-[11px]">
                      breaks {rate}%
                      {interval === null || interval === undefined ? "" : ` ±${interval}`} ·{" "}
                      {lesson.breaks}/{lesson.resolved}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    {lesson.lesson}
                  </p>
                  {calibration?.gateRightPercent !== null &&
                    calibration?.gateRightPercent !== undefined && (
                      <p className="text-muted-foreground mt-1 text-[11px]">
                        The guard was right {calibration.gateRightPercent}% of the changes it
                        flagged here{" "}
                        {calibration.falseAlarms
                          ? `(${calibration.falseAlarms} false alarm(s))`
                          : ""}
                        .
                      </p>
                    )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            No path has a verified outcome yet. The first CI result after a reviewed change fills
            this in — and from then on the number is yours, not a guess.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Link2 className="size-4" /> How we know it
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat
            value={`${report.attribution?.causal ?? 0}`}
            label="Causally linked"
            hint="Outcomes whose changed files actually touched the reviewed path — the strongest evidence."
          />
          <Stat
            value={`${report.attribution?.exact ?? 0}`}
            label="Same change, exactly"
            hint="Matched by the same commit reference: the cleanest possible proof."
          />
          <Stat
            value={`${report.attribution?.repository ?? 0}`}
            label="Time-matched only"
            hint="An outcome in the same repository inside the window — weaker, and counted as such."
          />
        </div>
        {report.outstanding ? (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <HelpCircle className="size-3.5 shrink-0" />
            {report.outstanding} change(s) proposed through the gate have no recorded CI outcome yet
            — those predictions are open questions, not answers.
          </p>
        ) : null}
      </section>

      {report.verdicts?.length ? (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Gauge className="size-4" /> Every gate verdict, and what really happened
          </h3>
          <ul className="border-border divide-border bg-surface divide-y overflow-hidden rounded-xl border">
            {report.verdicts.map((verdict) => (
              <li
                key={`${verdict.ref}-${verdict.at}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5"
              >
                <code className="font-mono text-[11px]">{verdict.ref}</code>
                <span className="text-muted-foreground truncate text-[11px]">
                  {verdict.path ?? "whole repository"}
                </span>
                <span
                  className={cn(
                    "text-[11px] font-semibold",
                    verdict.outcome === true
                      ? "text-rose-500"
                      : verdict.outcome === false
                        ? "text-emerald-500"
                        : "text-muted-foreground",
                  )}
                >
                  {verdict.outcome === null
                    ? "awaiting outcome"
                    : verdict.outcome
                      ? "broke"
                      : "held"}
                </span>
                <span className="text-muted-foreground ml-auto font-mono text-[10px]">
                  guard said {verdict.verdict} · {verdict.attribution}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.industryAvailable && report.industry?.length ? (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Building2 className="size-4" /> What the industry says next to it
          </h3>
          <p className="text-muted-foreground max-w-2xl text-xs leading-relaxed">
            Anonymised benchmarks across every Napier company, published only when enough companies
            contribute that no single one can be identified. Your own evidence always wins; this is
            the context a fresh repository starts from.
          </p>
          <ul className="space-y-2">
            {report.industry.map((prior) => (
              <li
                key={`${prior.bucket.role}-${prior.bucket.domain}-${prior.bucket.kind}`}
                className="border-border bg-surface rounded-xl border px-4 py-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="text-xs font-medium">
                    {prior.bucket.domain === "other"
                      ? prior.bucket.role
                      : `${prior.bucket.role} · ${prior.bucket.domain}`}
                  </span>
                  <span className="text-muted-foreground font-mono text-[11px]">
                    {prior.breakRatePercent === null ? "—" : `${prior.breakRatePercent}%`} ·{" "}
                    {prior.companies} companies · {prior.outcomes} outcomes
                  </span>
                </div>
                <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                  {prior.detail}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
    </div>
  );
}

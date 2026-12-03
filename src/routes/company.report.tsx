import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";

type Slo = {
  samples: number;
  p95Ms: number | null;
  availability: number | null;
  errorRate: number | null;
  budget: string;
};
type Metering = { metric: string; quantity: number; unit: string }[];
type Billing = {
  lines: Array<{ metric: string; quantity: number; amount: number }>;
  subtotal: number;
  evidence: { coverage: string; valueRatio: number | null };
};
type Infrastructure = {
  services: Record<string, { status: string; backend: string }>;
  tables: Record<string, boolean>;
};
type Report = {
  generatedAt: string;
  headline: string;
  repositories: number;
  workspaces: Array<{
    id: string;
    name: string;
    repositories: number;
    guard: number;
    inherited: boolean;
  }>;
  policy: { maxRiskScore: number; protectedPaths: string[] };
  metrics: {
    source: string;
    reviews: number;
    outcomes: number;
    breaks: number;
    events: number;
  } | null;
  evaluation: {
    coverage: "measured" | "insufficient";
    score: number | null;
    changesReviewed: number;
    accuracy: number | null;
    risksCaught: number;
    creditsSaved: number;
    medianTimeToRiskMs: number | null;
    resolved: number;
    breaks: number;
    operations: {
      consulted: {
        pushes: number;
        consulted: number;
        value: number | null;
        coverage: "measured" | "insufficient";
      };
      guard: {
        resolved: number;
        correct: number;
        value: number | null;
        coverage: "measured" | "insufficient";
      };
      memory: {
        withMemory: { resolved: number; breaks: number; breakRate: number | null };
        withoutMemory: { resolved: number; breaks: number; breakRate: number | null };
        value: number | null;
        coverage: "measured" | "insufficient";
      };
      loop: {
        outcomes: number;
        retuned: number;
        inherited: number;
        lastOutcomeAt: string | null;
        lastRetunedAt: string | null;
        lastInheritedAt: string | null;
      };
    } | null;
  } | null;
  operationHeadline: string | null;
  consequence?: {
    summary: {
      lessons: number;
      learned: number;
      protectedPaths: number;
      blindSpots: number;
      overGuards: number;
      stablePaths: number;
      averageConfidence: number;
      reviewsExplained: number;
      outcomesExplained: number;
    };
    topLessons: Array<{
      repository: string;
      path: string | null;
      kind: string;
      title: string;
      lesson: string;
      confidence: number;
      breaks: number;
      resolved: number;
      caught: number;
      misses: number;
      lastAt: string;
    }>;
  };
};

export const Route = createFileRoute("/company/report")({
  component: ReportPage,
});

function ReportPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [copied, setCopied] = useState(false);
  const [slo, setSlo] = useState<Slo | null>(null);
  const [metering, setMetering] = useState<Metering>([]);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [infrastructure, setInfrastructure] = useState<Infrastructure | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/company/report")
      .then((response) => (response.ok ? (response.json() as Promise<Report>) : null))
      .then((data) => active && setReport(data))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const workspaceId = report?.workspaces[0]?.id;
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    const base = `/api/team/workspaces/${encodeURIComponent(workspaceId)}`;
    fetch(`${base}/slo`)
      .then((response) => (response.ok ? (response.json() as Promise<Slo>) : null))
      .then((data) => active && setSlo(data))
      .catch(() => undefined);
    fetch(`${base}/metering`)
      .then((response) =>
        response.ok ? ((response.json() as Promise<{ totals: Metering }>).then((d) => d.totals)) : null,
      )
      .then((data) => active && setMetering(data ?? []))
      .catch(() => undefined);
    fetch(`${base}/billing`)
      .then((response) => (response.ok ? (response.json() as Promise<Billing>) : null))
      .then((data) => active && setBilling(data))
      .catch(() => undefined);
    fetch("/api/company/infrastructure")
      .then((response) => (response.ok ? (response.json() as Promise<Infrastructure>) : null))
      .then((data) => active && setInfrastructure(data))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const copy = async () => {
    if (!report) return;
    const text = [
      "Nykst — how it is doing for your company",
      report.headline,
      `Generated ${new Date(report.generatedAt).toLocaleString()}`,
      `Workspaces: ${report.workspaces.length} · repositories: ${report.repositories}`,
      `Company guard: ${report.policy.maxRiskScore} · protected paths: ${report.policy.protectedPaths.length}`,
      report.evaluation
        ? `Checked changes: ${report.evaluation.changesReviewed}. Right ${report.evaluation.accuracy ?? "—"}% of the time. Risks caught: ${report.evaluation.risksCaught}.`
        : "No evaluation data.",
      report.metrics
        ? `Signals via ${report.metrics.source} · ${report.metrics.events} events · ${report.metrics.outcomes} outcomes · ${report.metrics.breaks} breaks`
        : "No signal metrics.",
      report.operationHeadline ?? "Nothing measured yet.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main className="bg-background min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="text-primary font-mono text-[10px] tracking-[0.2em] uppercase">Nykst</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">
              Is Nykst working for your company?
            </h1>
          </div>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => void copy()}
              className="border-border bg-surface rounded-lg border px-3 py-2 text-xs"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <Link
              to="/company"
              className="border-border bg-surface rounded-lg border px-3 py-2 text-xs"
            >
              Back
            </Link>
          </div>
        </div>

        {!report ? (
          <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Building report…
          </div>
        ) : (
          <>
            <section className="border-border bg-card/60 rounded-2xl border p-5">
              <p className="text-sm font-medium">{report.headline}</p>
              <p className="text-muted-foreground mt-1 text-[10px]">
                Generated {new Date(report.generatedAt).toLocaleString()}
              </p>
            </section>

            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Workspaces", report.workspaces.length],
                ["Repositories", report.repositories],
                ["Guard", report.policy.maxRiskScore],
                ["Protected paths", report.policy.protectedPaths.length],
              ].map(([label, value]) => (
                <div key={String(label)} className="border-border bg-card/60 rounded-xl border p-3">
                  <p className="font-mono text-lg font-semibold">{String(value)}</p>
                  <p className="text-muted-foreground text-[10px]">{label}</p>
                </div>
              ))}
            </section>

            {report.evaluation && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <h2 className="text-sm font-semibold">What it caught</h2>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <span><strong className="font-mono">{report.evaluation.changesReviewed}</strong> checked</span>
                  <span><strong className="font-mono">{report.evaluation.accuracy === null ? "—" : `${report.evaluation.accuracy}%`}</strong> right</span>
                  <span><strong className="font-mono">{report.evaluation.risksCaught}</strong> caught</span>
                  <span><strong className="font-mono">{report.evaluation.creditsSaved}</strong> calls saved</span>
                </div>
              </section>
            )}

            {report.evaluation?.operations && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="text-sm font-semibold">Is Nykst working?</h2>
                  <p className="text-muted-foreground text-[10px]">Last 30 days</p>
                </div>
                <p className="text-foreground/90 mt-2 text-[13px] leading-relaxed">
                  {report.operationHeadline}
                </p>

                <div className="mt-5 space-y-4">
                  <div className="flex items-baseline gap-4">
                    <p className="w-24 shrink-0 text-[11px] text-muted-foreground">
                      Do agents check?
                    </p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {report.evaluation.operations.consulted.value === null
                        ? "—"
                        : `${report.evaluation.operations.consulted.value}%`}
                    </p>
                    <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-foreground/80">
                      {report.evaluation.operations.consulted.coverage === "measured"
                        ? `${report.evaluation.operations.consulted.consulted} of ${report.evaluation.operations.consulted.pushes} real changes were checked with Nykst first.`
                        : "No changes have landed yet. Connect GitHub and this number appears."}
                    </p>
                  </div>

                  <div className="flex items-baseline gap-4">
                    <p className="w-24 shrink-0 text-[11px] text-muted-foreground">
                      Is the guard right?
                    </p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {report.evaluation.operations.guard.value === null
                        ? "—"
                        : `${report.evaluation.operations.guard.value}%`}
                    </p>
                    <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-foreground/80">
                      {report.evaluation.operations.guard.coverage === "measured"
                        ? `Right ${report.evaluation.operations.guard.correct} times out of ${report.evaluation.operations.guard.resolved}, judged against what CI actually did.`
                        : "CI has not reported on enough changes yet."}
                    </p>
                  </div>

                  <div className="flex items-baseline gap-4">
                    <p className="w-24 shrink-0 text-[11px] text-muted-foreground">
                      Does memory help?
                    </p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {report.evaluation.operations.memory.value === null
                        ? "—"
                        : `${report.evaluation.operations.memory.value > 0 ? "−" : "+"}${Math.abs(report.evaluation.operations.memory.value)} pts`}
                    </p>
                    <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-foreground/80">
                      {report.evaluation.operations.memory.coverage === "measured"
                        ? `Paths Nykst learned from broke ${report.evaluation.operations.memory.withMemory.breakRate}% of the time. Ones it never learned broke ${report.evaluation.operations.memory.withoutMemory.breakRate}%.`
                        : "Not enough history on both sides to compare yet."}
                    </p>
                  </div>
                </div>

                <p className="text-muted-foreground mt-5 border-t border-border pt-4 text-[11px]">
                  {report.evaluation.operations.loop.outcomes === 0
                    ? "The loop has not run yet: no CI outcome has arrived."
                    : `The loop ran ${report.evaluation.operations.loop.outcomes} outcome(s) · guard retuned ${report.evaluation.operations.loop.retuned} time(s) · ${report.evaluation.operations.loop.inherited} lesson(s) inherited by agents.`}
                </p>
              </section>
            )}

            {report.consequence && report.consequence.summary.learned > 0 && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <h2 className="text-sm font-semibold">Consequence memory</h2>
                <p className="text-muted-foreground mt-1 text-xs">
                  What the company already paid for. Every lesson below came from a reviewed change
                  and an observed CI or deploy outcome.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <span>
                    <strong className="font-mono">{report.consequence.summary.learned}</strong>{" "}
                    learned lessons
                  </span>
                  <span>
                    <strong className="font-mono">
                      {report.consequence.summary.protectedPaths}
                    </strong>{" "}
                    protected paths
                  </span>
                  <span>
                    <strong className="font-mono">
                      {report.consequence.summary.blindSpots}
                    </strong>{" "}
                    blind spots
                  </span>
                  <span>
                    <strong className="font-mono">
                      {Math.round(report.consequence.summary.averageConfidence * 100)}%
                    </strong>{" "}
                    avg confidence
                  </span>
                </div>
                {report.consequence.topLessons.length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {report.consequence.topLessons.map((lesson) => (
                      <li key={`${lesson.repository}-${lesson.path ?? "-"}`} className="text-xs">
                        <span className="text-foreground font-medium">{lesson.title}</span>
                        <span className="text-muted-foreground"> · {lesson.lesson}</span>
                        <span className="text-muted-foreground font-mono">
                          {" "}
                          · {Math.round(lesson.confidence * 100)}% confidence
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {(slo || metering.length > 0) && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <h2 className="text-sm font-semibold">Service level</h2>
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  <span>
                    <strong className="font-mono">
                      {slo?.p95Ms === null || slo?.p95Ms === undefined ? "—" : `${slo.p95Ms}ms`}
                    </strong>{" "}
                    p95
                  </span>
                  <span>
                    <strong className="font-mono">
                      {slo?.availability === null || slo?.availability === undefined
                        ? "—"
                        : `${Math.round(slo.availability * 100)}%`}
                    </strong>{" "}
                    availability
                  </span>
                  <span>
                    <strong className="font-mono">{slo?.budget ?? "no data"}</strong> budget
                  </span>
                  {metering.slice(0, 4).map((item) => (
                    <span key={item.metric}>
                      <strong className="font-mono">{item.quantity}</strong> {item.metric}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {(billing || infrastructure) && (
              <section className="border-border bg-card/60 rounded-2xl border p-5">
                <h2 className="text-sm font-semibold">Infrastructure &amp; allocation</h2>
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  {infrastructure &&
                    Object.entries(infrastructure.services).map(([name, service]) => (
                      <span key={name}>
                        <strong className="font-mono">{service.status}</strong> {name} ·{" "}
                        {service.backend}
                      </span>
                    ))}
                  {billing && (
                    <>
                      <span>
                        <strong className="font-mono">${billing.subtotal.toFixed(4)}</strong> allocated
                      </span>
                      <span>
                        <strong className="font-mono">
                          {billing.evidence.valueRatio === null ? "—" : `${billing.evidence.valueRatio}x`}
                        </strong>{" "}
                        value ratio
                      </span>
                    </>
                  )}
                </div>
                <p className="text-muted-foreground mt-2 text-[10px]">
                  Allocation only — Nykst does not charge or collect payments.
                </p>
              </section>
            )}

            <section className="border-border bg-card/60 rounded-2xl border p-5">
              <h2 className="text-sm font-semibold">Workspaces</h2>
              <div className="mt-3 space-y-2">
                {report.workspaces.map((workspace) => (
                  <div key={workspace.id} className="border-border bg-background/60 flex flex-wrap gap-2 rounded-lg border p-2.5 text-[11px]">
                    <span className="font-medium">{workspace.name}</span>
                    <span className="text-muted-foreground">{workspace.repositories} repos · guard {workspace.guard}</span>
                    <span className="text-muted-foreground ml-auto">{workspace.inherited ? "inherited" : "overridden"}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

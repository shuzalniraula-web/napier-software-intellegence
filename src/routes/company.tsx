import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import type { WorkspacePolicy } from "@/lib/workspace-policy";

type WorkspaceItem = {
  id: string;
  name: string;
  repositories: string[];
  policy: WorkspacePolicy;
  inherited: boolean;
};
type Evaluation = {
  windowDays: number;
  events: number;
  changesReviewed: number;
  outcomes: number;
  resolved: number;
  accuracy: number | null;
  breaks: number;
  risksCaught: number;
  medianTimeToRiskMs: number | null;
  creditsSaved: number;
  runsMeasured: number;
  coverage: "measured" | "insufficient";
  score: number | null;
};
type Metrics = {
  source: "clickhouse" | "supabase";
  reviews: number;
  outcomes: number;
  breaks: number;
  events: number;
  generatedAt: string;
};
type CompanyGraph = {
  owner: string;
  workspaces: WorkspaceItem[];
  companyPolicy: WorkspacePolicy;
  repositories: string[];
};

export const Route = createFileRoute("/company")({
  component: CompanyPage,
});

function CompanyPage() {
  const [graph, setGraph] = useState<CompanyGraph | null>(null);
  const [budget, setBudget] = useState(60);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [unauthorised, setUnauthorised] = useState(false);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);

  useEffect(() => {
    let active = true;
    // A screen must never spin forever: after 10s, show the starting point.
    const guard = window.setTimeout(() => {
      if (active) setUnauthorised(true);
    }, 10_000);
    fetch("/api/company/graph")
      .then((response) => {
        // A first-time visitor has no company yet. That is a starting point,
        // not a loading state that never ends.
        if (response.status === 401) {
          if (active) setUnauthorised(true);
          return null;
        }
        return response.ok ? (response.json() as Promise<CompanyGraph>) : null;
      })
      .then((data) => {
        if (!active || !data) return;
        setGraph(data);
        setBudget(data.companyPolicy.maxRiskScore);
      })
      .catch(() => active && setError("Could not load the company graph."))
      .finally(() => {
        window.clearTimeout(guard);
      });
    fetch("/api/company/metrics")
      .then((response) => (response.ok ? (response.json() as Promise<Metrics>) : null))
      .then((data) => active && setMetrics(data))
      .catch(() => undefined);
    fetch("/api/company/evaluation")
      .then((response) => (response.ok ? (response.json() as Promise<Evaluation>) : null))
      .then((data) => active && setEvaluation(data))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    setSaved(false);
    setError("");
    try {
      const response = await fetch("/api/company/policy", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...graph?.companyPolicy, maxRiskScore: budget }),
      });
      if (!response.ok) throw new Error("Apply 20261128020000_company_graph.sql to save.");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save company policy.");
    }
  };

  return (
    <main className="bg-background min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div>
          <p className="text-primary font-mono text-[10px] tracking-[0.2em] uppercase">One company</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Company graph</h1>
          <p className="text-muted-foreground mt-1 text-xs">
            Every workspace, repository and inherited guard in one place.
          </p>
          <Link
            to="/company/report"
            className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 mt-3 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] font-semibold"
          >
            Open EEV report →
          </Link>
        </div>

        <section className="border-border bg-card/60 rounded-2xl border p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold">Company risk budget</span>
            <input
              type="number"
              min={0}
              max={100}
              value={budget}
              onChange={(event) => setBudget(Number(event.target.value))}
              className="border-border bg-background w-24 rounded-lg border px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void save()}
              className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              Save
            </button>
            {saved && <span className="text-emerald-500 text-xs">Saved and inherited.</span>}
            {error && <span className="text-destructive text-xs">{error}</span>}
          </div>
          <p className="text-muted-foreground mt-2 text-[10px]">
            Workspaces without their own policy inherit this budget automatically.
          </p>
        </section>

        {metrics && (
          <section className="border-border bg-card/60 rounded-2xl border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">Company signal</span>
              <span className="text-muted-foreground text-[10px]">via {metrics.source} · last 30 days</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
              <span><strong className="font-mono">{metrics.reviews}</strong> reviews</span>
              <span><strong className="font-mono">{metrics.outcomes}</strong> outcomes</span>
              <span><strong className="font-mono">{metrics.breaks}</strong> breaks</span>
              <span><strong className="font-mono">{metrics.events}</strong> events</span>
            </div>
          </section>
        )}

        {evaluation && (
          <section className="border-border bg-card/60 rounded-2xl border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">EEV evaluation</span>
              <span className="text-muted-foreground text-[10px]">
                {evaluation.windowDays} days · {evaluation.coverage}
                {evaluation.score !== null ? ` · score ${evaluation.score}/100` : ""}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <span><strong className="font-mono">{evaluation.changesReviewed}</strong> reviews</span>
              <span><strong className="font-mono">{evaluation.accuracy === null ? "—" : `${evaluation.accuracy}%`}</strong> accuracy</span>
              <span><strong className="font-mono">{evaluation.risksCaught}</strong> risks caught</span>
              <span><strong className="font-mono">{evaluation.creditsSaved}</strong> calls saved</span>
            </div>
            <p className="text-muted-foreground mt-2 text-[10px]">
              {evaluation.medianTimeToRiskMs === null
                ? "No timed review yet."
                : `Median time to risk: ${Math.round(evaluation.medianTimeToRiskMs / 1000)}s`}
              {" · "}{evaluation.resolved} resolved outcomes · {evaluation.breaks} breaks observed
            </p>
          </section>
        )}

        {!graph ? (
          unauthorised ? (
            <section className="border-border bg-card/60 rounded-2xl border p-8 text-center">
              <p className="text-primary font-mono text-[10px] tracking-[0.24em] uppercase">
                One step away
              </p>
              <h2 className="mt-2 text-lg font-semibold">
                Connect GitHub to see your whole company here
              </h2>
              <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm leading-relaxed">
                Nykst shows every workspace, repository and guard in one place — and whether the
                guard is actually right. It needs read-only access to your code. No key, no
                install.
              </p>
              <a
                href="/api/integrations/github/start"
                className="bg-primary text-primary-foreground mt-5 inline-block rounded-lg px-4 py-2.5 text-sm font-semibold"
              >
                Connect GitHub →
              </a>
              <p className="text-muted-foreground mt-4 text-[11px]">
                Want to look around first?{" "}
                <a href="/graph?demo=1" className="text-primary underline underline-offset-4">
                  Explore a demo company
                </a>
              </p>
            </section>
          ) : (
            <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" /> Loading company graph…
            </div>
          )
        ) : (
          <div className="space-y-2">
            {graph.workspaces.map((workspace) => (
              <article key={workspace.id} className="border-border bg-card/60 rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">{workspace.name}</h2>
                  <span className="text-muted-foreground text-[10px]">
                    {workspace.repositories.length} repos · guard {workspace.policy.maxRiskScore}
                    {workspace.inherited ? " · inherited" : " · overridden"}
                  </span>
                  <Link
                    to="/team/$workspaceId"
                    params={{ workspaceId: workspace.id }}
                    search={{ workspaceId: undefined }}
                    className="text-primary ml-auto text-[11px]"
                  >
                    Open workspace →
                  </Link>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {workspace.repositories.slice(0, 10).map((repo) => (
                    <span key={repo} className="border-border bg-background/60 rounded border px-1.5 py-0.5 font-mono text-[9px]">
                      {repo}
                    </span>
                  ))}
                </div>
              </article>
            ))}
            {!graph.workspaces.length && (
              <p className="text-muted-foreground text-sm">Create a Team Workspace to begin.</p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

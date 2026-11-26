import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

type ActivationData = {
  totalEvents: number;
  uniqueSessions: number;
  funnel: { event: string; count: number; sessions: number }[];
  medianTimeToRiskMs: number | null;
  ledger?: {
    recorded: number;
    resolved: number;
    correct: number;
    accuracy: number | null;
    breaks: number;
  };
  ledgerRecords?: { at: string; verdict: string; repository: string; actual: string }[];
  recent: { event: string; session: string; path: string | null; props: Record<string, unknown>; at: string }[];
};

export const Route = createFileRoute("/admin/activation")({
  component: ActivationPage,
});

function ActivationPage() {
  const [data, setData] = useState<ActivationData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void fetch("/api/admin/activation")
      .then(async (response) => {
        const body = (await response.json()) as ActivationData & { error?: string };
        if (!response.ok) throw new Error(body.error ?? "Not authorized.");
        return body;
      })
      .then(setData)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Unavailable"));
  }, []);

  return (
    <main className="bg-background text-foreground min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="text-muted-foreground text-xs hover:text-foreground">
          ← Back to Nykst
        </Link>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Activation</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Private funnel view — last 30 days. Connect GitHub as the admin account to see it.
        </p>
        {error && <p className="mt-8 text-sm text-[var(--primary)]">{error}</p>}
        {data && (
          <div className="mt-8 space-y-6">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="border-border bg-card rounded-xl border p-4">
                <p className="text-muted-foreground text-[10px] uppercase tracking-widest">Events</p>
                <p className="mt-1 text-2xl font-semibold">{data.totalEvents}</p>
              </div>
              <div className="border-border bg-card rounded-xl border p-4">
                <p className="text-muted-foreground text-[10px] uppercase tracking-widest">Sessions</p>
                <p className="mt-1 text-2xl font-semibold">{data.uniqueSessions}</p>
              </div>
              <div className="border-border bg-card rounded-xl border p-4">
                <p className="text-muted-foreground text-[10px] uppercase tracking-widest">
                  Median time to caught risk
                </p>
                <p className="mt-1 text-2xl font-semibold">
                  {data.medianTimeToRiskMs === null
                    ? "—"
                    : `${Math.round(data.medianTimeToRiskMs / 1000)}s`}
                </p>
              </div>
            </div>
            {data.ledger && (
              <section className="border-border bg-card rounded-xl border p-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold">Consequence ledger</h2>
                  <span className="text-muted-foreground text-[11px]">
                    {data.ledger.recorded} prediction(s) · {data.ledger.resolved} outcome(s) ·{" "}
                    {data.ledger.accuracy === null ? "—" : `${data.ledger.accuracy}% accurate`}
                  </span>
                </div>
                <p className="text-muted-foreground mt-1 text-[11px]">
                  Predicted risk is matched with the first GitHub signal for the same repository in
                  the following 72 hours. {data.ledger.breaks} confirmed break(s).
                </p>
                {data.ledgerRecords && data.ledgerRecords.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {data.ledgerRecords.map((record, index) => (
                      <div
                        key={`${record.at}-${index}`}
                        className="flex flex-wrap gap-2 border-t border-border pt-1.5 text-[11px] first:border-0 first:pt-0"
                      >
                        <span className="font-mono">{record.verdict}</span>
                        <span className="text-muted-foreground">{record.repository}</span>
                        <span className="text-muted-foreground ml-auto">actual: {record.actual}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
            <section className="border-border bg-card rounded-xl border p-4">
              <h2 className="text-sm font-semibold">Funnel</h2>
              <div className="mt-3 space-y-2">
                {data.funnel.map((step) => (
                  <div key={step.event} className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono">{step.event}</span>
                    <span className="text-muted-foreground">
                      {step.count} events · {step.sessions} sessions
                    </span>
                  </div>
                ))}
              </div>
            </section>
            <section className="border-border bg-card rounded-xl border p-4">
              <h2 className="text-sm font-semibold">Recent events</h2>
              <div className="mt-3 space-y-2">
                {data.recent.length === 0 && (
                  <p className="text-muted-foreground text-xs">No events yet.</p>
                )}
                {data.recent.map((event, index) => (
                  <div key={`${event.at}-${index}`} className="flex flex-wrap gap-2 text-[11px]">
                    <span className="font-mono">{event.event}</span>
                    <span className="text-muted-foreground">{event.session}</span>
                    <span className="text-muted-foreground">{event.path}</span>
                    <span className="text-muted-foreground ml-auto">{event.at}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

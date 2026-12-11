import { useEffect, useState } from "react";
import { Activity, Brain, LoaderCircle, ShieldAlert, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Napier's own failure patterns, visible the moment you open the healer.
 *
 * The point is blunt: if the product cannot show you what it has learned about
 * its own changes, it has no business telling another team it can. This reads
 * two real stores — the self-health ledger and the self-healing fix memory —
 * and prints exactly what is recorded. Nothing is invented when a store is
 * empty; the empty state is the finding.
 */

type Health = {
  success?: boolean;
  healthTrend?: {
    safetyRate?: string;
    improvement?: string | null;
    improvementBasis?: string;
    totalResolved?: number;
    totalBreaks?: number;
    lessonsNow?: number;
    degradationAlert?: boolean;
    ledgerWindow?: { recentEntries?: number; recentBreaks?: number; recentResolved?: number };
  };
  vulnerabilityPosture?: { score?: number; grade?: string };
  analyzedAt?: string;
};

type Remembered = {
  id: string;
  title: string;
  lesson: string;
  path: string | null;
  confidence: number;
  lastAt: string;
  fix?: {
    filePath: string;
    changedLines: number;
    provider: string | null;
    reuseCount: number;
    origin: string;
  };
};

type Recall = {
  success?: boolean;
  rememberedCount?: number;
  previouslyFound?: Remembered[];
  memoryUnavailable?: string;
  message?: string;
};

export function SelfFailurePatterns() {
  const [health, setHealth] = useState<Health | null>(null);
  const [recall, setRecall] = useState<Recall | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([
      fetch("/api/self/health").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/self/bugs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ recall: true }),
      }).then((r) => (r.ok ? r.json() : null)),
    ]).then(([h, r]) => {
      if (!alive) return;
      if (h.status === "fulfilled" && h.value) setHealth(h.value as Health);
      if (r.status === "fulfilled" && r.value) setRecall(r.value as Recall);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const trend = health?.healthTrend;
  const patterns = recall?.previouslyFound ?? [];

  return (
    <section className="border-border bg-card/50 rounded-xl border p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <ShieldAlert className="text-primary size-4" />
        <h2 className="text-sm font-semibold">What Napier has learned about itself</h2>
      </div>
      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
        Read straight from Napier's own consequence ledger and fix memory. This is the same evidence
        the product promises to show you for your code — shown for itself first.
      </p>

      {loading ? (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-[11px]">
          <LoaderCircle className="size-3.5 animate-spin" /> Reading its own history…
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric
              label="Break rate"
              value={trend?.safetyRate ?? "—"}
              {...(trend?.degradationAlert ? { tone: "text-rose-400" } : {})}
            />
            <Metric label="Breaks" value={trend?.totalBreaks ?? 0} />
            <Metric label="Resolved" value={trend?.totalResolved ?? 0} />
            <Metric label="Lessons" value={trend?.lessonsNow ?? 0} />
          </div>

          {trend?.improvementBasis && (
            <p className="text-muted-foreground mt-2 text-[10px]">
              Trend: {trend.improvement ?? "not enough data"} · {trend.improvementBasis}
            </p>
          )}
          {trend?.ledgerWindow && (
            <p className="text-muted-foreground mt-1 text-[10px]">
              Last 7 days: {trend.ledgerWindow.recentEntries ?? 0} entry(ies) ·{" "}
              {trend.ledgerWindow.recentBreaks ?? 0} break(s) · {trend.ledgerWindow.recentResolved ?? 0} resolved
            </p>
          )}

          <div className="mt-4 border-t border-border pt-4">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold">
              <Brain className="size-3.5" /> Failure patterns remembered
              <span className="text-muted-foreground font-normal">({patterns.length})</span>
            </p>
            {patterns.length ? (
              <ul className="mt-2 space-y-2">
                {patterns.slice(0, 10).map((pattern) => (
                  <li key={pattern.id} className="border-border/70 bg-background/40 rounded-lg border p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium">{pattern.title}</span>
                      {pattern.fix && (
                        <span className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[9px] text-violet-300">
                          <Wrench className="mr-1 inline size-2.5" />
                          fixed via {pattern.fix.origin} · reused {pattern.fix.reuseCount}×
                        </span>
                      )}
                      <span className="text-muted-foreground ml-auto font-mono text-[9px]">
                        {pattern.path ?? "no path"}
                      </span>
                    </div>
                    <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">{pattern.lesson}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground mt-2 text-[11px]">
                {recall?.memoryUnavailable ??
                  recall?.message ??
                  "No failure pattern has been remembered yet. Run a heal to record one."}
              </p>
            )}
          </div>

          {health && !health.success && (
            <p className="text-muted-foreground mt-3 text-[10px]">
              Self-health could not be fully read; the figures above are what was available.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Metric({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div>
      <p className={cn("font-display text-xl font-semibold", tone)}>{value}</p>
      <p className="text-muted-foreground text-[10px] uppercase">{label}</p>
    </div>
  );
}

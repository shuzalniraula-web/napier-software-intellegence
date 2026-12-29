import { useEffect, useState } from "react";
import { Activity, ArrowRight, TriangleAlert } from "lucide-react";
import type { TelemetrySnapshot } from "@/lib/observability";
import { cn } from "@/lib/utils";

/**
 * Live telemetry (OpenTelemetry → ClickHouse) summary used by the
 * single-repo Scorecard, the team Report, and the team Issues view.
 * Self-fetching from /api/observability/live. Every state is explicit:
 * not configured, configured-but-no-spans, query failed, or real data —
 * never estimated numbers.
 */
export function TelemetryPanel({
  repo,
  compact = false,
}: {
  /** owner/name for single-repo views; omitted = tenant-wide (team). */
  repo?: string;
  /** Issues-only strip for list surfaces (team Issues header). */
  compact?: boolean;
}) {
  const [data, setData] = useState<TelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const qs = repo ? `?repo=${encodeURIComponent(repo)}` : "";
    fetch(`/api/observability/live${qs}`)
      .then((r) => r.json())
      .then((body) => {
        if (!alive) return;
        setData(body as TelemetrySnapshot);
      })
      .catch(() => {
        if (alive)
          setData({
            configured: true,
            available: false,
            error: "The telemetry request failed.",
            windowHours: 24,
            generatedAt: new Date().toISOString(),
            services: [],
            edges: [],
            issues: [],
          });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [repo]);

  const shell = (children: React.ReactNode) => (
    <section className="border-border bg-surface/50 space-y-3 rounded-xl border p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Activity className="size-4" /> Live telemetry
        <span className="text-muted-foreground text-[11px] font-normal">OpenTelemetry → ClickHouse</span>
      </h3>
      {children}
    </section>
  );

  if (loading)
    return shell(<p className="text-muted-foreground text-xs">Reading live spans…</p>);

  if (!data?.configured)
    return shell(
      <p className="text-muted-foreground text-xs leading-relaxed">
        Not configured on this deployment: set <code className="font-mono">CLICKHOUSE_URL</code> and
        send spans to the ingestion gateway (<code className="font-mono">/v1/traces</code>). See{" "}
        <code className="font-mono">observability/README.md</code> for the collector quickstart.
        Static analysis above is unaffected.
      </p>,
    );

  if (!data.available)
    return shell(
      <p className="text-xs leading-relaxed text-rose-300">
        ClickHouse is configured but the query failed: {data.error ?? "unknown error"}. Telemetry
        numbers are hidden rather than guessed.
      </p>,
    );

  if (!data.services.length && !data.issues.length)
    return shell(
      <p className="text-muted-foreground text-xs leading-relaxed">
        Configured, but no spans arrived in the last {data.windowHours}h
        {repo ? ` for ${repo}` : ""}. Point your OTel collector at the gateway (see{" "}
        <code className="font-mono">observability/collector/otel-collector-config.yaml</code>) and
        live services, edges and issues appear here automatically.
      </p>,
    );

  const pct = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

  return shell(
    <>
      <p className="text-muted-foreground text-[11px]">
        Source: {data.source === "supabase" ? "Supabase Postgres" : "ClickHouse"} · last {data.windowHours}h · generated{" "}
        {new Date(data.generatedAt).toLocaleTimeString()} · edges via{" "}
        {data.edgesSource === "span-join" ? "span join (MV backfill pending)" : "materialized view"}
      </p>

      {data.issues.length > 0 && (
        <ul className="space-y-2">
          {data.issues.map((issue) => (
            <li
              key={issue.id}
              className="border-rose-500/25 bg-rose-500/[0.04] rounded-lg border px-3 py-2"
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <TriangleAlert className="text-rose-400 size-3.5 shrink-0 self-center" />
                <span className="text-xs font-medium">{issue.title}</span>
                <span
                  className={cn(
                    "ml-auto rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase",
                    /critical|high/i.test(issue.severity)
                      ? "bg-rose-500/15 text-rose-300"
                      : "bg-amber-500/15 text-amber-300",
                  )}
                >
                  {issue.severity}
                </span>
              </div>
              <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{issue.evidence}</p>
            </li>
          ))}
        </ul>
      )}

      {!compact && data.services.length > 0 && (
        <div className="space-y-1.5">
          {data.services.slice(0, 8).map((s) => (
            <div
              key={s.service}
              className="border-border/60 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg border px-3 py-1.5 text-[11px]"
            >
              <span className="font-medium">{s.service}</span>
              <span className="text-muted-foreground">
                {s.requests.toLocaleString()} spans · errors {pct(s.errorRate)} · p95{" "}
                {Math.round(s.p95Ms)}ms
              </span>
              <span className="text-muted-foreground ml-auto">
                last {s.lastSeen ? new Date(s.lastSeen).toLocaleTimeString() : "—"}
              </span>
            </div>
          ))}
        </div>
      )}

      {!compact && data.edges.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
            Live dependency edges
          </p>
          {data.edges.slice(0, 8).map((e) => (
            <div
              key={`${e.source}->${e.target}-${e.protocol}-${e.endpoint}`}
              className="border-border/60 flex flex-wrap items-center gap-x-2 rounded-lg border px-3 py-1.5 text-[11px]"
            >
              <span className="font-medium">{e.source}</span>
              <ArrowRight className="text-muted-foreground size-3" />
              <span className="font-medium">{e.target}</span>
              <span className="text-muted-foreground">
                {e.protocol} {e.endpoint} · {e.requests.toLocaleString()} calls · {pct(e.errorRate)}{" "}
                errors
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Copy, Download, Send } from "lucide-react";
import {
  decodeCursor,
  METRIC_IDS,
  METRIC_META,
  isMetricId,
  type MetricId,
} from "@/lib/scorecard-explorer";
import { cn } from "@/lib/utils";

/**
 * Dedicated full-page Causal Artifact Explorer for one Scorecard metric
 * (or one path). Bookmarkable/shareable route, tenant-scoped API behind
 * it, cursor pagination, redacted raw evidence, CSV/JSON export, and a
 * Send-to-Co Work action. Replaces the old inline drawer explanations.
 */

type InspectResponse = {
  repository: string;
  metric: string;
  path: string | null;
  total: number;
  cardCount: number;
  deduped?: number;
  returned: number;
  nextCursor: string | null;
  resolvedCount: number;
  windowDays: number;
  generatedAt: string;
  records: Array<{
    id: string;
    at: string | null;
    title: string;
    status: string;
    detail: string;
    path: string | null;
    ref: string | null;
    prNumber: number | null;
    artifactId: string | null;
    raw: Record<string, unknown>;
  }>;
  error?: string;
};

const PAGE_LIMIT = 50;

export function ScorecardExplorer({
  metric,
  path,
  repo,
  initialCursor,
}: {
  metric: MetricId | "path";
  path?: string | null;
  repo: string;
  initialCursor: string;
}) {
  const [cursor, setCursor] = useState(initialCursor);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [data, setData] = useState<InspectResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const meta =
    metric === "path"
      ? {
          label: path ?? "Path",
          definition:
            "Every verdict and CI outcome touching this path, plus the lesson Napier derived from them.",
        }
      : METRIC_META[metric as MetricId];

  useEffect(() => {
    if (!repo) {
      setLoading(false);
      setError("Missing repo. Open this page from a repository's Scorecard so the link carries ?repo=owner/repo.");
      return;
    }
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ repo, metric, limit: String(PAGE_LIMIT) });
    if (path) params.set("path", path);
    if (cursor) params.set("cursor", cursor);
    fetch(`/api/scorecard/inspect?${params}`, { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as InspectResponse | null;
        if (!alive) return;
        if (!res.ok || !body || body.error) {
          setError(
            res.status === 403
              ? "Access denied (403): this repository's scorecard belongs to another user or workspace."
              : (body?.error ?? `The explorer request failed (HTTP ${res.status}).`),
          );
          setData(null);
          return;
        }
        setError(null);
        setData(body);
      })
      .catch(() => {
        if (alive) setError("Could not reach Napier to load the evidence.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [repo, metric, path, cursor, refreshNonce]);

  const exportHref = (format: "json" | "csv") => {
    if (!repo) return "#";
    const params = new URLSearchParams({ repo, metric, limit: "200", format });
    if (path) params.set("path", path);
    return `/api/scorecard/inspect?${params}`;
  };

  const runBackfill = async () => {
    setBackfillBusy(true);
    setBackfillMsg(null);
    try {
      const res = await fetch("/api/scorecard/backfill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repository: repo }),
      });
      const body = (await res.json().catch(() => null)) as { resolved?: number; caught?: number; error?: string } | null;
      if (!res.ok || body?.error) {
        setBackfillMsg(body?.error ?? `Backfill failed (HTTP ${res.status}).`);
        return;
      }
      setBackfillMsg(`Backfill complete: ${body.resolved ?? 0} resolved, ${body.caught ?? 0} caught.`);
      setRefreshNonce((n) => n + 1);
    } catch {
      setBackfillMsg("Backfill could not reach Napier.");
    } finally {
      setBackfillBusy(false);
    }
  };

  const sendToCowork = async (record: InspectResponse["records"][number]) => {
    const text = JSON.stringify(
      { artifact: record.id, metric, repo, title: record.title, detail: record.detail, raw: record.raw },
      null,
      2,
    );
    try {
      localStorage.setItem("napier.task-intent", text);
    } catch {}
    try {
      await navigator.clipboard.writeText(text);
    } catch {}
    window.location.assign("/graph?mode=buildspace");
  };

  const pageStart = decodeCursor(cursor);

  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-5 py-8">
      <a href="/graph?mode=scorecard" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium">
        <ArrowLeft className="size-3.5" /> Back to Scorecard
      </a>

      <header className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{meta.label}</h1>
          {repo && (
            <span className="border-border bg-surface rounded-full border px-2.5 py-1 font-mono text-[11px]">
              {repo}
            </span>
          )}
          <span className="ml-auto flex gap-1.5">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1800);
                } catch {}
              }}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
            >
              <Copy className="size-3.5" /> {copied ? "Copied" : "Copy permalink"}
            </button>
            <a
              href={exportHref("csv")}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
            >
              <Download className="size-3.5" /> CSV
            </a>
            <a
              href={exportHref("json")}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
            >
              <Download className="size-3.5" /> JSON
            </a>
          </span>
        </div>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">{meta.definition}</p>
        {metric !== "path" && (
          <nav className="flex flex-wrap gap-1" aria-label="Scorecard metrics">
            {METRIC_IDS.map((id) => (
              <a
                key={id}
                href={`/scorecard/${id}?repo=${encodeURIComponent(repo)}`}
                aria-current={id === metric ? "page" : undefined}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  id === metric
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "border-border bg-surface text-muted-foreground hover:text-foreground",
                )}
              >
                {METRIC_META[id].label}
              </a>
            ))}
          </nav>
        )}
      </header>

      {loading && <p className="text-muted-foreground mt-10 text-sm">Loading evidence…</p>}
      {error && !loading && (
        <div className="border-border bg-surface mt-8 space-y-2 rounded-xl border p-4">
          <p className="text-sm text-rose-300">{error}</p>
          {!repo && (
            <a href="/graph?mode=scorecard" className="text-primary text-xs font-medium underline underline-offset-4">
              Open Scorecard from your repository →
            </a>
          )}
        </div>
      )}

      {data && !loading && (
        <>
          <div className="border-border bg-surface/60 mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border px-4 py-3 text-xs">
            <span>
              <span className="text-muted-foreground">Scorecard card: </span>
              <strong>{data.cardCount}</strong>
            </span>
            <span>
              <span className="text-muted-foreground">Records: </span>
              <strong>{data.total}</strong>
              {data.deduped !== undefined ? ` (${data.deduped} after dedupe)` : ""}
            </span>
            <span className="text-muted-foreground">
              Window: last {data.windowDays} days · generated {new Date(data.generatedAt).toLocaleTimeString()}
            </span>
            {"threshold" in meta && meta.threshold && (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                {meta.threshold}
              </span>
            )}
            {data.resolvedCount === 0 && (
              <button
                type="button"
                onClick={() => void runBackfill()}
                disabled={backfillBusy}
                className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 ml-auto rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-60"
              >
                {backfillBusy ? "Backfilling…" : "Run historical backfill"}
              </button>
            )}
          </div>
          {backfillMsg && <p className="mt-2 text-xs text-emerald-300">{backfillMsg}</p>}

          <div className="mt-4 space-y-2">
            {data.records.length === 0 && (
              <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm leading-relaxed">
                No records yet for this metric.{" "}
                {data.resolvedCount === 0
                  ? "Run the historical backfill above, or wait for the first CI result after a reviewed change — the number is yours from then on, not a guess."
                  : "Try a different metric tab above."}
              </p>
            )}
            {data.records.map((record) => (
              <article key={record.id} className="border-border bg-surface/50 rounded-xl border">
                <button
                  type="button"
                  onClick={() => setExpanded((cur) => (cur === record.id ? null : record.id))}
                  aria-expanded={expanded === record.id}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{record.title}</span>
                    <span className="text-muted-foreground block truncate text-[11px]">
                      {record.detail}
                    </span>
                  </span>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                    {record.status}
                  </span>
                  <span className="text-muted-foreground text-[11px]">
                    {record.at ? new Date(record.at).toLocaleString() : "—"}
                  </span>
                  <ChevronRight
                    className={cn("text-muted-foreground size-4 transition-transform", expanded === record.id && "rotate-90")}
                  />
                </button>
                {expanded === record.id && (
                  <div className="border-border/60 space-y-2 border-t px-4 py-3">
                    {record.path && metric !== "path" && (
                      <a
                        href={`/scorecard/paths/${encodeURIComponent(record.path)}?repo=${encodeURIComponent(repo)}`}
                        className="text-primary text-[11px] font-medium underline underline-offset-4"
                      >
                        Open path page: {record.path} →
                      </a>
                    )}
                    <pre className="bg-background/60 max-h-80 overflow-auto rounded-lg border p-3 font-mono text-[10px] leading-relaxed">
                      {JSON.stringify(record.raw, null, 2)}
                    </pre>
                    <button
                      type="button"
                      onClick={() => void sendToCowork(record)}
                      className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
                    >
                      <Send className="size-3.5" /> Send to Co Work / Buildspace
                    </button>
                    {record.artifactId && (
                      <a
                        href={`/artifact/${encodeURIComponent(record.artifactId)}`}
                        className="text-primary inline-flex items-center text-[11px] font-medium underline underline-offset-4"
                      >
                        Open artifact →
                      </a>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>

          <div className="mt-4 flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={cursorStack.length === 0}
              onClick={() => {
                setCursorStack((stack) => {
                  const prev = stack[stack.length - 1] ?? "";
                  setCursor(prev);
                  return stack.slice(0, -1);
                });
              }}
              className="border-border bg-surface hover:bg-surface-2 rounded-lg border px-3 py-1.5 font-medium disabled:opacity-40"
            >
              ← Previous
            </button>
            <span className="text-muted-foreground">
              {data.total ? `${pageStart + 1}–${pageStart + data.returned}` : "0"} of {data.total}
            </span>
            <button
              type="button"
              disabled={!data.nextCursor}
              onClick={() => {
                if (!data.nextCursor) return;
                setCursorStack((stack) => [...stack, cursor]);
                setCursor(data.nextCursor);
              }}
              className="border-border bg-surface hover:bg-surface-2 rounded-lg border px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        </>
      )}
    </main>
  );
}

export const isValidMetric = isMetricId;

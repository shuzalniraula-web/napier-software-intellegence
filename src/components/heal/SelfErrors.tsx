import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  LoaderCircle,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Errors Napier actually recorded about its own system.
 *
 * Unfixed errors are red and say so. Fixed ones show how they were fixed.
 * Every path is a link to the real file at the repository/branch recorded with
 * the error — the point is to go from "something broke" to the exact code in
 * one click, not to read another summary.
 */

type RecordedError = {
  id: string;
  at: string;
  summary: string;
  severity: string;
  repository: string;
  source: string;
  paths: string[];
  fixed: boolean;
  fix: null | {
    filePath: string;
    origin: string;
    provider: string | null;
    changedLines: number;
    reuseCount: number;
    at: string;
  };
  codeLinks: Array<{ path: string; url: string }>;
};

type Payload = {
  success: boolean;
  error?: string;
  total: number;
  fixed: number;
  unfixed: number;
  memoryNote?: string;
  errors: RecordedError[];
};

export function SelfErrors() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    fetch("/api/self/errors", { cache: "no-store" })
      .then(async (r) => {
        const body = (await r.json()) as Payload;
        if (!r.ok && body.error) throw new Error(body.error);
        setData(body);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not read errors."))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  return (
    <section className="border-border bg-card/50 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <AlertTriangle className="text-primary size-4" />
        <h2 className="text-sm font-semibold">Errors I have faced — and whether they were fixed</h2>
        <button
          type="button"
          onClick={load}
          className="text-muted-foreground hover:text-foreground ml-auto inline-flex items-center gap-1 text-[10px]"
        >
          <RefreshCw className={cn("size-3", loading && "animate-spin")} /> Refresh
        </button>
      </div>
      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
        Row-level outcomes from Napier's own ledger. A red row has no remembered fix. Click any file
        to open the exact code that caused it.
      </p>

      {loading ? (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-[11px]">
          <LoaderCircle className="size-3.5 animate-spin" /> Reading recorded errors…
        </p>
      ) : error ? (
        <p role="alert" className="mt-3 text-[11px] text-rose-400">{error}</p>
      ) : data && !data.success ? (
        <p role="alert" className="mt-3 text-[11px] text-rose-400">{data.error}</p>
      ) : data ? (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
              {data.total} recorded error(s)
            </span>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-400">
              {data.fixed} fixed
            </span>
            <span
              className={cn(
                "rounded-full border px-2.5 py-1 text-[10px]",
                data.unfixed
                  ? "border-rose-500/50 bg-rose-500/15 font-semibold text-rose-400"
                  : "border-border text-muted-foreground",
              )}
            >
              {data.unfixed} NOT FIXED
            </span>
          </div>
          {data.memoryNote && <p className="text-muted-foreground mt-2 text-[10px]">{data.memoryNote}</p>}

          {data.errors.length ? (
            <ul className="mt-4 space-y-2">
              {data.errors.map((item) => (
                <li
                  key={item.id}
                  className={cn(
                    "rounded-lg border p-3",
                    item.fixed
                      ? "border-emerald-500/25 bg-emerald-500/5"
                      : "border-rose-500/45 bg-rose-500/10",
                  )}
                >
                  <div className="flex flex-wrap items-start gap-2">
                    <span className={cn("mt-0.5 shrink-0", item.fixed ? "text-emerald-400" : "text-rose-400")}>
                      {item.fixed ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-[12px] font-medium leading-snug", item.fixed ? "text-emerald-200" : "text-rose-200")}>
                        {item.summary}
                      </p>
                      <p className="text-muted-foreground mt-0.5 text-[10px]">
                        {item.severity} · {item.source} · {new Date(item.at).toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold",
                        item.fixed
                          ? "border-emerald-500/40 text-emerald-400"
                          : "border-rose-500/50 bg-rose-500/15 text-rose-300",
                      )}
                    >
                      {item.fixed ? "FIXED" : "NOT FIXED"}
                    </span>
                  </div>

                  {item.fix && (
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-emerald-400">
                      <Wrench className="size-3" />
                      Fixed via {item.fix.origin}
                      {item.fix.provider ? ` (${item.fix.provider})` : ""} ·{" "}
                      {item.fix.changedLines} line(s) changed · reused {item.fix.reuseCount}×
                    </p>
                  )}

                  {item.paths.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.paths.map((path, i) => {
                        const link = item.codeLinks.find((l) => l.path === path);
                        return link ? (
                          <a
                            key={i}
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-border bg-background/60 px-2 py-0.5 font-mono text-[10px] hover:border-primary/50 hover:text-primary"
                            title={`Open ${path} on GitHub`}
                          >
                            <FileCode2 className="size-2.5 shrink-0" /> {path}
                            <ExternalLink className="size-2.5 shrink-0" />
                          </a>
                        ) : (
                          <span key={i} className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px]">
                            {path}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground mt-3 text-[11px]">
              No errors have been recorded in Napier's own ledger yet.
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}

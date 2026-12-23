import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileCode2,
  History,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ImpactStyleIssue, type IssueView } from "@/components/issues/ImpactStyleIssue";
import { useLiveRefresh } from "@/lib/use-live-refresh";

/**
 * Past errors â€” the ledger's own record, with the same Impact-style detail.
 *
 * Each row is a real recorded outcome. Click one and the full template renders:
 * where it lives, root cause, when and how, dependencies, impact, the code,
 * recurrence, blast preview, tests and the checklist. A row with no remembered
 * fix says UNSOLVED in red â€” it is never quietly counted as fixed.
 *
 * `repository` scopes it to the repo whose issue is open, so this works in a
 * single repository and inside a team workspace with no different code path.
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

type Evidence = {
  legacy?: {
    changeCount?: number;
    breakCount?: number;
    breakRate?: number;
    breakRatePercent?: number;
    riskLevel?: string;
    latestChange?: { message: string; sha: string; date: string } | null;
    outages?: Array<{ date: string; summary: string }>;
  } | null;
  sections?: Array<{ title: string; lines: string[] }>;
};

function classify(path: string) {
  const p = path.toLowerCase();
  if (/(^|\/)(migrations?|data|db|database|schema)(\/|$)/.test(p) || /\.(sql|prisma)$/.test(p)) return "DATA";
  if (/(^|\/)(tests?|__tests__|spec)(\/|$)/.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p)) return "TEST";
  if (/(^|\/)(infra|deploy|terraform|docker|k8s|workflows|\.github)(\/|$)/.test(p) || /\.(ya?ml|toml)$/.test(p)) return "INFRA";
  return "SRC";
}

function buildView(error: RecordedError, evidence: Evidence | null, dependents: number): IssueView {
  const path = error.paths[0] ?? error.fix?.filePath ?? "";
  const legacy = evidence?.legacy ?? null;
  const recurrence = legacy?.breakCount ?? 1;
  return {
    repository: error.repository,
    number: "past",
    title: error.summary,
    body: `Recorded from ${error.source}. ${error.severity} outcome on ${error.at}.`,
    state: error.fixed ? "fixed" : "unfixed",
    url: error.codeLinks[0]?.url ?? "",
    paths: error.paths,
    areas: path ? [{ area: path.split("/").slice(0, -1).join("/") || "root", files: error.paths }] : [],
    dependents: [],
    micro: [],
    tests: [],
    services: [],
    entrypoints: [],
    cycles: [],
    commits: legacy?.latestChange
      ? [{ sha: legacy.latestChange.sha, message: legacy.latestChange.message, date: legacy.latestChange.date, url: "", files: error.paths }]
      : [],
    pulls: [],
    impactLevel: recurrence > 5 ? "Critical" : recurrence > 2 ? "High" : "Moderate",
    dependentsCount: dependents,
    verdict: error.fixed
      ? `This was fixed via ${error.fix?.origin ?? "memory"}${error.fix?.provider ? ` (${error.fix.provider})` : ""}.`
      : "No fix is recorded for this error. Treat it as open.",
    rootCause: legacy?.breakCount
      ? {
          title: `This path broke ${legacy.breakCount} time(s) before`,
          lesson: `${legacy.changeCount ?? 0} changes here were recorded; break rate ${legacy.breakRatePercent ?? 0}%. ${error.summary}`,
          kind: legacy.riskLevel ?? "unproven",
          confidence: 0,
          breakRate: legacy.breakRate ?? 0,
        }
      : null,
    failures: [{ at: error.at, summary: error.summary, severity: error.severity, eventType: "recorded-outcome", source: error.source }],
    recurrence,
    firstAt: error.at,
    lastAt: error.at,
    checklist: [
      `Open ${path || "the affected file"} and read the recorded output lines.`,
      dependents ? `Update ${dependents} dependent file(s) before changing this file.` : "Check the importers before changing this file.",
      "Run blast_radius with the exact before/after before committing.",
      error.fixed ? "The fix is recorded â€” verify the outcome after it lands." : "UNSOLVED: no fix is stored. Write one and record the real outcome.",
    ],
  };
}

export function PastErrorsTab({ repository }: { repository: string }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Record<string, Evidence>>({});
  const [dependents, setDependents] = useState<Record<string, number>>({});

  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const payloadSigRef = useRef("");

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const query = repository ? `?repository=${encodeURIComponent(repository)}` : "";
        const response = await fetch(`/api/self/errors${query}`, { cache: "no-store" });
        const data = (await response.json()) as Payload;
        setLastSyncAt(new Date());
        const sig = JSON.stringify(data.errors ?? []);
        if (silent && sig === payloadSigRef.current) return;
        payloadSigRef.current = sig;
        setPayload(data);
      } catch {
        if (!silent)
          setPayload({ success: false, error: "Could not read past errors.", total: 0, fixed: 0, unfixed: 0, errors: [] });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [repository],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Living ledger: re-read past errors every 30s (paused while hidden) so
  // a newly recorded outcome appears here without a reload.
  useLiveRefresh(() => void load(true), 30_000);

  const open = useCallback(
    async (error: RecordedError) => {
      setExpanded((current) => (current === error.id ? null : error.id));
      const path = error.paths[0] ?? error.fix?.filePath;
      if (!path || evidence[error.id]) return;
      try {
        const response = await fetch(
          `/api/nykst/evidence?repository=${encodeURIComponent(error.repository)}&path=${encodeURIComponent(path)}`,
        );
        if (!response.ok) return;
        const data = (await response.json()) as Evidence;
        setEvidence((current) => ({ ...current, [error.id]: data }));
        // Dependents come from the same evidence report when it exposes them.
        const depList = (data as unknown as { dependents?: unknown[] }).dependents;
        setDependents((current) => ({
          ...current,
          [error.id]: Array.isArray(depList) ? depList.length : 0,
        }));
      } catch {
        // The error row still works without its evidence expansion.
      }
    },
    [evidence],
  );

  return (
    <section className="border-border bg-card/50 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <History className="text-primary size-4" />
        <h2 className="text-sm font-semibold">Past errors</h2>
        <span className="text-muted-foreground text-[10px]">
          {repository || "the whole system"} Â· from the stored outcome ledger
        </span>
        {lastSyncAt && (
          <span className="flex items-center gap-1.5 text-[10px] text-emerald-300/90" aria-live="polite">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
            Live Â· {lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
        <button type="button" onClick={() => void load()} className="text-muted-foreground hover:text-foreground ml-auto inline-flex items-center gap-1 text-[10px]">
          <RefreshCw className={cn("size-3", loading && "animate-spin")} /> Refresh
        </button>
      </div>

      {loading ? (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-[11px]">
          <LoaderCircle className="size-3.5 animate-spin" /> Reading recorded errorsâ€¦
        </p>
      ) : payload && !payload.success ? (
        <p role="alert" className="mt-3 text-[11px] text-rose-400">{payload.error}</p>
      ) : payload ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">{payload.total} past error(s)</span>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-400">{payload.fixed} fixed</span>
            <span className={cn("rounded-full border px-2.5 py-1 text-[10px]", payload.unfixed ? "border-rose-500/50 bg-rose-500/15 font-semibold text-rose-400" : "border-border text-muted-foreground")}>
              {payload.unfixed} UNSOLVED
            </span>
          </div>
          {payload.memoryNote && <p className="text-muted-foreground mt-2 text-[10px]">{payload.memoryNote}</p>}

          {payload.errors.length ? (
            <ul className="mt-4 space-y-2">
              {payload.errors.map((error) => {
                const isOpen = expanded === error.id;
                return (
                  <li key={error.id} className={cn("overflow-hidden rounded-lg border", error.fixed ? "border-emerald-500/25 bg-emerald-500/5" : "border-rose-500/45 bg-rose-500/10")}>
                    <button type="button" onClick={() => void open(error)} className="flex w-full flex-wrap items-center gap-2 p-3 text-left">
                      <span className={cn("shrink-0", error.fixed ? "text-emerald-400" : "text-rose-400")}>
                        {error.fixed ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
                      </span>
                      <span className={cn("min-w-0 flex-1 text-[11px] font-medium", error.fixed ? "text-emerald-200" : "text-rose-200")}>{error.summary}</span>
                      <span className="text-muted-foreground text-[9px]">{error.source} Â· {new Date(error.at).toLocaleDateString()}</span>
                      <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold", error.fixed ? "border-emerald-500/40 text-emerald-400" : "border-rose-500/50 bg-rose-500/15 text-rose-300")}>
                        {error.fixed ? `FIXED Â· ${error.fix?.origin ?? "memory"}` : "UNSOLVED"}
                      </span>
                      <ChevronDown className={cn("text-muted-foreground size-3 shrink-0 transition-transform", isOpen && "rotate-180")} />
                    </button>
                    {error.fixed && error.fix && (
                      <p className="border-t border-border/50 px-3 py-1.5 text-[10px] text-emerald-400">
                        Fix: {error.fix.origin}{error.fix.provider ? ` (${error.fix.provider})` : ""} Â· {error.fix.changedLines} line(s) Â· reused {error.fix.reuseCount}Ã—
                      </p>
                    )}
                    {!error.fixed && (
                      <p className="border-t border-rose-500/20 px-3 py-1.5 text-[10px] text-rose-300">
                        UNSOLVED â€” no saved fix. Click to open the full impact detail and write one.
                      </p>
                    )}
                    {isOpen && (
                      <div className="border-t border-border p-3">
                        <ImpactStyleIssue view={buildView(error, evidence[error.id] ?? null, dependents[error.id] ?? 0)} />
                        {error.codeLinks.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {error.codeLinks.map((link) => (
                              <a key={link.path} href={link.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-border px-2 py-0.5 font-mono text-[10px] hover:border-primary/50 hover:text-primary">
                                <FileCode2 className="size-2.5 shrink-0" /> {link.path} <ExternalLink className="size-2.5 shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground mt-3 text-[11px]">No past errors are recorded for this repository.</p>
          )}
        </>
      ) : null}
    </section>
  );
}



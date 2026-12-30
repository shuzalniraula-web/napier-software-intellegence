import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileCode2,
  GitPullRequest,
  LoaderCircle,
  Repeat,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The impact explorer: every place real failures were recorded, ranked, with
 * the full story behind each one — root cause, when, how, dependencies, the
 * code, the pull requests and the commits. One page, all deterministic.
 */

export const Route = createFileRoute("/impact")({
  component: ImpactExplorerPage,
});

type ImpactFailure = { at: string; summary: string; severity: string; eventType: string };

type ImpactListItem = {
  path: string;
  repository: string;
  failureCount: number;
  caughtCount: number;
  firstFailureAt: string | null;
  lastFailureAt: string | null;
  rootCause: { title: string; lesson: string; kind: string; confidence: number } | null;
  dependentCount: number;
  riskLevel: "high" | "medium" | "low";
  breakRate: number;
  services: string[];
};

type ImpactDetail = ImpactListItem & {
  failures: ImpactFailure[];
  dependents: Array<{ path: string; role: string; line: number }>;
  micro: Array<{ path: string; role: string; line: number }>;
  tests: string[];
  entrypoints: string[];
  cycles: string[][];
  commitsTouching: number;
  pullRequests: Array<{ number: string; title: string; state: string; url: string; merged: boolean }>;
  commits: Array<{ sha: string; message: string; date: string }>;
  checklist: string[];
};

const RISK_TONE = {
  high: "border-rose-500/40 bg-rose-500/10 text-rose-400",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
} as const;

function shortWhen(value: string | null) {
  if (!value) return "never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toLocaleDateString();
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load impacts.");
  return data as T;
}

function PathLink({ repository, path }: { repository: string; path: string }) {
  const [owner, repo] = repository.split("/");
  const href = owner && repo ? `https://github.com/${owner}/${repo}/blob/HEAD/${path}` : "";
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="font-mono text-[11px] hover:text-primary">
      {path}
    </a>
  ) : (
    <span className="font-mono text-[11px]">{path}</span>
  );
}

function ImpactExplorerPage() {
  const [impacts, setImpacts] = useState<ImpactListItem[]>([]);
  const [repository, setRepository] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [detail, setDetail] = useState<ImpactDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/napier/evidence?impact=1`)
      .then(async (response) => {
        const data = await readJson<{ impacts: ImpactListItem[]; repository: string }>(response);
        if (!alive) return;
        setImpacts(data.impacts);
        setRepository(data.repository);
      })
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : "Could not load impacts.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return impacts;
    return impacts.filter((impact) =>
      `${impact.path} ${impact.rootCause?.title ?? ""} ${impact.rootCause?.lesson ?? ""}`
        .toLowerCase()
        .includes(search),
    );
  }, [impacts, query]);

  async function openImpact(impact: ImpactListItem) {
    setSelectedPath(impact.path);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const data = await readJson<ImpactDetail>(
        await fetch(
          `/api/napier/evidence?impact=1&repository=${encodeURIComponent(impact.repository)}&path=${encodeURIComponent(impact.path)}`,
        ),
      );
      setDetail(data);
    } catch (cause) {
      setDetailError(cause instanceof Error ? cause.message : "Could not load this impact.");
    } finally {
      setDetailLoading(false);
    }
  }

  // ---------- detail view ----------
  if (selectedPath)
    return (
      <main className="mx-auto max-w-6xl px-5 py-10 sm:px-6">
        <button
          type="button"
          onClick={() => {
            setSelectedPath(null);
            setDetail(null);
          }}
          className="text-muted-foreground hover:text-foreground mb-6 inline-flex items-center gap-2 text-sm"
        >
          <ArrowLeft className="size-4" /> All impacts
        </button>

        {detailLoading ? (
          <div className="text-muted-foreground flex items-center gap-2 py-20 text-sm">
            <LoaderCircle className="size-4 animate-spin" /> Reading the failure, the graph and the
            history…
          </div>
        ) : detailError ? (
          <p role="alert" className="py-20 text-sm text-rose-400">
            {detailError}
          </p>
        ) : detail ? (
          <div className="space-y-6">
            <header className="space-y-3">
              <p className="text-primary font-mono text-[10px] tracking-normal">
                Impact · {detail.repository}
              </p>
              <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
                <PathLink repository={detail.repository} path={detail.path} />
                <span
                  className={cn(
                    "rounded-full border px-3 py-1 text-[10px] font-bold uppercase",
                    RISK_TONE[detail.riskLevel],
                  )}
                >
                  {detail.riskLevel} risk
                </span>
              </h1>
              <div className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="size-3.5" />
                  {detail.failureCount} recorded failure(s)
                  {detail.caughtCount ? ` · ${detail.caughtCount} caught by the gate` : ""}
                </span>
                <span className="flex items-center gap-1.5">
                  <CalendarClock className="size-3.5" /> first {shortWhen(detail.firstFailureAt)} ·
                  last {shortWhen(detail.lastFailureAt)}
                </span>
                <span className="flex items-center gap-1.5">
                  <ShieldAlert className="size-3.5" /> {detail.dependentCount} dependent file(s)
                </span>
              </div>
            </header>

            {/* WHY — the root cause the company already learned */}
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4" /> Why we faced this — the root cause
              </h2>
              {detail.rootCause ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm font-medium">{detail.rootCause.title}</p>
                  <p className="text-muted-foreground text-xs leading-relaxed">{detail.rootCause.lesson}</p>
                  <p className="text-muted-foreground text-[10px]">
                    Learned kind: {detail.rootCause.kind} · confidence{" "}
                    {Math.round(detail.rootCause.confidence * 100)}% · break rate{" "}
                    {Math.round(detail.breakRate * 100)}%
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground mt-3 text-xs">
                  No consequence lesson is recorded for this path yet — the root cause becomes visible
                  here the first time a real outcome is observed.
                </p>
              )}
            </section>

            {/* WHEN & HOW — the real failure log */}
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Clock className="size-4" /> When and how it happened
              </h2>
              {detail.failures.length ? (
                <ol className="mt-3 space-y-2">
                  {detail.failures.slice(0, 12).map((failure, index) => (
                    <li
                      key={`${failure.at}-${index}`}
                      className="border-border/60 bg-background/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2"
                    >
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {shortWhen(failure.at)}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase",
                          failure.severity === "critical"
                            ? "border-rose-500/40 text-rose-400"
                            : "border-amber-500/40 text-amber-400",
                        )}
                      >
                        {failure.severity}
                      </span>
                      <span className="text-[11px]">{failure.summary}</span>
                      <span className="text-muted-foreground ml-auto font-mono text-[9px]">
                        via {failure.eventType}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-muted-foreground mt-3 text-xs">No individual failure events are stored.</p>
              )}
            </section>

            {/* DEPENDENCIES — who breaks, and what it depends on */}
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldAlert className="size-4" /> Dependencies & the logic behind the impact
              </h2>
              <p className="text-muted-foreground mt-1 text-[11px]">
                Changing this code reaches {detail.dependentCount} dependent file(s); the code itself
                imports {detail.micro.length} other file(s). That is the chain a failure travels along.
              </p>
              <div className="mt-3 grid gap-5 lg:grid-cols-2">
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Direct dependents · {detail.dependentCount}
                  </p>
                  {detail.dependents.length ? (
                    <ul className="mt-2 divide-y divide-border/50">
                      {detail.dependents.slice(0, 20).map((edge) => (
                        <li key={edge.path} className="flex items-center justify-between gap-2 py-1.5">
                          <PathLink repository={detail.repository} path={edge.path} />
                          <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                            {edge.role}
                            {edge.line ? ` · line ${edge.line}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">
                      Nothing in the stored analysis imports this file.
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Micro-dependencies · {detail.micro.length}
                  </p>
                  {detail.micro.length ? (
                    <ul className="mt-2 divide-y divide-border/50">
                      {detail.micro.slice(0, 20).map((edge) => (
                        <li key={edge.path} className="flex items-center justify-between gap-2 py-1.5">
                          <PathLink repository={detail.repository} path={edge.path} />
                          <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                            {edge.role}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">No stored imports for this code.</p>
                  )}
                </div>
              </div>
              {detail.cycles.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <p className="text-[10px] font-semibold text-amber-400">Import cycles — hard to change safely</p>
                  {detail.cycles.map((cycle, index) => (
                    <p key={index} className="text-muted-foreground mt-1 font-mono text-[10px]">
                      {cycle.join(" → ")}
                    </p>
                  ))}
                </div>
              )}
              {(detail.services.length > 0 || detail.entrypoints.length > 0) && (
                <div className="mt-4 grid gap-3 text-[11px] sm:grid-cols-2">
                  {detail.services.length > 0 && (
                    <p>
                      <span className="font-semibold">Services reached: </span>
                      <span className="text-muted-foreground">{detail.services.join(", ")}</span>
                    </p>
                  )}
                  {detail.entrypoints.length > 0 && (
                    <p>
                      <span className="font-semibold">Endpoints affected: </span>
                      <span className="text-muted-foreground font-mono">
                        {detail.entrypoints.join(", ")}
                      </span>
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* THE CODE — PRs and commits that moved this path */}
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FileCode2 className="size-4" /> The code — commits & pull requests
              </h2>
              {detail.commits.length === 0 && detail.pullRequests.length === 0 ? (
                <p className="text-muted-foreground mt-3 text-xs">
                  No stored commits or pull requests touched this path yet.
                </p>
              ) : (
                <div className="mt-3 grid gap-5 lg:grid-cols-2">
                  <div>
                    <p className="text-[10px] font-semibold tracking-wide uppercase">
                      Commits · {detail.commitsTouching || detail.commits.length}
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {detail.commits.slice(0, 10).map((commit) => (
                        <li key={commit.sha} className="text-[11px]">
                          <span className="font-mono text-primary">{commit.sha}</span> {commit.message}
                          <span className="text-muted-foreground ml-2 text-[10px]">
                            {shortWhen(commit.date)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold tracking-wide uppercase">
                      Pull requests · {detail.pullRequests.length}
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {detail.pullRequests.map((pull) => (
                        <li key={pull.number} className="text-[11px]">
                          {pull.url ? (
                            <a
                              href={pull.url}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:text-primary"
                            >
                              <GitPullRequest className="mr-1 inline size-3" />#{pull.number} {pull.title}
                            </a>
                          ) : (
                            <span>
                              <GitPullRequest className="mr-1 inline size-3" />#{pull.number} {pull.title}
                            </span>
                          )}
                          <span className="text-muted-foreground ml-2 text-[10px]">
                            {pull.state}
                            {pull.merged ? " · merged" : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </section>

            {/* THREE EXTRAS — recurrence, blast preview, checklist */}
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Wrench className="size-4" /> So it never happens again
              </h2>
              <div className="mt-3 grid gap-4 lg:grid-cols-3">
                <div className="border-border/60 bg-background/40 rounded-lg border p-3">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase">
                    <Repeat className="size-3.5" /> Recurrence
                  </p>
                  <p className="mt-1.5 text-2xl font-bold">
                    {detail.failureCount}
                    <span className="text-muted-foreground ml-1 text-xs font-normal">time(s)</span>
                  </p>
                  <p className="text-muted-foreground mt-1 text-[10px]">
                    First {shortWhen(detail.firstFailureAt)} · last {shortWhen(detail.lastFailureAt)}
                    {detail.caughtCount > 0
                      ? ` · gate caught ${detail.caughtCount} of them`
                      : " · none caught by the gate"}
                  </p>
                </div>
                <div className="border-border/60 bg-background/40 rounded-lg border p-3">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase">
                    <ShieldAlert className="size-3.5" /> Blast radius preview
                  </p>
                  <p className="mt-1.5 text-2xl font-bold">{detail.dependentCount}</p>
                  <p className="text-muted-foreground mt-1 text-[10px]">
                    runtime dependent(s) break if you change this file — run the guard with your exact
                    before/after first.
                  </p>
                </div>
                <div className="border-border/60 bg-background/40 rounded-lg border p-3">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase">
                    <CheckCircle2 className="size-3.5" /> Tests covering this path
                  </p>
                  <p className="mt-1.5 text-2xl font-bold">{detail.tests.length}</p>
                  <p className="text-muted-foreground mt-1 font-mono text-[10px]">
                    {detail.tests.slice(0, 4).join(", ") || "none stored"}
                  </p>
                </div>
              </div>
              <div className="mt-4">
                <p className="text-[10px] font-semibold tracking-wide uppercase">
                  Before you change this file — the deterministic checklist
                </p>
                <ol className="mt-2 space-y-1.5">
                  {detail.checklist.map((item, index) => (
                    <li key={index} className="flex gap-2 text-[11px] leading-relaxed">
                      <span className="text-primary font-mono">{index + 1}.</span>
                      {item}
                    </li>
                  ))}
                </ol>
              </div>
            </section>

            <div className="flex flex-wrap gap-3">
              <Link
                to="/graph"
                className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-xs hover:bg-background"
              >
                See it on the graph <ArrowRight className="size-3.5" />
              </Link>
              <Link
                to="/team"
                search={{ workspaceId: undefined }}
                className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-xs hover:bg-background"
              >
                Issues & fixes <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </div>
        ) : null}
      </main>
    );

  // ---------- list view ----------
  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-6">
      <header className="space-y-3">
        <p className="text-primary font-mono text-[10px] tracking-normal">Impact · Core pillars</p>
        <h1 className="text-3xl font-semibold tracking-tight">Every impact, ranked by what actually broke</h1>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">
          Not guesses — real recorded failures, the root cause the company learned, the code behind them,
          and the chain of dependencies that made each impact travel. Click any file for the full story.
        </p>
      </header>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search files, root causes…"
            className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <span className="text-muted-foreground text-[11px]">
          {visible.length} impact(s){repository ? ` · ${repository}` : ""}
        </span>
      </div>

      {loading ? (
        <div className="text-muted-foreground flex items-center gap-2 py-20 text-sm">
          <LoaderCircle className="size-4 animate-spin" /> Reading recorded outcomes, lessons and the import
          graph…
        </div>
      ) : error ? (
        <p role="alert" className="py-20 text-sm text-rose-400">
          {error}
        </p>
      ) : visible.length ? (
        <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card/50">
          {visible.map((impact) => (
            <button
              key={`${impact.repository}:${impact.path}`}
              type="button"
              onClick={() => void openImpact(impact)}
              className="grid w-full grid-cols-1 items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-background/50 sm:px-5 lg:grid-cols-[1fr_auto]"
            >
              <div className="min-w-0">
                <p className="truncate font-mono text-xs">{impact.path}</p>
                <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px]">
                  {impact.rootCause?.title ?? "No root cause recorded yet — the first real outcome will teach one."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-1 font-bold uppercase",
                    RISK_TONE[impact.riskLevel],
                  )}
                >
                  {impact.riskLevel}
                </span>
                <span className="text-muted-foreground rounded-full border border-border px-2.5 py-1">
                  {impact.failureCount} failure(s)
                </span>
                <span className="text-muted-foreground rounded-full border border-border px-2.5 py-1">
                  {impact.dependentCount} dependent(s)
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-4 grid min-h-64 place-items-center rounded-2xl border border-border bg-card/50 text-center">
          <div>
            <CheckCircle2 className="mx-auto size-6 text-emerald-400" />
            <p className="mt-3 text-sm font-medium">No impact recorded yet</p>
            <p className="text-muted-foreground mt-1 max-w-md text-xs">
              Napier stays neutral until real outcomes exist. Run the guard on a real change and record what
              happened — every failure then lands here with its root cause, dependencies and code.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
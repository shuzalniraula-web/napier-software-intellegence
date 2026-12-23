import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitCommit,
  GitPullRequest,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { useLiveRefresh } from "@/lib/use-live-refresh";

/**
 * The deep dive into one issue â€” full screen, every fact attached.
 *
 * Reached from the graph dossier or the issues list: where the problem is,
 * the code behind it, its dependencies, the logic of the impact, the
 * organization-wide reach, the pull requests and commits, and the fix plan.
 * Deterministic: stored analysis plus real GitHub data. No AI key.
 */

type DependencyEdge = { path: string; role: string; line: number };

type IssueDetail = {
  issue: {
    number: string;
    title: string;
    body: string;
    state: string;
    url: string;
    author: string;
    labels: string[];
    createdAt: string;
    updatedAt: string;
    repositoryFullName: string;
    isPullRequest: boolean;
    comments: number;
  };
  linkedCommits: Array<{
    sha: string;
    message: string;
    date: string;
    url: string;
    files: string[];
  }>;
  linkedPulls: Array<{
    number: string;
    title: string;
    state: string;
    merged: boolean;
    url: string;
    files: string[];
  }>;
  touchedPaths: string[];
  dependencies: {
    direct: DependencyEdge[];
    directCount: number;
    micro: DependencyEdge[];
    tests: string[];
    services: string[];
    entrypoints: string[];
  };
  impact: {
    level: "Low" | "Moderate" | "High" | "Critical";
    runtimeDependents: number;
    verdict: string;
  };
  organizationImpact: {
    repositories: Array<{
      repository: string;
      importers: DependencyEdge[];
      sharedServices: string[];
    }>;
    totalImporters: number;
  };
  areas: Array<{ area: string; files: string[] }>;
  codeLink: string;
};

const LEVEL_TONE: Record<string, string> = {
  Critical: "border-rose-500/40 bg-rose-500/10 text-rose-400",
  High: "border-orange-500/40 bg-orange-500/10 text-orange-400",
  Moderate: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  Low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
};

const RESOLVED_KEY = "nykst:resolved-issues:v1";

function isResolved(repository: string, number: string) {
  try {
    const raw = localStorage.getItem(RESOLVED_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.includes(`${repository}#${number}`);
  } catch {
    return false;
  }
}

function markResolved(repository: string, number: string) {
  try {
    const raw = localStorage.getItem(RESOLVED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? (parsed as string[]) : [];
    if (!list.includes(`${repository}#${number}`)) list.push(`${repository}#${number}`);
    localStorage.setItem(RESOLVED_KEY, JSON.stringify(list.slice(-200)));
  } catch {
    // Storage must never break the action.
  }
}

function shortDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toLocaleDateString();
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await readJsonSafe(response);
  if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
  if (data === null) throw new Error(apiErrorMessage(data, response.status));
  return data as T;
}

export function IssueDeepDive({
  workspaceId,
  repositoryFullName,
  issueNumber,
  onClose,
}: {
  workspaceId: string;
  repositoryFullName: string;
  issueNumber: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resolved, setResolved] = useState(() => isResolved(repositoryFullName, issueNumber));
  const [solving, setSolving] = useState(false);
  const [solveNote, setSolveNote] = useState("");

  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const detailSigRef = useRef("");

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError("");
        setDetail(null);
      }
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?repo=${encodeURIComponent(
            repositoryFullName,
          )}&number=${encodeURIComponent(issueNumber)}`,
          { cache: "no-store" },
        );
        const data = await readJson<IssueDetail>(response);
        setLastSyncAt(new Date());
        const sig = [
          data.issue.updatedAt,
          data.issue.state,
          data.issue.comments,
          data.touchedPaths.join(","),
          data.linkedPulls.map((p) => `${p.number}:${p.state}`).join("|"),
          data.linkedCommits.map((c) => c.sha).join("|"),
          data.dependencies.directCount,
        ].join("::");
        if (silent && sig === detailSigRef.current) return;
        detailSigRef.current = sig;
        setDetail(data);
      } catch (cause: unknown) {
        if (!silent)
          setError(cause instanceof Error ? cause.message : "Could not load this issue.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [workspaceId, repositoryFullName, issueNumber],
  );

  useEffect(() => {
    detailSigRef.current = "";
    void loadDetail(false);
  }, [loadDetail]);

  // Living deep dive: re-read every 30s while open (paused while hidden);
  // a real upstream change swaps the dossier in place, unchanged ticks
  // leave your scroll position untouched.
  useLiveRefresh(() => void loadDetail(true), 30_000);

  // The consequence loop learns from the fix: recording the resolution keeps
  // this issue from silently coming back.
  const markSolved = async () => {
    markResolved(repositoryFullName, issueNumber);
    setSolving(true);
    setSolveNote("");
    try {
      await fetch("/api/consequence/pour", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repositoryFullName,
          outcomes: [
            {
              ref: `issue#${issueNumber}`,
              eventType: "issue_resolved",
              severity: "resolved",
              summary: `Issue #${issueNumber} marked solved on ${new Date().toISOString()}`,
              paths: detail?.touchedPaths ?? [],
              occurredAt: new Date().toISOString(),
            },
          ],
          source: "issue-deep-dive",
        }),
      }).catch(() => {
        // The local mark already shows; the ledger write is best-effort.
      });
      setResolved(true);
      setSolveNote("Marked solved â€” recorded in the consequence loop for this repository.");
    } finally {
      setSolving(false);
    }
  };

  const impactTone = useMemo(
    () => (detail ? LEVEL_TONE[detail.impact.level] : "border-border text-muted-foreground"),
    [detail],
  );

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Issue deep dive"
    >
      <div className="border-border bg-background my-auto w-full max-w-4xl rounded-2xl border shadow-2xl">
        <header className="border-border flex items-center justify-between gap-4 border-b px-5 py-4">
          <div className="min-w-0">
            <p className="text-primary font-mono text-[10px] tracking-normal">
              Issue deep dive Â· {repositoryFullName} #{issueNumber}
            </p>
            {lastSyncAt && (
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
                <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                Live â€” auto-refreshes every 30s Â· synced{" "}
                {lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </p>
            )}
            <h2 className="mt-1 truncate text-lg font-semibold">
              {detail ? detail.issue.title : "Reading the issueâ€¦"}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {detail && (
              <span
                className={cn("rounded-full border px-3 py-1 text-[10px] font-bold", impactTone)}
              >
                {detail.impact.level} impact Â· {detail.impact.runtimeDependents} dependent(s)
              </span>
            )}
            {/* One pointer-down closes it. An onClick here could be swallowed by
                an overlay backdrop, which is why closing took several clicks. */}
            <button
              type="button"
              onPointerDown={(event) => {
                event.stopPropagation();
                if (event.button === 0) onClose();
              }}
              className="text-muted-foreground hover:text-foreground rounded-lg p-2"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        {loading ? (
          <div className="text-muted-foreground flex items-center gap-2 px-5 py-20 text-sm">
            <LoaderCircle className="size-4 animate-spin" /> Reading the issue, its commits, the
            import graph and the other repositoriesâ€¦
          </div>
        ) : error ? (
          <div className="space-y-3 px-5 py-16 text-center">
            <p role="alert" className="text-sm text-rose-400">
              {error}
            </p>
            <p className="text-muted-foreground text-xs">
              Connect GitHub and make sure this repository is analysed â€” the deep dive reads real
              data only.
            </p>
            <button
              onClick={onClose}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-xs hover:bg-background"
            >
              <ArrowLeft className="size-3.5" /> Close
            </button>
          </div>
        ) : detail ? (
          <div className="max-h-[78vh] space-y-5 overflow-y-auto p-5">
            {/* the issue itself */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[10px] font-medium",
                    detail.issue.state === "open"
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {detail.issue.state}
                </span>
                {detail.issue.labels.map((label) => (
                  <span
                    key={label}
                    className="rounded-full border border-border px-2 py-0.5 text-[10px]"
                  >
                    {label}
                  </span>
                ))}
                {detail.issue.url && (
                  <a
                    href={detail.issue.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary inline-flex items-center gap-1 text-[10px]"
                  >
                    Open on GitHub <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
              <p className="text-muted-foreground text-[11px]">
                opened by @{detail.issue.author} Â· {detail.issue.comments} comment(s) Â· updated{" "}
                {shortDate(detail.issue.updatedAt)}
              </p>
              {detail.issue.body && (
                <p className="text-muted-foreground max-h-40 overflow-y-auto rounded-lg border border-border bg-card/50 p-3 text-xs leading-relaxed whitespace-pre-wrap">
                  {detail.issue.body}
                </p>
              )}
            </div>

            {/* WHERE the problem is */}
            {detail.areas.length > 0 && (
              <section className="rounded-xl border border-border p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <FileCode2 className="size-4" /> Where the problem is
                </h3>
                <div className="mt-3 space-y-2">
                  {detail.areas.map((area) => (
                    <div
                      key={area.area}
                      className="border-border/60 bg-background/40 rounded-lg border p-2.5"
                    >
                      <p className="font-mono text-[11px] font-semibold">
                        {area.area} Â· {area.files.length} file(s)
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {area.files.slice(0, 8).map((file) => (
                          <a
                            key={file}
                            href={detail.codeLink.replace(/\/[^/]*$/, `/${file}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] hover:text-primary"
                          >
                            {file.split("/").pop()}
                          </a>
                        ))}
                        {area.files.length > 8 && (
                          <span className="text-muted-foreground text-[10px]">
                            +{area.files.length - 8} more
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* the code behind this issue */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <GitCommit className="size-4" /> The code behind this issue
              </h3>
              {detail.linkedCommits.length === 0 && detail.linkedPulls.length === 0 ? (
                <p className="text-muted-foreground mt-3 text-[11px]">
                  No commit or pull request is linked to this issue yet â€” every line here comes from
                  real GitHub data.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {detail.linkedCommits.map((commit) => (
                    <div
                      key={commit.sha}
                      className="border-border/60 bg-background/40 rounded-lg border p-3"
                    >
                      <a
                        href={commit.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] hover:text-primary"
                      >
                        {commit.sha}
                      </a>
                      <span className="text-muted-foreground ml-2 text-[10px]">
                        {shortDate(commit.date)}
                      </span>
                      <p className="mt-1 text-xs">{commit.message}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {commit.files.slice(0, 6).map((file) => (
                          <a
                            key={file}
                            href={detail.codeLink.replace(/\/[^/]*$/, `/${file}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] hover:text-primary"
                          >
                            {file}
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                  {detail.linkedPulls.map((pull) => (
                    <div
                      key={pull.number}
                      className="border-border/60 bg-background/40 rounded-lg border p-3"
                    >
                      <a
                        href={pull.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-medium hover:text-primary"
                      >
                        <GitPullRequest className="mr-1 inline size-3" />#{pull.number} {pull.title}
                      </a>
                      <span className="text-muted-foreground ml-2 text-[10px]">{pull.state}</span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {pull.files.slice(0, 6).map((file) => (
                          <a
                            key={file}
                            href={detail.codeLink.replace(/\/[^/]*$/, `/${file}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] hover:text-primary"
                          >
                            {file}
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* dependencies */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldAlert className="size-4" /> Dependencies & impact
              </h3>
              <p className="text-muted-foreground mt-1 text-[11px]">{detail.impact.verdict}</p>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Direct dependents Â· {detail.dependencies.directCount}
                  </p>
                  {detail.dependencies.direct.length ? (
                    <ul className="mt-1.5 divide-y divide-border/50">
                      {detail.dependencies.direct.slice(0, 10).map((edge) => (
                        <li
                          key={edge.path}
                          className="flex items-center justify-between gap-2 py-1"
                        >
                          <span className="truncate font-mono text-[11px]">
                            {edge.path}
                            {edge.line ? (
                              <span className="text-muted-foreground">:{edge.line}</span>
                            ) : null}
                          </span>
                          <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                            {edge.role}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">No stored importers.</p>
                  )}
                </div>
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Micro-dependencies Â· {detail.dependencies.micro.length}
                  </p>
                  {detail.dependencies.micro.length ? (
                    <ul className="mt-1.5 divide-y divide-border/50">
                      {detail.dependencies.micro.slice(0, 10).map((edge) => (
                        <li
                          key={edge.path}
                          className="flex items-center justify-between gap-2 py-1"
                        >
                          <span className="truncate font-mono text-[11px]">{edge.path}</span>
                          <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                            {edge.role}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">
                      No stored imports for this code.
                    </p>
                  )}
                </div>
              </div>
              {(detail.dependencies.tests.length > 0 ||
                detail.dependencies.services.length > 0 ||
                detail.dependencies.entrypoints.length > 0) && (
                <div className="mt-4 grid gap-3 text-[11px] sm:grid-cols-3">
                  {detail.dependencies.tests.length > 0 && (
                    <div>
                      <p className="font-semibold">Tests to run</p>
                      <p className="text-muted-foreground font-mono text-[10px]">
                        {detail.dependencies.tests.slice(0, 4).join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.services.length > 0 && (
                    <div>
                      <p className="font-semibold">Services reached</p>
                      <p className="text-muted-foreground text-[10px]">
                        {detail.dependencies.services.slice(0, 6).join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.entrypoints.length > 0 && (
                    <div>
                      <p className="font-semibold">Endpoints affected</p>
                      <p className="text-muted-foreground font-mono text-[10px]">
                        {detail.dependencies.entrypoints.slice(0, 4).join(", ")}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* the logic of the impact */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4" /> The logic of the impact
              </h3>
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                The issue touches{" "}
                <span className="text-foreground font-medium">
                  {detail.touchedPaths.length} file(s)
                </span>{" "}
                in{" "}
                <span className="text-foreground font-medium">{detail.areas.length} area(s)</span>.
                Those files are imported by{" "}
                <span className="text-foreground font-medium">
                  {detail.dependencies.directCount}
                </span>{" "}
                dependent file(s), which themselves import{" "}
                <span className="text-foreground font-medium">
                  {detail.dependencies.micro.length}
                </span>{" "}
                other file(s)
                {detail.dependencies.entrypoints.length > 0
                  ? ` â€” and the chain reaches ${detail.dependencies.entrypoints.length} page/API entry point(s)`
                  : ""}
                {detail.dependencies.services.length > 0
                  ? ` and ${detail.dependencies.services.length} service(s)`
                  : ""}
                . That is the path a failure travels along: a change in the touched code propagates
                through its importers to those endpoints, and anything upstream of them breaks with
                it.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.directCount} direct dependents
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.micro.length} micro-dependencies
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.entrypoints.length} entry points
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.services.length} services
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.organizationImpact.totalImporters} cross-repo importers
                </span>
              </div>
            </section>

            {/* organization impact */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Building2 className="size-4" /> Impact on the organization
              </h3>
              {detail.organizationImpact.repositories.length ? (
                <div className="mt-3 space-y-3">
                  {detail.organizationImpact.repositories.map((entry) => (
                    <div
                      key={entry.repository}
                      className="border-border/60 bg-background/40 rounded-lg border p-3"
                    >
                      <p className="text-[11px] font-semibold">{entry.repository}</p>
                      <p className="text-muted-foreground text-[10px]">
                        {entry.importers.length} file(s) import this code
                        {entry.sharedServices.length
                          ? ` Â· shared services: ${entry.sharedServices.join(", ")}`
                          : ""}
                      </p>
                      <ul className="mt-1.5 divide-y divide-border/50">
                        {entry.importers.slice(0, 5).map((edge) => (
                          <li
                            key={edge.path}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="truncate font-mono text-[11px]">{edge.path}</span>
                            <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                              {edge.role}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  <p className="text-[11px]">
                    <span className="text-foreground font-semibold">
                      {detail.organizationImpact.totalImporters}
                    </span>{" "}
                    file(s) across{" "}
                    <span className="text-foreground font-semibold">
                      {detail.organizationImpact.repositories.length}
                    </span>{" "}
                    other repository(ies) depend on this code â€” a fix must consider all of them.
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground mt-3 text-[11px]">
                  No other team repository imports this code in the stored analyses.
                </p>
              )}
            </section>

            {/* fix it + mark solved */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Wrench className="size-4" /> Fix it
              </h3>
              <ol className="mt-2 space-y-1.5 text-[11px] leading-relaxed">
                <li>
                  <span className="font-semibold">1. Change:</span>{" "}
                  <span className="font-mono">
                    {detail.touchedPaths.slice(0, 6).join(", ") || "the files behind this issue"}
                  </span>
                </li>
                <li>
                  <span className="font-semibold">2. Update dependents:</span>{" "}
                  <span className="font-mono">
                    {detail.dependencies.direct
                      .slice(0, 6)
                      .map((item) => item.path)
                      .join(", ") || "none recorded"}
                  </span>
                </li>
                <li>
                  <span className="font-semibold">3. Run:</span>{" "}
                  <span className="font-mono">
                    {detail.dependencies.tests.slice(0, 5).join(", ") || "your test suite"}
                  </span>
                </li>
                <li>
                  <span className="font-semibold">4. Verify with the guard:</span> run blast_radius
                  with the exact before/after â€” blast level here is{" "}
                  <span className="font-semibold">{detail.impact.level}</span> (
                  {detail.impact.runtimeDependents} runtime dependent(s)). Only a clear verdict
                  means the issue is truly fixed.
                </li>
              </ol>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void markSolved()}
                  disabled={resolved || solving}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  <CheckCircle2 className="size-3.5" />
                  {resolved ? "Solved" : solving ? "Recordingâ€¦" : "Mark solved"}
                </button>
                {resolved && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
                    <Clock className="size-3" /> Resolved â€” pattern stored for the next change on
                    this path.
                  </span>
                )}
                {solveNote && (
                  <span className="text-muted-foreground text-[10px]">{solveNote}</span>
                )}
              </div>
              {resolved && (
                <p className="text-muted-foreground mt-3 flex items-start gap-2 text-[11px]">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  This resolution now shows in â€œCheck before changingâ€ whenever these files come up,
                  so the same issue does not silently return.
                </p>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}



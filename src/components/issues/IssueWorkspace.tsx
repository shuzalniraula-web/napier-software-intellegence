import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  ExternalLink,
  FileCode2,
  GitCommit,
  GitPullRequest,
  LoaderCircle,
  Network,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DependencyRibbon } from "@/components/graph/DependencyRibbon";
import {
  buildIssueDependencyModel,
  type DependencyModel,
} from "@/lib/dependency-model";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { ImpactStyleIssue, type IssueView } from "@/components/issues/ImpactStyleIssue";
import { PastErrorsTab } from "@/components/issues/PastErrorsTab";

/**
 * One issue, one workspace.
 *
 * Left: the problem itself — the issue, the files it lives in, and the real
 * source of the file you select, with the offending lines marked.
 *
 * Right: everything that explains it — who depends on the code, what a change
 * reaches, what history says broke here before, the root cause, the logic, and
 * a fix generated with all of that as context.
 *
 * Every file is a button. Clicking one loads that file's real source on the
 * left and keeps the right side's evidence in view, so you never lose the
 * question while you read the code that caused it.
 */

type Edge = { path: string; role: string; line: number };

type Detail = {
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
  linkedCommits: Array<{ sha: string; message: string; date: string; url: string; files: string[] }>;
  linkedPulls: Array<{ number: string; title: string; state: string; merged: boolean; url: string; files: string[] }>;
  touchedPaths: string[];
  dependencies: {
    direct: Edge[];
    directCount: number;
    micro: Edge[];
    tests: string[];
    services: string[];
    entrypoints: string[];
  };
  impact: { level: "Low" | "Moderate" | "High" | "Critical"; runtimeDependents: number; verdict: string };
  organizationImpact: {
    repositories: Array<{ repository: string; importers: Edge[]; sharedServices: string[] }>;
    totalImporters: number;
  };
  areas: Array<{ area: string; files: string[] }>;
  codeLink: string;
};

type EvidenceReport = {
  path?: string;
  repository?: string;
  sections?: Array<{ title: string; blurb?: string; lines: string[]; empty?: string }>;
  legacy?: {
    changeCount?: number;
    breakCount?: number;
    breakRate?: number;
    breakRatePercent?: number;
    riskLevel?: string;
    latestChange?: { message: string; sha: string; date: string } | null;
    outages?: Array<{ date: string; summary: string }>;
    comparisonToBaseRate?: number;
  } | null;
};

type FileEvidence = {
  evidence?: {
    path: string;
    content?: string;
    imports?: Array<{ target: string; line: number; resolved: boolean }>;
    commits?: unknown[];
  };
  error?: string;
};

type Generated = {
  success: boolean;
  generationSucceeded: boolean;
  fixedCode?: string;
  diff?: string;
  changedLines?: number;
  provider?: string | null;
  needsKey?: boolean;
  error?: string;
  validation?: { ok: boolean; reasons: string[]; parseError: string | null };
};

const TONE: Record<string, string> = {
  Critical: "border-rose-500/40 bg-rose-500/10 text-rose-400",
  High: "border-orange-500/40 bg-orange-500/10 text-orange-400",
  Moderate: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  Low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
};

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof FileCode2;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border bg-card/50 rounded-xl border p-4">
      <h3 className="flex items-center gap-2 text-xs font-semibold">
        <Icon className="text-primary size-3.5" /> {title}
      </h3>
      <div className="text-muted-foreground mt-2.5 space-y-1.5 text-[11px] leading-relaxed">
        {children}
      </div>
    </section>
  );
}

async function asJson<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok && data?.error) throw new Error(String(data.error));
  return data as T;
}

/**
 * Maps the issue API + the file's evidence report into the Impact page's view.
 * Every field is measured or explicitly absent; no invented numbers.
 */
function buildIssueView(
  detail: Detail,
  evidence: EvidenceReport | null,
  sourceCode: string,
): IssueView {
  const paths = detail.touchedPaths.length
    ? detail.touchedPaths
    : detail.areas.flatMap((area) => area.files);
  const legacy = evidence?.legacy ?? null;
  const recurrence = legacy?.breakCount ?? 0;
  const dates = (legacy?.outages ?? []).map((outage) => outage.date).filter(Boolean).sort();
  const checklist = [
    `Update the ${detail.dependencies.directCount} file(s) that use this code — every one depends on it.`,
    detail.dependencies.tests.length
      ? `Run the ${detail.dependencies.tests.length} covering test file(s) before you change it.`
      : "No covering test is stored for this path — write one before changing it.",
    recurrence
      ? `This path failed ${recurrence} time(s) before — run the safety check with your exact before/after before committing.`
      : "Run the safety check with your exact before/after before committing.",
    "Record the real outcome after the change lands, so the loop learns from it.",
    sourceCode.trim()
      ? "Read the file on the left with the offending lines marked, then change only what the issue names."
      : "Open the file on GitHub from the left panel — no source was returned for inline reading.",
  ];
  return {
    repository: detail.issue.repositoryFullName,
    number: detail.issue.number,
    title: detail.issue.title,
    body: detail.issue.body,
    state: detail.issue.state,
    url: detail.issue.url,
    paths,
    areas: detail.areas,
    dependents: detail.dependencies.direct,
    micro: detail.dependencies.micro,
    tests: detail.dependencies.tests,
    services: detail.dependencies.services,
    entrypoints: detail.dependencies.entrypoints,
    cycles: [],
    commits: detail.linkedCommits,
    pulls: detail.linkedPulls,
    impactLevel: detail.impact.level,
    dependentsCount: detail.dependencies.directCount || detail.impact.runtimeDependents,
    verdict: detail.impact.verdict,
    rootCause: legacy?.breakCount
      ? {
          title:
            legacy.riskLevel === "high" || legacy.riskLevel === "critical"
              ? "This path has broken more than the baseline allows"
              : "History disagrees with a confident guard here",
          lesson:
            `${legacy.changeCount ?? 0} changes to this path broke something after Napier called them safe. Raise scrutiny here — the recorded break rate is ${legacy.breakRatePercent ?? 0}%.`,
          kind: legacy.riskLevel ?? "unproven",
          confidence: 0,
          breakRate: legacy.breakRate ?? 0,
        }
      : null,
    failures: (legacy?.outages ?? []).map((outage) => ({
      at: outage.date,
      summary: outage.summary,
      severity: "critical",
      eventType: "recorded-outcome",
      source: detail.issue.repositoryFullName,
    })),
    recurrence,
    firstAt: dates[0] ?? legacy?.latestChange?.date ?? null,
    lastAt: dates[dates.length - 1] ?? legacy?.latestChange?.date ?? null,
    checklist,
  };
}

export function IssueWorkspace({
  workspaceId,
  repository,
  number,
}: {
  workspaceId: string;
  repository: string;
  number: string;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [evidence, setEvidence] = useState<EvidenceReport | null>(null);
  const [file, setFile] = useState<FileEvidence | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<Generated | null>(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState("");
  const [depModel, setDepModel] = useState<DependencyModel | null>(null);
  const [depLoading, setDepLoading] = useState(false);
  const [depError, setDepError] = useState("");

  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const detailSigRef = useRef("");

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError("");
      }
      try {
        const data = await asJson<Detail>(
          await fetch(
            `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?repo=${encodeURIComponent(repository)}&number=${encodeURIComponent(number)}`,
            { cache: "no-store" },
          ),
        );
        setLastSyncAt(new Date());
        const sig = [
          data.issue.updatedAt,
          data.issue.state,
          data.issue.comments,
          data.touchedPaths.join(","),
          data.linkedPulls.map((p) => `${p.number}:${p.state}:${p.files.join(",")}`).join("|"),
          data.linkedCommits.map((c) => c.sha).join("|"),
        ].join("::");
        if (silent && sig === detailSigRef.current) return; // unchanged: keep screen as-is
        detailSigRef.current = sig;
        setDetail(data);
        if (!silent) {
          const first = data.touchedPaths[0] ?? data.areas[0]?.files[0] ?? null;
          if (first) setSelected(first);
        }
      } catch (cause) {
        if (!silent)
          setError(cause instanceof Error ? cause.message : "Could not load this issue.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [workspaceId, repository, number],
  );

  useEffect(() => {
    void loadDetail(false);
  }, [loadDetail]);

  // Living issue page: silently re-read every 30s (paused while hidden);
  // a real upstream change swaps detail + ribbon in place, an unchanged
  // tick leaves the file you're reading untouched.
  useLiveRefresh(() => void loadDetail(true), 30_000);

  // The dependency ribbon lives in the blank lower-left under the source —
  // loaded automatically with the issue, no button, no overview detour.
  const loadDependencies = useCallback(
    async (d: Detail) => {
      setDepLoading(true);
      setDepError("");
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/context`,
          { cache: "no-store" },
        );
        const ctx = (await readJsonSafe(response)) as {
          repositories?: Array<{ repository_full_name: string; context: unknown }>;
          error?: string;
        } | null;
        if (!ctx)
          throw new Error(
            "Dependencies failed to load — the server returned an error page instead of data. Please try again.",
          );
        if (!response.ok) throw new Error(apiErrorMessage(ctx, response.status));
        setDepModel(
          buildIssueDependencyModel(
            {
              title: d.issue.title,
              number: d.issue.number,
              state: d.issue.state,
              repoFull: d.issue.repositoryFullName,
              touched: d.touchedPaths,
              extra: [
                ...d.linkedPulls.flatMap((p) => p.files),
                ...d.linkedCommits.flatMap((c) => c.files),
              ],
              body: d.issue.body,
            },
            ctx.repositories ?? [],
          ),
        );
      } catch (cause) {
        setDepError(
          cause instanceof Error ? cause.message : "Could not load dependencies for this issue.",
        );
      } finally {
        setDepLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (detail) void loadDependencies(detail);
  }, [detail, loadDependencies]);

  // Root cause / history for the file being read.
  useEffect(() => {
    if (!selected || !repository) return;
    let alive = true;
    setEvidence(null);
    fetch(
      `/api/Napier/evidence?repository=${encodeURIComponent(repository)}&path=${encodeURIComponent(selected)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && data) setEvidence(data as EvidenceReport);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [selected, repository]);

  // The real source of the file being read.
  useEffect(() => {
    if (!selected || !repository) return;
    let alive = true;
    setFile(null);
    const [owner, repo] = repository.split("/");
    const params = new URLSearchParams({
      owner: owner ?? "",
      repo: repo ?? "",
      path: selected,
      branch: "main",
    });
    fetch(`/api/integrations/github/file-evidence?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && data) setFile(data as FileEvidence);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [selected, repository]);

  const allFiles = useMemo(() => {
    const out = new Set<string>(detail?.touchedPaths ?? []);
    for (const area of detail?.areas ?? []) for (const path of area.files) out.add(path);
    return [...out].sort();
  }, [detail]);

  const source = file?.evidence?.content ?? "";
  const lines = source.split("\n");
  const flaggedLines = new Set<number>();
  for (const edge of detail?.dependencies.direct ?? []) {
    if (edge.path === selected && edge.line > 0) flaggedLines.add(edge.line);
  }
  for (const commit of detail?.linkedCommits ?? []) {
    if (!commit.files.includes(selected ?? "")) continue;
  }

  const generateFix = async () => {
    if (!selected || !source.trim()) {
      setError("Open a file with source first — the fix needs the real code as context.");
      return;
    }
    setFixing(true);
    setFixed(null);
    try {
      const data = await asJson<Generated>(
        await fetch("/api/self/fix/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            patternId: `issue-${number}`,
            patternName: detail?.issue.title ?? "Fix reported issue",
            severity: (detail?.impact.level ?? "Moderate").toLowerCase(),
            filePath: selected,
            codeContext: source,
            // Everything the panel knows, sent as background — the model sees
            // why this file matters before it edits it. The validator still
            // diffs only against the real source above.
            extraContext: [
              `Issue: ${detail?.issue.title ?? ""}`,
              `Issue body: ${(detail?.issue.body ?? "").slice(0, 800)}`,
              `Direct dependents (${detail?.dependencies.directCount ?? 0}): ${(detail?.dependencies.direct ?? []).slice(0, 12).map((e) => `${e.path}${e.line ? `:${e.line}` : ""}`).join(", ") || "none recorded"}`,
              `Micro-dependencies: ${(detail?.dependencies.micro ?? []).slice(0, 12).map((e) => e.path).join(", ") || "none recorded"}`,
              `Entry points: ${(detail?.dependencies.entrypoints ?? []).slice(0, 10).join(", ") || "none recorded"}`,
              `Services: ${(detail?.dependencies.services ?? []).slice(0, 10).join(", ") || "none recorded"}`,
              `Tests that cover this: ${(detail?.dependencies.tests ?? []).slice(0, 10).join(", ") || "none recorded"}`,
              `Risk: ${detail?.impact.level ?? "unknown"}, ${detail?.impact.runtimeDependents ?? 0} file(s) use this code. ${detail?.impact.verdict ?? ""}`,
              `Other repositories using this code: ${(detail?.organizationImpact.repositories ?? []).map((r) => `${r.repository} (${r.importers.length} file(s))`).join("; ") || "none recorded"}`,
              `Recorded history on this path: ${evidence?.legacy ? `${evidence.legacy.changeCount ?? 0} changes, ${evidence.legacy.breakCount ?? 0} breaks, ${evidence.legacy.breakRatePercent ?? 0}% break rate${evidence.legacy.riskLevel ? `, ${evidence.legacy.riskLevel} risk` : ""}` : "no outcomes recorded"}`,
              `Past failures: ${(evidence?.legacy?.outages ?? []).map((o) => `${o.date}: ${o.summary}`).join("; ") || "none recorded"}`,
              `Last change: ${evidence?.legacy?.latestChange ? `${evidence.legacy.latestChange.message} (${evidence.legacy.latestChange.sha.slice(0, 8)})` : "not recorded"}`,
            ].filter(Boolean).join("\n"),
          }),
        }),
      );
      setFixed(data);
      if (!data.generationSucceeded && !data.needsKey) {
        setError(data.error ?? "No usable fix was generated.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Fix generation failed.");
    } finally {
      setFixing(false);
    }
  };

  const applyFix = async () => {
    if (!fixed?.fixedCode || !selected) return;
    setApplying(true);
    setApplied("");
    try {
      const data = await asJson<{
        persisted?: boolean;
        github?: { applied?: boolean; status?: string; pullRequest?: { url?: string } | null; error?: string };
        error?: string;
      }>(
        await fetch("/api/self/fix/apply", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            patternId: `issue-${number}`,
            patternName: detail?.issue.title ?? "Fix reported issue",
            originalCode: source,
            fixedCode: fixed.fixedCode,
            filePath: selected,
            repositoryFullName: repository,
            appliedBy: "llm",
            createPullRequest: true,
          }),
        }),
      );
      setApplied(
        data.github?.applied
          ? `Committed and opened a pull request: ${data.github.pullRequest?.url ?? data.github.status}`
          : data.github?.error ?? data.error ?? "Not written — review the response.",
      );
    } catch (cause) {
      setApplied(cause instanceof Error ? cause.message : "Apply failed.");
    } finally {
      setApplying(false);
    }
  };

  if (loading) {
    return (
      <main className="bg-background flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <LoaderCircle className="size-4 animate-spin" /> Reading the issue, its code and its history…
        </p>
      </main>
    );
  }

  if (error && !detail) {
    return (
      <main className="bg-background flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <p role="alert" className="text-sm text-rose-400">{error}</p>
        <Link to="/graph" className="text-primary inline-flex items-center gap-1 text-xs">
          <ArrowLeft className="size-3" /> Back to the graph
        </Link>
      </main>
    );
  }

  if (!detail) return null;

  return (
    <main className="bg-background text-foreground flex min-h-screen flex-col">
      <header className="border-border bg-background/95 sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/graph" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs">
          <ArrowLeft className="size-3" /> Graph
        </Link>
        <span className="text-muted-foreground font-mono text-[10px]">
          {repository} #{number}
        </span>
        <span className={cn("rounded-full border px-2.5 py-1 text-[10px] font-bold", TONE[detail.impact.level])}>
          {detail.impact.level} risk · used by {detail.impact.runtimeDependents} file(s)
        </span>
        {lastSyncAt && (
          <span className="flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
            Live · synced {lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
        <a href={detail.issue.url} target="_blank" rel="noreferrer" className="text-primary ml-auto inline-flex items-center gap-1 text-[11px]">
          Open on GitHub <ExternalLink className="size-3" />
        </a>
      </header>

      <div className="mx-auto grid w-full max-w-[1600px] flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,42%)_minmax(0,58%)] lg:p-6">
        {/* LEFT — the problem and the code that caused it */}
        <div className="min-w-0 space-y-4">
          <section className="border-border bg-card/50 rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2 py-0.5 text-[10px]", detail.issue.state === "open" ? "bg-emerald-500/10 text-emerald-400" : "bg-muted text-muted-foreground")}>
                {detail.issue.state}
              </span>
              {detail.issue.labels.map((label) => (
                <span key={label} className="border-border rounded-full border px-2 py-0.5 text-[10px]">{label}</span>
              ))}
            </div>
            <h1 className="mt-2 text-lg font-semibold leading-snug">{detail.issue.title}</h1>
            <p className="text-muted-foreground mt-1 text-[10px]">
              opened by @{detail.issue.author} · {detail.issue.comments} comment(s) · updated{" "}
              {new Date(detail.issue.updatedAt).toLocaleDateString()}
            </p>
            {detail.issue.body && (
              <p className="text-muted-foreground mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed">
                {detail.issue.body}
              </p>
            )}
          </section>

          <Section icon={FileCode2} title="Files behind this issue — click one to read its code">
            {allFiles.length ? (
              <div className="flex flex-wrap gap-1.5">
                {allFiles.map((path) => (
                  <button
                    key={path}
                    type="button"
                    onClick={() => setSelected(path)}
                    className={cn(
                      "max-w-full truncate rounded-full border px-2.5 py-1 text-left font-mono text-[10px] transition-colors",
                      selected === path
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border bg-background hover:border-primary/40 hover:text-foreground",
                    )}
                    title={path}
                  >
                    {path}
                  </button>
                ))}
              </div>
            ) : (
              <p>No files were mapped to this issue.</p>
            )}
          </Section>

          {selected ? (
          <section className="border-border bg-card/50 min-w-0 rounded-xl border">
            <div className="border-border flex items-center justify-between gap-2 border-b p-3">
              <p className="min-w-0 truncate font-mono text-[11px] font-semibold">{selected}</p>
              <a
                href={`${detail.codeLink.replace(/\/$/, "")}/${selected}`}
                target="_blank"
                rel="noreferrer"
                className="text-primary inline-flex shrink-0 items-center gap-1 text-[10px]"
              >
                On GitHub <ExternalLink className="size-3" />
              </a>
            </div>
            {!source ? (
              <p className="text-muted-foreground p-4 text-[11px]">
                {file?.error ?? "No source was returned for this file."}
              </p>
            ) : (
              <div className="max-h-[52vh] overflow-auto">
                {lines.map((line, index) => {
                  const n = index + 1;
                  return (
                    <div
                      key={n}
                      className={cn(
                        "flex gap-3 px-3 font-mono text-[10px] leading-[1.55]",
                        flaggedLines.has(n) ? "bg-amber-500/10 text-amber-200" : "hover:bg-background/40",
                      )}
                    >
                      <span className="text-muted-foreground w-8 shrink-0 select-none text-right">{n}</span>
                      <span className="min-w-0 whitespace-pre-wrap">{line || " "}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          ) : allFiles.length ? (
            <p className="text-muted-foreground px-1 text-[11px]">
              Pick a file above to read its code here.
            </p>
          ) : null}

        </div>

        {/* RIGHT — dependencies, impact, root cause, history, logic, fix */}
        <div className="min-w-0 space-y-4">
          <ImpactStyleIssue view={buildIssueView(detail, evidence, source)} />

          {/* Past errors sit directly below the open issue, with the same
              Impact-style detail behind each row. */}
          <PastErrorsTab repository={detail.issue.repositoryFullName} />

          <section className="border-border bg-card/50 rounded-xl border p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              Fix it
            </h2>
            <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
              Napier reads the issue, the real source on the left, everything that depends on the
              touched files, and the recorded history. The answer is checked against the real
              source before it's called a fix.
            </p>
            <button
              type="button"
              onClick={() => void generateFix()}
              disabled={fixing || !source.trim()}
              className="bg-primary text-primary-foreground mt-3 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {fixing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Wrench className="size-3.5" />}
              {fixing ? "Generating a fix…" : "Fix now"}
            </button>
            {fixed?.generationSucceeded && fixed.fixedCode && (
              <div className="mt-3 space-y-2">
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                  <CheckCircle2 className="size-3.5" /> Validated fix · {fixed.changedLines ?? 0} line(s) changed
                  {fixed.provider ? ` · ${fixed.provider}` : ""}
                </p>
                <pre className="border-border max-h-56 overflow-auto rounded-lg border bg-black/20 p-2 font-mono text-[10px] whitespace-pre-wrap">
                  {fixed.diff || fixed.fixedCode}
                </pre>
                <button
                  type="button"
                  onClick={() => void applyFix()}
                  disabled={applying}
                  className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {applying ? <LoaderCircle className="size-3.5 animate-spin" /> : <GitPullRequest className="size-3.5" />}
                  {applying ? "Opening the pull request…" : "Apply and open a PR"}
                </button>
                {applied && <p className="text-[11px]">{applied}</p>}
              </div>
            )}
            {fixed && !fixed.generationSucceeded && fixed.error && (
              <p className="mt-2 text-[11px] text-amber-300">{fixed.error}</p>
            )}
          </section>
        </div>

        {/* ONE graph place: full width, for whatever issue is open. */}
        <div className="border-border bg-card/50 relative h-[520px] overflow-hidden rounded-xl border lg:col-span-2">
          {depLoading ? (
            <div className="grid h-full place-items-center">
              <p className="text-muted-foreground flex items-center gap-2 text-[11px]">
                <LoaderCircle className="size-4 animate-spin" /> Tracing this issue's
                connections…
              </p>
            </div>
          ) : depError ? (
            <p role="alert" className="text-destructive p-4 text-[11px]">
              {depError}
            </p>
          ) : depModel ? (
            depModel.total > 0 ? (
              <DependencyRibbon model={depModel} onClose={() => setDepModel(null)} />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center">
                <div>
                  <p className="text-sm font-medium">The graph for this issue</p>
                  <p className="text-muted-foreground mt-1 text-[11px]">
                    No connections found yet for this issue.
                  </p>
                </div>
              </div>
            )
          ) : (
            <div className="grid h-full place-items-center px-6 text-center">
              <div>
                <p className="text-sm font-medium">The graph for this issue</p>
                <p className="text-muted-foreground mt-1 text-[11px]">
                  Closed. Open it again to see how this issue connects to the code.
                </p>
                <button
                  type="button"
                  onClick={() => void loadDependencies(detail)}
                  className="border-border hover:border-primary/40 mt-3 rounded-full border px-4 py-1.5 text-[11px] font-medium transition-colors"
                >
                  Show the graph
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

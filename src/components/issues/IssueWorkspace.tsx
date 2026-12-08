import { useCallback, useEffect, useMemo, useState } from "react";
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
  Sparkles,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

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

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await asJson<Detail>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?repo=${encodeURIComponent(repository)}&number=${encodeURIComponent(number)}`,
        ),
      );
      setDetail(data);
      const first = data.touchedPaths[0] ?? data.areas[0]?.files[0] ?? null;
      if (first) setSelected(first);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this issue.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, repository, number]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  // Root cause / history for the file being read.
  useEffect(() => {
    if (!selected || !repository) return;
    let alive = true;
    setEvidence(null);
    fetch(
      `/api/nykst/evidence?repository=${encodeURIComponent(repository)}&path=${encodeURIComponent(selected)}`,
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
              `Impact: ${detail?.impact.level ?? "unknown"}, ${detail?.impact.runtimeDependents ?? 0} runtime dependents. ${detail?.impact.verdict ?? ""}`,
              `Other repositories importing this code: ${(detail?.organizationImpact.repositories ?? []).map((r) => `${r.repository} (${r.importers.length} importers)`).join("; ") || "none recorded"}`,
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
          {detail.impact.level} impact · {detail.impact.runtimeDependents} dependents
        </span>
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

          <section className="border-border bg-card/50 min-w-0 rounded-xl border">
            <div className="border-border flex items-center justify-between gap-2 border-b p-3">
              <p className="min-w-0 truncate font-mono text-[11px] font-semibold">{selected ?? "No file selected"}</p>
              {selected && (
                <a
                  href={`${detail.codeLink.replace(/\/$/, "")}/${selected}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary inline-flex shrink-0 items-center gap-1 text-[10px]"
                >
                  On GitHub <ExternalLink className="size-3" />
                </a>
              )}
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
        </div>

        {/* RIGHT — dependencies, impact, root cause, history, logic, fix */}
        <div className="min-w-0 space-y-4">
          <Section icon={Network} title="Dependencies of the affected code">
            <p className="font-semibold">Direct dependents · {detail.dependencies.directCount}</p>
            {detail.dependencies.direct.length ? (
              detail.dependencies.direct.slice(0, 10).map((edge, i) => (
                <button key={i} type="button" onClick={() => setSelected(edge.path)} className="flex w-full items-center justify-between gap-2 text-left hover:text-primary">
                  <span className="min-w-0 truncate font-mono text-[10px]">{edge.path}{edge.line ? `:${edge.line}` : ""}</span>
                  <span className="text-muted-foreground shrink-0 text-[9px]">{edge.role}</span>
                </button>
              ))
            ) : (
              <p>No stored importers.</p>
            )}
            <p className="font-semibold pt-1">Micro-dependencies · {detail.dependencies.micro.length}</p>
            {detail.dependencies.micro.slice(0, 8).map((edge, i) => (
              <button key={i} type="button" onClick={() => setSelected(edge.path)} className="flex w-full items-center justify-between gap-2 text-left hover:text-primary">
                <span className="min-w-0 truncate font-mono text-[10px]">{edge.path}</span>
                <span className="text-muted-foreground shrink-0 text-[9px]">{edge.role}</span>
              </button>
            ))}
            {(detail.dependencies.tests.length > 0 || detail.dependencies.services.length > 0 || detail.dependencies.entrypoints.length > 0) && (
              <p className="pt-1">
                {detail.dependencies.entrypoints.length} endpoint(s) · {detail.dependencies.services.length} service(s) · {detail.dependencies.tests.length} test(s)
              </p>
            )}
          </Section>

          <Section icon={ShieldAlert} title="Impact — what a change here reaches">
            <p>{detail.impact.verdict}</p>
            <p className="font-semibold text-foreground">{detail.impact.level} · {detail.impact.runtimeDependents} runtime dependent(s)</p>
            {detail.organizationImpact.repositories.length > 0 ? (
              detail.organizationImpact.repositories.map((entry) => (
                <p key={entry.repository}>
                  <span className="text-foreground font-medium">{entry.repository}</span> · {entry.importers.length} importer(s)
                  {entry.sharedServices.length ? ` · ${entry.sharedServices.join(", ")}` : ""}
                </p>
              ))
            ) : (
              <p>No other team repository imports this code in the stored analyses.</p>
            )}
          </Section>

          <Section icon={CircleDot} title="Root cause · failure pattern · was this seen before">
            {evidence?.legacy ? (
              <>
                <p>
                  <span className="text-foreground font-semibold">{evidence.legacy.changeCount ?? 0}</span> change(s) on this path ·{" "}
                  <span className="text-foreground font-semibold">{evidence.legacy.breakCount ?? 0}</span> break(s) ·{" "}
                  <span className="text-foreground font-semibold">{evidence.legacy.breakRatePercent ?? 0}%</span> break rate
                  {evidence.legacy.riskLevel ? ` · ${evidence.legacy.riskLevel} risk` : ""}
                </p>
                {evidence.legacy.latestChange && (
                  <p className="font-mono text-[10px]">Last change: {evidence.legacy.latestChange.message} ({evidence.legacy.latestChange.sha.slice(0, 8)})</p>
                )}
                {evidence.legacy.outages && evidence.legacy.outages.length > 0 ? (
                  evidence.legacy.outages.map((outage, i) => (
                    <p key={i} className="text-amber-300">Failed on {outage.date}: {outage.summary}</p>
                  ))
                ) : (
                  <p>No recorded outage on this path.</p>
                )}
              </>
            ) : (
              <p>No stored outcome history for this path — Nykst stays neutral until CI reports a result.</p>
            )}
            {detail.linkedCommits.length > 0 && (
              <div className="pt-1">
                <p className="font-semibold text-foreground">The code that created or closed it</p>
                {detail.linkedCommits.slice(0, 5).map((commit) => (
                  <a key={commit.sha} href={commit.url} target="_blank" rel="noreferrer" className="flex flex-col hover:text-primary">
                    <span className="font-mono text-[10px]">{commit.sha.slice(0, 8)} · {commit.message}</span>
                    {commit.files.slice(0, 3).map((path) => (
                      <button key={path} type="button" onClick={(e) => { e.preventDefault(); setSelected(path); }} className="text-left font-mono text-[10px] text-muted-foreground hover:text-primary">
                        ↳ {path}
                      </button>
                    ))}
                  </a>
                ))}
              </div>
            )}
          </Section>

          <Section icon={Brain} title="The logic — how the failure travels">
            <p>
              This issue touches {allFiles.length} file(s). Those files are imported by{" "}
              <span className="text-foreground font-medium">{detail.dependencies.directCount}</span> dependent file(s), which
              themselves import {detail.dependencies.micro.length} other file(s)
              {detail.dependencies.entrypoints.length > 0
                ? ` — and the chain reaches ${detail.dependencies.entrypoints.length} page/API entry point(s)`
                : ""}
              {detail.dependencies.services.length > 0
                ? ` and ${detail.dependencies.services.length} service(s)`
                : ""}
              . A change in the touched code propagates through those importers to these endpoints; anything upstream of them breaks with it.
            </p>
          </Section>

          <Section icon={Sparkles} title="Fix now — with all of this as context">
            <p>
              Nykst sends the issue, the real source of {selected ?? "the file"}, its dependencies, the impact and the recorded
              history to the model. The answer is parsed and diffed before it is called a fix.
            </p>
            <button
              type="button"
              onClick={() => void generateFix()}
              disabled={fixing || !source.trim()}
              className="bg-primary text-primary-foreground mt-1 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {fixing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Wrench className="size-3.5" />}
              {fixing ? "Generating a fix…" : "Fix now"}
            </button>
            {fixed?.generationSucceeded && fixed.fixedCode && (
              <div className="space-y-2 pt-1">
                <p className="flex items-center gap-1.5 text-emerald-400">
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
              <p className="text-amber-300">{fixed.error}</p>
            )}
          </Section>

          <Section icon={GitCommit} title="Pull requests that touched this">
            {detail.linkedPulls.length ? (
              detail.linkedPulls.slice(0, 6).map((pull) => (
                <a key={pull.number} href={pull.url} target="_blank" rel="noreferrer" className="flex items-center justify-between hover:text-primary">
                  <span className="truncate">#{pull.number} {pull.title}</span>
                  <span className="text-muted-foreground shrink-0 text-[9px]">{pull.state}</span>
                </a>
              ))
            ) : (
              <p>No pull request linked to this issue.</p>
            )}
          </Section>
        </div>
      </div>
    </main>
  );
}

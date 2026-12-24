import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Clock, FileCode2, GitCommitHorizontal, AlertTriangle, Network, History } from "lucide-react";

type RepoFile = { path?: string };
type RepoCommit = { sha?: string; message?: string; author?: string; date?: string; files?: string[] };
type RepoIssue = { title?: string; body?: string; labels?: string[]; html_url?: string; state?: string; number?: number; created_at?: string; updated_at?: string };
type DepEdge = { from?: string; to?: string; kind?: string };
type Snapshot = {
  repository?: { full_name?: string; default_branch?: string; html_url?: string };
  commits?: RepoCommit[];
  issues?: RepoIssue[];
  files?: RepoFile[];
  dependency_graph?: { edges?: DepEdge[] };
  history?: { commits?: RepoCommit[]; pullRequests?: Array<{ number?: number; title?: string; state?: string; merged?: boolean; created_at?: string; merged_at?: string; head?: string; base?: string; html_url?: string }> };
  analysis?: { files?: Array<{ path: string; imports?: Array<{ target?: string | null }> }> };
};

export const Route = createFileRoute("/buildspace/recent-change")({
  component: RecentChangePage,
  validateSearch: (search: Record<string, unknown>) => ({
    repo: typeof search["repo"] === "string" ? (search["repo"] as string) : "",
    sha: typeof search["sha"] === "string" ? (search["sha"] as string) : "",
  }),
});

function asText(v: unknown) { return typeof v === "string" ? v : ""; }
function asList(v: unknown) { return Array.isArray(v) ? v : []; }
function shortSha(sha: string) { return sha.slice(0, 7); }
function fmtDate(value?: string) {
  if (!value) return "Unknown time";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}
function normPath(p: string) { return p.replace(/\\/g, "/").replace(/^\.?\//, ""); }
function pathMatches(file: string, target: string) {
  const f = normPath(file);
  const t = normPath(target);
  return f === t || f.startsWith(t + "/") || t.startsWith(f + "/");
}

function RecentChangePage() {
  const { repo, sha } = Route.useSearch();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSha, setSelectedSha] = useState<string>(sha);

  useEffect(() => { setSelectedSha(sha); }, [sha]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch("/api/integrations/github/latest", { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as { ingestion?: { payload?: Snapshot; repository_full_name?: string } | null } | null;
        if (!active) return;
        const payload = data?.ingestion?.payload ?? null;
        setSnapshot(payload);
        setError(null);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Could not load recent changes."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const commits = useMemo(() => {
    const raw = (snapshot?.history?.commits?.length ? snapshot.history.commits : snapshot?.commits) ?? [];
    return raw.map((c) => ({
      sha: asText(c.sha),
      message: asText(c.message) || "No message",
      author: asText(c.author) || "Unknown",
      date: asText(c.date),
      files: asList(c.files).map((f) => asText(f)).filter(Boolean),
    })).filter((c) => c.sha || c.message);
  }, [snapshot]);

  const selected = useMemo(() => commits.find((c) => c.sha === selectedSha) ?? commits[0] ?? null, [commits, selectedSha]);

  const allEdges = useMemo(() => {
    const fromGraph = (snapshot?.dependency_graph?.edges ?? []).map((e) => ({ from: normPath(asText(e.from)), to: normPath(asText(e.to)) })).filter((e) => e.from && e.to);
    if (fromGraph.length) return fromGraph;
    const fromAnalysis: Array<{ from: string; to: string }> = [];
    for (const f of snapshot?.analysis?.files ?? []) {
      for (const imp of f.imports ?? []) {
        const to = normPath(asText(imp.target));
        if (to) fromAnalysis.push({ from: normPath(f.path), to });
      }
    }
    return fromAnalysis;
  }, [snapshot]);

  const detail = useMemo(() => {
    if (!selected) return null;
    const changed = selected.files.map(normPath);
    const dependents = new Set<string>();
    const dependsOn = new Set<string>();
    for (const edge of allEdges) {
      if (changed.some((f) => pathMatches(edge.to, f) || pathMatches(f, edge.to))) dependents.add(edge.from);
      if (changed.some((f) => pathMatches(edge.from, f) || pathMatches(f, edge.from))) dependsOn.add(edge.to);
    }
    for (const f of changed) { dependents.delete(f); dependsOn.delete(f); }

    const issues = (snapshot?.issues ?? []).map((issue) => ({
      title: asText(issue.title) || "Untitled issue",
      state: asText(issue.state) || "open",
      url: asText(issue.html_url),
      number: typeof issue.number === "number" ? issue.number : undefined,
      body: asText(issue.body),
    }));
    const likelyAffectedIssues = issues.filter((issue) => {
      const hay = `${issue.title} ${issue.body}`.toLowerCase();
      return changed.some((f) => {
        const base = f.split("/").pop()?.toLowerCase() ?? f.toLowerCase();
        const dir = f.split("/").slice(0, -1).join("/").toLowerCase();
        return hay.includes(f.toLowerCase()) || (base.length > 3 && hay.includes(base)) || (dir.length > 3 && hay.includes(dir));
      });
    });

    const legacyHistory = commits.filter((c) => c.sha !== selected.sha && c.files.some((f) => changed.some((ch) => pathMatches(f, ch) || pathMatches(ch, f)))).slice(0, 8);

    const impact = {
      changedCount: changed.length,
      dependentCount: dependents.size,
      dependsOnCount: dependsOn.size,
      issueCount: likelyAffectedIssues.length,
    };
    return {
      changed,
      dependents: [...dependents].slice(0, 20),
      dependsOn: [...dependsOn].slice(0, 20),
      likelyAffectedIssues: likelyAffectedIssues.slice(0, 10),
      legacyHistory,
      impact,
    };
  }, [selected, allEdges, snapshot, commits]);

  const repoName = repo || snapshot?.repository?.full_name || "Repository";

  if (loading) {
    return <main className="min-h-screen bg-background px-6 py-10 text-foreground"><p className="text-sm text-muted-foreground">Loading recent changes…</p></main>;
  }

  if (!snapshot) {
    return (
      <main className="min-h-screen bg-background px-6 py-10 text-foreground">
        <div className="mx-auto max-w-3xl space-y-4">
          <Link to="/graph" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm"><ArrowLeft className="size-4" /> Back to workspace</Link>
          <h1 className="text-2xl font-semibold">Recent change</h1>
          <p className="text-muted-foreground text-sm">Connect GitHub first to see real recent changes for your repository.</p>
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
          <a href="/api/integrations/github/start?step=authorize" className="bg-primary text-primary-foreground inline-flex rounded-lg px-4 py-2 text-sm font-semibold">Connect GitHub</a>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background px-6 py-8 text-foreground">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link to="/graph" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm"><ArrowLeft className="size-4" /> Back to workspace</Link>
            <p className="text-primary font-mono text-[11px] tracking-wide">BUILDSPACE / RECENT CHANGE</p>
            <h1 className="text-2xl font-semibold tracking-tight">Recent change</h1>
            <p className="text-muted-foreground text-sm">Real recent changes from {repoName}. Click a change to see its prompt/message, files, dependency, impact, likely affected issues, and legacy history.</p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
          <section className="border-border bg-card/40 rounded-2xl border p-3">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Recent changes</h2>
              <span className="text-muted-foreground text-[11px]">{commits.length}</span>
            </div>
            {commits.length === 0 ? (
              <p className="text-muted-foreground text-sm">No recent commits found in the connected snapshot.</p>
            ) : (
              <div className="space-y-2">
                {commits.slice(0, 30).map((c) => {
                  const active = selected?.sha === c.sha;
                  return (
                    <button
                      key={c.sha || c.message + c.date}
                      type="button"
                      onClick={() => setSelectedSha(c.sha)}
                      className={`w-full rounded-xl border px-3 py-3 text-left transition-colors ${active ? "border-primary/40 bg-primary/5" : "border-border hover:bg-surface/60"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-2 text-[13px] font-medium text-foreground">{c.message}</p>
                        <ChevronRight className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                      </div>
                      <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                        <span className="inline-flex items-center gap-1"><GitCommitHorizontal className="size-3" />{shortSha(c.sha)}</span>
                        <span className="inline-flex items-center gap-1"><Clock className="size-3" />{fmtDate(c.date)}</span>
                        <span>{c.files.length} file(s)</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="border-border bg-card/40 rounded-2xl border p-5">
            {!selected || !detail ? (
              <p className="text-muted-foreground text-sm">Select a change to see its details.</p>
            ) : (
              <div className="space-y-5">
                <div>
                  <p className="text-primary font-mono text-[11px] tracking-wide">CHANGE DETAIL</p>
                  <p className="text-muted-foreground mt-2 text-[11px] font-medium uppercase tracking-wide">Prompt / message</p>
                  <h2 className="mt-1 text-xl font-semibold">{selected.message}</h2>
                  <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <span className="inline-flex items-center gap-1"><GitCommitHorizontal className="size-3.5" />{selected.sha}</span>
                    <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{fmtDate(selected.date)}</span>
                    <span>{selected.author}</span>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="border-border bg-background/60 rounded-xl border p-3"><p className="text-muted-foreground text-[10px]">Changed files</p><p className="mt-1 text-lg font-semibold">{detail.impact.changedCount}</p></div>
                  <div className="border-border bg-background/60 rounded-xl border p-3"><p className="text-muted-foreground text-[10px]">Dependents (impact)</p><p className="mt-1 text-lg font-semibold">{detail.impact.dependentCount}</p></div>
                  <div className="border-border bg-background/60 rounded-xl border p-3"><p className="text-muted-foreground text-[10px]">Depends on</p><p className="mt-1 text-lg font-semibold">{detail.impact.dependsOnCount}</p></div>
                  <div className="border-border bg-background/60 rounded-xl border p-3"><p className="text-muted-foreground text-[10px]">Likely affected issues</p><p className="mt-1 text-lg font-semibold">{detail.impact.issueCount}</p></div>
                </div>

                <div className="space-y-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><FileCode2 className="size-4 text-primary" /> What part changed</h3>
                  {detail.changed.length === 0 ? <p className="text-muted-foreground text-sm">No changed files recorded for this change.</p> : (
                    <ul className="space-y-1">{detail.changed.map((f) => <li key={f} className="text-muted-foreground font-mono text-[11px]">{f}</li>)}</ul>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><Network className="size-4 text-primary" /> Dependency / impact</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground mb-1 text-[11px]">Files that depend on this change</p>
                      {detail.dependents.length === 0 ? <p className="text-muted-foreground text-[11px]">No dependents found in the dependency graph.</p> : <ul className="space-y-1">{detail.dependents.map((f) => <li key={f} className="text-muted-foreground font-mono text-[11px]">{f}</li>)}</ul>}
                    </div>
                    <div>
                      <p className="text-muted-foreground mb-1 text-[11px]">This change depends on</p>
                      {detail.dependsOn.length === 0 ? <p className="text-muted-foreground text-[11px]">No dependencies found in the dependency graph.</p> : <ul className="space-y-1">{detail.dependsOn.map((f) => <li key={f} className="text-muted-foreground font-mono text-[11px]">{f}</li>)}</ul>}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="size-4 text-primary" /> Likely affected issues</h3>
                  {detail.likelyAffectedIssues.length === 0 ? <p className="text-muted-foreground text-sm">No likely affected issues matched this change.</p> : (
                    <ul className="space-y-2">
                      {detail.likelyAffectedIssues.map((issue) => (
                        <li key={(issue.url || issue.title) + String(issue.number ?? "")} className="border-border bg-background/60 rounded-xl border p-3">
                          <p className="text-[13px] font-medium">{issue.title}</p>
                          <p className="text-muted-foreground mt-1 text-[11px]">{issue.state}{issue.number ? ` · #${issue.number}` : ""}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><History className="size-4 text-primary" /> Legacy history of this changed part</h3>
                  {detail.legacyHistory.length === 0 ? <p className="text-muted-foreground text-sm">No earlier commits found touching these files.</p> : (
                    <ul className="space-y-2">
                      {detail.legacyHistory.map((c) => (
                        <li key={c.sha} className="border-border bg-background/60 rounded-xl border p-3">
                          <p className="text-[13px] font-medium">{c.message}</p>
                          <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
                            <span>{shortSha(c.sha)}</span>
                            <span>{fmtDate(c.date)}</span>
                            <span>{c.author}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

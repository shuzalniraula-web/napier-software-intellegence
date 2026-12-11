import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CircleAlert,
  ExternalLink,
  FileCode2,
  GitCommit,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { issuePriority } from "@/lib/issue-priority";

type WorkspaceIssue = {
  repository_full_name: string;
  issue_id: string;
  issue_number: string;
  title: string;
  body: string;
  state: string;
  url: string;
  issue_updated_at: string;
  labels: unknown;
  is_pull_request: boolean;
  author_login: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  /** Files this issue actually touched — used for domain/path filtering. */
  touchedPaths: string[];
};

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
  impact: { level: "Low" | "Moderate" | "High" | "Critical"; runtimeDependents: number; verdict: string };
  organizationImpact: {
    repositories: Array<{ repository: string; importers: DependencyEdge[]; sharedServices: string[] }>;
    totalImporters: number;
  };
  areas: Array<{ area: string; files: string[] }>;
  codeLink: string;
};

type FixPlan = {
  issueNumber: string;
  issueTitle: string;
  repositoryFullName: string;
  createdAt: string;
  files: string[];
  dependents: string[];
  tests: string[];
  guardLevel: string;
};

const FIX_PLANS_KEY = "nykst:fix-plans:v1";

function readFixPlans(): FixPlan[] {
  try {
    const raw = localStorage.getItem(FIX_PLANS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FixPlan[]) : [];
  } catch {
    return [];
  }
}

function writeFixPlan(plan: FixPlan) {
  try {
    const current = readFixPlans().filter(
      (item) => !(item.repositoryFullName === plan.repositoryFullName && item.issueNumber === plan.issueNumber),
    );
    localStorage.setItem(FIX_PLANS_KEY, JSON.stringify([plan, ...current].slice(0, 50)));
  } catch {
    // A full or blocked localStorage must never break the panel.
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load issues.");
  return data as T;
}

function labelNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item : ((item as { name?: string })?.name ?? "")))
    .filter(Boolean);
}

function safeGithubUrl(issue: WorkspaceIssue) {
  try {
    const url = new URL(issue.url);
    const [owner, repo] = issue.repository_full_name.split("/");
    const prefix = `/${owner}/${repo}/${issue.is_pull_request ? "pull" : "issues"}/${issue.issue_number}`;
    return url.protocol === "https:" && url.hostname === "github.com" && url.pathname.startsWith(prefix)
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function shortDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toLocaleDateString();
}

const LEVEL_TONE: Record<string, string> = {
  Critical: "border-rose-500/40 bg-rose-500/10 text-rose-400",
  High: "border-orange-500/40 bg-orange-500/10 text-orange-400",
  Moderate: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  Low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
};

/** One dependency/impact block: who breaks, what it depends on, what it reaches. */
function DepRow({ edge, repo }: { edge: DependencyEdge; repo: string }) {
  const [owner, name] = repo.split("/");
  const href = `https://github.com/${owner}/${name}/blob/HEAD/${edge.path}`;
  return (
    <li className="flex items-center justify-between gap-2 py-1">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="truncate font-mono text-[11px] hover:text-primary"
      >
        {edge.path}
        {edge.line ? <span className="text-muted-foreground">:{edge.line}</span> : null}
      </a>
      <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px] text-muted-foreground">
        {edge.role}
      </span>
    </li>
  );
}

export function WorkspaceIssues({ workspaceId }: { workspaceId: string }) {
  const [issues, setIssues] = useState<WorkspaceIssue[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [source, setSource] = useState("");
  const [hint, setHint] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [repoFilter, setRepoFilter] = useState("all");
  const [domainFilter, setDomainFilter] = useState("all");

  // The open issue's full picture: code, dependencies, impact, PRs, commits.
  const [selected, setSelected] = useState<{ repo: string; number: string; title: string } | null>(null);
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [fixPlans, setFixPlans] = useState<FixPlan[]>([]);

  useEffect(() => {
    setFixPlans(readFixPlans());
  }, []);

  async function load(reset: boolean) {
    if (reset) setLoading(true);
    else setLoadingMore(true);
    setError("");
    try {
      const pageOffset = reset ? 0 : offset;
      const data = await readResponse<{
        issues: WorkspaceIssue[];
        nextOffset: number;
        hasMore: boolean;
        source?: string;
        hint?: string;
      }>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?offset=${pageOffset}`,
        ),
      );
      setIssues((current) => (reset ? data.issues : [...current, ...data.issues]));
      setOffset(data.nextOffset);
      setHasMore(data.hasMore);
      setSource(data.source ?? "");
      setHint(data.hint ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load issues.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    setIssues([]);
    setOffset(0);
    setSelected(null);
    setDetail(null);
    void load(true);
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/brief`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { topics?: string[] } | null) => setTopics(data?.topics ?? []))
      .catch(() => setTopics([]));
    // Reload only when the workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  // Domains: top-level directories that issues touch, with open/closed counts.
  // Clicking a domain shows only issues whose code lives in that part of the system.
  const domains = useMemo(() => {
    const map = new Map<string, { domain: string; total: number; open: number }>();
    for (const issue of issues) {
      for (const path of issue.touchedPaths) {
        const parts = path.split("/");
        const domain = parts.length > 1 ? parts.slice(0, -1).join("/") : "(root)";
        const row = map.get(domain) ?? { domain, total: 0, open: 0 };
        row.total += 1;
        if (issue.state.toLowerCase() === "open") row.open += 1;
        map.set(domain, row);
      }
    }
    return [...map.values()].sort((a, b) => b.open - a.open || a.domain.localeCompare(b.domain));
  }, [issues]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return issues
      .filter((issue) => {
        if (openOnly && issue.state.toLowerCase() !== "open") return false;
        if (repoFilter !== "all" && issue.repository_full_name !== repoFilter) return false;
        if (domainFilter !== "all") {
          const inDomain = issue.touchedPaths.some(
            (path) =>
              path === domainFilter || path.startsWith(`${domainFilter}/`) || path.startsWith(domainFilter + "/"),
          );
          if (!inDomain) return false;
        }
        return (
          !query ||
          `${issue.repository_full_name} ${issue.issue_number} ${issue.title} ${issue.body} ${issue.author_login}`
            .toLowerCase()
            .includes(query)
        );
      })
      .sort((a, b) => issuePriority(b, topics) - issuePriority(a, topics));
  }, [issues, openOnly, repoFilter, domainFilter, search, topics]);

  async function openIssue(issue: WorkspaceIssue) {
    setSelected({ repo: issue.repository_full_name, number: issue.issue_number, title: issue.title });
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const data = await readResponse<IssueDetail>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?repo=${encodeURIComponent(
            issue.repository_full_name,
          )}&number=${encodeURIComponent(issue.issue_number)}`,
        ),
      );
      setDetail(data);
    } catch (cause) {
      setDetailError(cause instanceof Error ? cause.message : "Could not load this issue.");
    } finally {
      setDetailLoading(false);
    }
  }

  function createFixPlan(detailValue: IssueDetail) {
    const plan: FixPlan = {
      issueNumber: detailValue.issue.number,
      issueTitle: detailValue.issue.title,
      repositoryFullName: detailValue.issue.repositoryFullName,
      createdAt: new Date().toISOString(),
      files: detailValue.touchedPaths.slice(0, 12),
      dependents: detailValue.dependencies.direct.slice(0, 12).map((item) => item.path),
      tests: detailValue.dependencies.tests.slice(0, 6),
      guardLevel: detailValue.impact.level,
    };
    writeFixPlan(plan);
    setFixPlans(readFixPlans());
  }

  // ---------- detail view ----------
  if (selected)
    return (
      <section className="overflow-hidden rounded-2xl border border-border bg-card/60">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setDetail(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-background"
          >
            <ArrowLeft className="size-3.5" /> All issues
          </button>
          {detail && (
            <span
              className={`rounded-full border px-3 py-1 text-[10px] font-semibold ${
                LEVEL_TONE[detail.impact.level] ?? "border-border text-muted-foreground"
              }`}
            >
              {detail.impact.level} impact · {detail.impact.runtimeDependents} runtime dependent(s)
            </span>
          )}
        </header>

        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Reading the issue, its commits and the
            import graph…
          </div>
        ) : detailError ? (
          <p role="alert" className="px-5 py-8 text-sm text-destructive">
            {detailError}
          </p>
        ) : detail ? (
          <div className="space-y-6 p-4 sm:p-5">
            {/* The issue itself */}
            <div className="space-y-2">
              <p className="text-muted-foreground text-[11px]">
                {detail.issue.repositoryFullName} · {detail.issue.isPullRequest ? "Pull request" : "Issue"} #
                {detail.issue.number} · opened by @{detail.issue.author} · {detail.issue.comments} comment(s)
              </p>
              <h2 className="flex items-center gap-2 text-lg font-semibold leading-snug">
                {detail.issue.title}
                {detail.issue.url && (
                  <a href={detail.issue.url} target="_blank" rel="noreferrer" className="text-primary">
                    <ExternalLink className="size-4" />
                  </a>
                )}
              </h2>
              {/* The full issue workspace is the same team-scoped data in a
                  two-column view: code on the left, dependencies, impact, root
                  cause and the context-rich fix on the right. It matters that
                  it is reachable from the team, where the cross-repository
                  consequence memory actually lives. */}
              <Link
                to="/issues/$workspaceId/$number"
                params={{ workspaceId, number: detail.issue.number }}
                search={{ repo: detail.issue.repositoryFullName }}
                className="text-primary inline-flex items-center gap-1 text-[11px] hover:underline"
              >
                Open full issue workspace <ArrowRight className="size-3" />
              </Link>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${
                    detail.issue.state === "open"
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {detail.issue.state}
                </span>
                {detail.issue.labels.map((label) => (
                  <span key={label} className="rounded-full border border-border px-2 py-0.5 text-[10px]">
                    {label}
                  </span>
                ))}
              </div>
              {detail.issue.body && (
                <p className="text-muted-foreground mt-2 line-clamp-6 text-xs leading-relaxed whitespace-pre-wrap">
                  {detail.issue.body}
                </p>
              )}
            </div>

            {/* WHERE the problem is — touched code grouped by area */}
            {detail.areas.length > 0 && (
              <section className="rounded-xl border border-border p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <FileCode2 className="size-4" /> Where the problem is
                </h3>
                <p className="text-muted-foreground mt-0.5 text-[11px]">
                  The code this issue actually touched, grouped by area of the codebase.
                </p>
                <div className="mt-3 space-y-2">
                  {detail.areas.map((area) => (
                    <div key={area.area} className="border-border/60 bg-background/40 rounded-lg border p-2.5">
                      <p className="font-mono text-[11px] font-semibold">
                        {area.area} · {area.files.length} file(s)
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

            {/* The code behind this issue */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <GitCommit className="size-4" /> The code behind this issue
              </h3>
              <p className="text-muted-foreground mt-0.5 text-[11px]">
                Commits and pull requests that created or closed it, and the files they touched.
              </p>
              {detail.linkedCommits.length === 0 && detail.linkedPulls.length === 0 ? (
                <p className="text-muted-foreground mt-3 text-[11px]">
                  No commit or pull request is linked to this issue yet. Every line Napier shows comes from
                  real GitHub data — nothing is invented.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {detail.linkedCommits.map((commit) => (
                    <div key={commit.sha} className="border-border/60 bg-background/40 rounded-lg border p-3">
                      <a
                        href={commit.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] hover:text-primary"
                      >
                        {commit.sha}
                      </a>
                      <span className="text-muted-foreground ml-2 text-[10px]">{shortDate(commit.date)}</span>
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
                        {commit.files.length > 6 && (
                          <span className="text-muted-foreground text-[10px]">
                            +{commit.files.length - 6} more
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {detail.linkedPulls.map((pull) => (
                    <div key={pull.number} className="border-border/60 bg-background/40 rounded-lg border p-3">
                      <a
                        href={pull.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-medium hover:text-primary"
                      >
                        PR #{pull.number}: {pull.title}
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

            {/* Dependencies: who breaks, what it depends on */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4" /> Dependencies & impact
              </h3>
              <p className="text-muted-foreground mt-0.5 text-[11px]">{detail.impact.verdict}</p>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Direct dependents · {detail.dependencies.directCount}
                  </p>
                  <p className="text-muted-foreground text-[10px]">
                    Change this code and these break — with the exact import line.
                  </p>
                  {detail.dependencies.direct.length ? (
                    <ul className="mt-1.5 divide-y divide-border/50">
                      {detail.dependencies.direct.map((edge) => (
                        <DepRow key={edge.path} edge={edge} repo={detail.issue.repositoryFullName} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">
                      No stored importers — nothing in the analysis imports this file.
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-[10px] font-semibold tracking-wide uppercase">
                    Micro-dependencies · {detail.dependencies.micro.length}
                  </p>
                  <p className="text-muted-foreground text-[10px]">
                    What this code itself imports — the layer a fix must respect.
                  </p>
                  {detail.dependencies.micro.length ? (
                    <ul className="mt-1.5 divide-y divide-border/50">
                      {detail.dependencies.micro.map((edge) => (
                        <DepRow key={edge.path} edge={edge} repo={detail.issue.repositoryFullName} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px]">No stored imports for this code.</p>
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
                        {detail.dependencies.tests.join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.services.length > 0 && (
                    <div>
                      <p className="font-semibold">Services reached</p>
                      <p className="text-muted-foreground text-[10px]">
                        {detail.dependencies.services.join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.entrypoints.length > 0 && (
                    <div>
                      <p className="font-semibold">Endpoints affected</p>
                      <p className="text-muted-foreground font-mono text-[10px]">
                        {detail.dependencies.entrypoints.join(", ")}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* The logic — how the impact travels from this code to the rest */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="size-4" /> The logic of the impact
              </h3>
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                The issue touches{" "}
                <span className="text-foreground font-medium">{detail.touchedPaths.length} file(s)</span> in{" "}
                <span className="text-foreground font-medium">{detail.areas.length} area(s)</span>. Those
                files are imported by{" "}
                <span className="text-foreground font-medium">{detail.dependencies.directCount}</span>{" "}
                dependent file(s), which themselves import{" "}
                <span className="text-foreground font-medium">{detail.dependencies.micro.length}</span>{" "}
                other file(s)
                {detail.dependencies.entrypoints.length > 0
                  ? ` — and the chain reaches ${detail.dependencies.entrypoints.length} page/API entry point(s)`
                  : ""}
                {detail.dependencies.services.length > 0
                  ? ` and ${detail.dependencies.services.length} service(s)`
                  : ""}
                . That is the path a failure travels along: a change in the touched code propagates
                through its importers to those endpoints, and anything upstream of them breaks with it.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.directCount} direct dependents
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.micro.length} micro-dependencies
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.tests.length} covering tests
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.entrypoints.length} entry points
                </span>
                <span className="rounded-full border border-border px-2.5 py-1 text-[10px]">
                  {detail.dependencies.services.length} services
                </span>
              </div>
            </section>

            {/* Organization-wide impact — what a single repository cannot see */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Building2 className="size-4" /> Impact on the organization
              </h3>
              <p className="text-muted-foreground mt-0.5 text-[11px]">
                Other team repositories whose code imports the code behind this issue — visible only at
                the workspace level.
              </p>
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
                          ? ` · shared services: ${entry.sharedServices.join(", ")}`
                          : ""}
                      </p>
                      <ul className="mt-1.5 divide-y divide-border/50">
                        {entry.importers.slice(0, 6).map((edge) => (
                          <li key={edge.path} className="flex items-center justify-between gap-2 py-1">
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
                    other repository(ies) depend on this code — a fix must consider all of them.
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground mt-3 text-[11px]">
                  No other team repository imports this code in the stored analyses.
                </p>
              )}
            </section>

            {/* Fix it — the deterministic plan */}
            <section className="rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Wrench className="size-4" /> Fix it
              </h3>
              <p className="text-muted-foreground mt-0.5 text-[11px]">
                A fix plan built from the real code and the real graph: what to change, who to update, what
                to run. Verify with the guard before you commit — that is what keeps the issue from coming
                back.
              </p>
              <button
                type="button"
                onClick={() => createFixPlan(detail)}
                className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
              >
                <Wrench className="size-3.5" /> Create fix plan for #{detail.issue.number}
              </button>

              {fixPlans.some(
                (plan) =>
                  plan.repositoryFullName === detail.issue.repositoryFullName &&
                  plan.issueNumber === detail.issue.number,
              ) && (
                <div className="mt-4 space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="text-[11px] font-semibold text-emerald-400">
                    Fix plan saved — shown in “Check before changing” whenever these files come up.
                  </p>
                  <ol className="space-y-2 text-[11px]">
                    <li>
                      <span className="font-semibold">1. Change:</span>{" "}
                      <span className="font-mono">
                        {(fixPlans.find(
                          (plan) =>
                            plan.repositoryFullName === detail.issue.repositoryFullName &&
                            plan.issueNumber === detail.issue.number,
                        )?.files ?? []).join(", ") || "the files behind this issue"}
                      </span>
                    </li>
                    <li>
                      <span className="font-semibold">2. Update dependents:</span>{" "}
                      <span className="font-mono">
                        {(fixPlans.find(
                          (plan) =>
                            plan.repositoryFullName === detail.issue.repositoryFullName &&
                            plan.issueNumber === detail.issue.number,
                        )?.dependents ?? []).join(", ") || "none recorded"}
                      </span>
                    </li>
                    <li>
                      <span className="font-semibold">3. Run:</span>{" "}
                      <span className="font-mono">
                        {(fixPlans.find(
                          (plan) =>
                            plan.repositoryFullName === detail.issue.repositoryFullName &&
                            plan.issueNumber === detail.issue.number,
                        )?.tests ?? []).join(", ") || "your test suite"}
                      </span>
                    </li>
                    <li>
                      <span className="font-semibold">4. Verify with the guard:</span> run blast_radius with
                      the exact before/after of every changed file. Blast level here is{" "}
                      <span className="font-semibold">{detail.impact.level}</span> —{" "}
                      {detail.impact.runtimeDependents} runtime dependent(s). Only a clear verdict means the
                      issue is truly fixed.
                    </li>
                  </ol>
                </div>
              )}
            </section>
          </div>
        ) : null}
      </section>
    );

  // ---------- list view ----------
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card/60">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            Issues & pull requests
            {source === "github-live" && (
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                Live from GitHub
              </span>
            )}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            What your team is working on — read straight from your connected repositories. Click any issue
            for the code behind it, its dependencies and the fix plan.
          </p>
        </div>
        <button
          onClick={() => void load(true)}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-background disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </header>

      {/* Domains: all system issues, or one domain/path at a time */}
      {domains.length > 0 && (
        <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => setDomainFilter("all")}
            className={`rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
              domainFilter === "all"
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            All system issues · {issues.filter((i) => i.state.toLowerCase() === "open").length} open
          </button>
          {domains.map((domain) => (
            <button
              key={domain.domain}
              type="button"
              onClick={() => setDomainFilter(domainFilter === domain.domain ? "all" : domain.domain)}
              className={`rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
                domainFilter === domain.domain
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {domain.domain} · {domain.open} open
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border p-4 sm:px-5">
        <label className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search issues"
            className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <button
          type="button"
          onClick={() => setOpenOnly((value) => !value)}
          aria-pressed={openOnly}
          className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
            openOnly
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border bg-background text-muted-foreground"
          }`}
        >
          {openOnly ? "Open only" : "All states"}
        </button>
        {domains.length <= 1 && (
          <select
            value={domainFilter}
            onChange={(event) => setDomainFilter(event.target.value)}
            aria-label="Domain"
            className="max-w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          >
            <option value="all">All system issues</option>
            {domains.map((domain) => (
              <option key={domain.domain} value={domain.domain}>
                {domain.domain}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <p role="alert" className="border-b border-destructive/20 bg-destructive/5 px-5 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> Loading issues…
        </div>
      ) : visible.length ? (
        <div className="divide-y divide-border/70">
          {visible.map((issue) => {
            const href = safeGithubUrl(issue);
            const labels = labelNames(issue.labels);
            const context = labels.length
              ? `Labelled ${labels.slice(0, 3).join(", ")} · opened by @${issue.author_login || "unknown"}`
              : `Opened by @${issue.author_login || "unknown"}`;
            return (
              <article
                key={`${issue.repository_full_name}:${issue.issue_id}`}
                className="px-4 py-3.5 transition-colors hover:bg-background/40 sm:px-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] text-muted-foreground">
                      {issue.repository_full_name} ·{" "}
                      {issue.is_pull_request ? "Pull request" : "Issue"} #{issue.issue_number}
                    </p>
                    <h3 className="mt-1 text-sm font-medium leading-snug">
                      <Link
                        to="/issues/$workspaceId/$number"
                        params={{ workspaceId, number: issue.issue_number }}
                        search={{ repo: issue.repository_full_name }}
                        className="text-left hover:text-primary hover:underline"
                      >
                        {issue.title}
                      </Link>
                    </h3>
                    <p className="text-muted-foreground mt-1 text-[11px]">{context}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${
                        issue.state === "open"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {issue.state}
                    </span>
                    {href && (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-muted-foreground hover:text-primary"
                        aria-label="Open on GitHub"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid min-h-52 place-items-center px-6 text-center">
          <div>
            <CircleAlert className="mx-auto size-5 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">
              {source === "no-linked-repositories"
                ? "No repository is connected to this workspace yet"
                : "No matching issues"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {hint ||
                (source === "github-live"
                  ? "Every issue in the connected repositories is shown above."
                  : "Connect a repository and sync it to bring in real GitHub work.")}
            </p>
          </div>
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-[11px] text-muted-foreground sm:px-5">
        <span>
          {visible.length} from saved GitHub snapshots
          {domainFilter !== "all" && ` · ${domainFilter}`}
        </span>
        {hasMore && (
          <button
            onClick={() => void load(false)}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 hover:bg-background disabled:opacity-50"
          >
            {loadingMore && <LoaderCircle className="size-3 animate-spin" />}Load more
          </button>
        )}
      </footer>
    </section>
  );
}
import { useEffect, useMemo, useState } from "react";
import { CircleAlert, ExternalLink, LoaderCircle, RefreshCw, Search } from "lucide-react";
import type { TeamPerspective } from "@/lib/team-perspectives";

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
};

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load workspace issues.");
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
    return url.protocol === "https:" &&
      url.hostname === "github.com" &&
      url.pathname.startsWith(prefix)
      ? url.href
      : "";
  } catch {
    return "";
  }
}

export function WorkspaceIssues({
  workspaceId,
  perspective,
}: {
  workspaceId: string;
  perspective: TeamPerspective;
}) {
  const [issues, setIssues] = useState<WorkspaceIssue[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("open");
  const [typeFilter, setTypeFilter] = useState(perspective.issueType);
  const [repoFilter, setRepoFilter] = useState("all");

  useEffect(() => {
    setTypeFilter(perspective.issueType);
  }, [perspective.id, perspective.issueType]);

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
      }>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?offset=${pageOffset}`,
        ),
      );
      setIssues((current) => (reset ? data.issues : [...current, ...data.issues]));
      setOffset(data.nextOffset);
      setHasMore(data.hasMore);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load workspace issues.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    setIssues([]);
    setOffset(0);
    void load(true);
    // `load` is intentionally invoked only when the selected workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const repositories = useMemo(
    () => [...new Set(issues.map((issue) => issue.repository_full_name))].sort(),
    [issues],
  );
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return issues.filter((issue) => {
      const matchesState = stateFilter === "all" || issue.state.toLowerCase() === stateFilter;
      const matchesType =
        typeFilter === "all" ||
        (typeFilter === "issues" && !issue.is_pull_request) ||
        (typeFilter === "pull_requests" && issue.is_pull_request);
      const matchesRepo = repoFilter === "all" || issue.repository_full_name === repoFilter;
      const matchesText =
        !query ||
        `${issue.repository_full_name} ${issue.issue_number} ${issue.title} ${issue.body} ${issue.author_login}`
          .toLowerCase()
          .includes(query);
      return matchesState && matchesType && matchesRepo && matchesText;
    });
  }, [issues, repoFilter, search, stateFilter, typeFilter]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card/60">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div>
          <h2 className="text-base font-semibold">Issues</h2>
          <p className="mt-1 text-xs text-muted-foreground">{perspective.issueFocus}</p>
        </div>
        <button
          onClick={() => void load(true)}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-background disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </header>
      <div className="flex flex-wrap gap-2 border-b border-border p-4 sm:px-5">
        <label className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search issues and repositories"
            className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <select
          value={typeFilter}
          onChange={(event) =>
            setTypeFilter(event.target.value as "all" | "issues" | "pull_requests")
          }
          aria-label="Work item type"
          className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
        >
          <option value="all">Issues + pull requests</option>
          <option value="issues">Issues</option>
          <option value="pull_requests">Pull requests</option>
        </select>
        <select
          value={stateFilter}
          onChange={(event) => setStateFilter(event.target.value)}
          aria-label="Issue state"
          className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
        >
          <option value="open">Open</option>
          <option value="closed">Closed</option>
          <option value="all">All states</option>
        </select>
        <select
          value={repoFilter}
          onChange={(event) => setRepoFilter(event.target.value)}
          aria-label="Repository"
          className="max-w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
        >
          <option value="all">All repositories</option>
          {repositories.map((repository) => (
            <option key={repository} value={repository}>
              {repository}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p
          role="alert"
          className="border-b border-destructive/20 bg-destructive/5 px-5 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> Loading shared issues…
        </div>
      ) : visible.length ? (
        <div className="divide-y divide-border/70">
          {visible.map((issue) => {
            const href = safeGithubUrl(issue);
            const labels = labelNames(issue.labels);
            return (
              <article
                key={`${issue.repository_full_name}:${issue.issue_id}`}
                className="px-4 py-4 sm:px-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] text-muted-foreground">
                      {issue.repository_full_name} ·{" "}
                      {issue.is_pull_request ? "Pull request" : "Issue"} #{issue.issue_number}
                    </p>
                    <h3 className="mt-1 text-sm font-medium leading-snug">
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:text-primary"
                        >
                          {issue.title} <ExternalLink className="ml-1 inline size-3.5" />
                        </a>
                      ) : (
                        issue.title
                      )}
                    </h3>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${issue.state === "open" ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}
                  >
                    {issue.state}
                  </span>
                </div>
                {issue.body && (
                  <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                    {issue.body}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {labels.slice(0, 6).map((label) => (
                    <span
                      key={label}
                      className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground"
                    >
                      {label}
                    </span>
                  ))}
                  {issue.author_login && (
                    <span className="text-[10px] text-muted-foreground">
                      by @{issue.author_login}
                    </span>
                  )}
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    Snapshot {new Date(issue.snapshot_created_at).toLocaleDateString()}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid min-h-52 place-items-center px-6 text-center">
          <div>
            <CircleAlert className="mx-auto size-5 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">No matching GitHub issues</p>
            <p className="mt-1 text-xs text-muted-foreground">
              This list contains real issues from saved repository snapshots only.
            </p>
          </div>
        </div>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-[11px] text-muted-foreground sm:px-5">
        <span>
          {visible.length} shown · snapshots may lag GitHub · up to 1,000 records per repository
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

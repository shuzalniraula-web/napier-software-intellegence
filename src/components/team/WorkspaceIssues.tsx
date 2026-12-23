import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, LoaderCircle, Search } from "lucide-react";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { clearOrgCache, fetchOrgCached } from "@/lib/org-cache";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { clearIssuesCache, fetchIssuesPage0Cached } from "@/lib/issues-cache";
import { signalContractImpact, type BoundaryContract } from "@/lib/org-boundary";
import { githubCodeUrl } from "@/lib/consequence-explain";
import { WorkspaceSignals, type Feed } from "@/components/team/WorkspaceSignals";
import { DependencyRibbon } from "@/components/graph/DependencyRibbon";
import { buildIssueDependencyModel, type DependencyModel } from "@/lib/dependency-model";
import { groupIssuesBySystem } from "@/lib/issue-groups";
import type { GraphNode } from "@/lib/graph-data";

/**
 * Workspace issues, Company-Lens style: a big title, one plain sentence,
 * then simple numbered cards. Pick a card and everything you need about
 * that issue â€” its code, its dependents, its blast radius â€” fits on the
 * next one page.
 */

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
  /** Files this issue actually touched â€” used for domain/path filtering. */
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

/** Anchor for an issue's dependency ribbon: only exact, real file links. */
type IssueDepAnchor = {
  title: string;
  number: string;
  state: string;
  repoFull: string;
  touched: string[];
  extra: string[];
  body: string;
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
      (item) =>
        !(
          item.repositoryFullName === plan.repositoryFullName &&
          item.issueNumber === plan.issueNumber
        ),
    );
    localStorage.setItem(FIX_PLANS_KEY, JSON.stringify([plan, ...current].slice(0, 50)));
  } catch {
    // A full or blocked localStorage must never break the panel.
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const data = await readJsonSafe(response);
  if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
  if (data === null)
    throw new Error(
      `The server returned an unexpected response (HTTP ${response.status}). Try Refresh.`,
    );
  return data as T;
}

function labelNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item : ((item as { name?: string })?.name ?? "")))
    .filter(Boolean);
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

/** Small grey card label, Company-Lens style. */
function Label({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

/** One big-number card: small label, huge number, one plain sub-line. */
function BigCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <section className="border-border bg-card rounded-2xl border p-5">
      <Label>{label}</Label>
      <p className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{value}</p>
      <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{sub}</p>
    </section>
  );
}

/** One dependency/impact row: who breaks, what it depends on â€” linking to the exact code. */
function DepRow({ edge, repo }: { edge: DependencyEdge; repo: string }) {
  const href = githubCodeUrl(repo, edge.path) ?? "#";
  return (
    <li className="flex items-center justify-between gap-2 py-1.5">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="hover:text-primary min-w-0 truncate font-mono text-[11px]"
      >
        {edge.path}
        {edge.line ? <span className="text-muted-foreground">:{edge.line}</span> : null}
      </a>
      <span className="text-muted-foreground border-border shrink-0 rounded-full border px-2 py-0.5 text-[9px]">
        {edge.role}
      </span>
    </li>
  );
}

function timeAgo(value: string): string {
  if (!value) return "";
  const delta = Date.now() - Date.parse(value);
  if (!Number.isFinite(delta)) return "";
  const minutes = Math.round(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const CARD_CLASS =
  "border-border bg-card hover:border-primary/40 block w-full rounded-2xl border p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg";

export function WorkspaceIssues({
  workspaceId,
  onOpenCowork,
  initialFeed,
}: {
  workspaceId: string;
  onOpenCowork?: ((question: string) => void) | undefined;
  initialFeed?: Feed | null;
}) {
  const [issues, setIssues] = useState<WorkspaceIssue[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [source, setSource] = useState("");
  const [hint, setHint] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [podFilter, setPodFilter] = useState("all");

  // The open issue's full picture: code, dependencies, impact, PRs, commits.
  const [selected, setSelected] = useState<{ repo: string; number: string; title: string } | null>(
    null,
  );
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [depModel, setDepModel] = useState<DependencyModel | null>(null);
  const [depLoading, setDepLoading] = useState(false);
  const [depError, setDepError] = useState("");
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const selUpdatedRef = useRef("");
  const issuesCountRef = useRef(0);
  issuesCountRef.current = issues.length;
  const depAutoOpenedForRef = useRef<string | null>(null);
  const [fixPlans, setFixPlans] = useState<FixPlan[]>([]);
  const [unitNames, setUnitNames] = useState<Record<string, string>>({});
  const [podOptions, setPodOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [repoToUnitId, setRepoToUnitId] = useState<Record<string, string>>({});
  const [boundaryContracts, setBoundaryContracts] = useState<BoundaryContract[]>([]);
  const [orgNotes, setOrgNotes] = useState<string[]>([]);
  const [orgNonce, setOrgNonce] = useState(0);
  const [segment, setSegment] = useState<
    "open-issues" | "activity" | "ripple" | "radar" | "handoffs"
  >("open-issues");
  const [issueViewMode, setIssueViewMode] = useState<"repo" | "system">("repo");
  const [handoffs, setHandoffs] = useState<{
    lanes: Array<{
      upstreamUnitId: string;
      contractId: string;
      contractName: string;
      pr: {
        repository: string;
        number: string;
        title: string;
        url: string;
        authorLogin?: string;
      } | null;
      downstreamUnitIds: string[];
      status: "in-flight" | "unblocked";
      signal: string;
    }>;
    invariants: Array<{
      contractId: string | null;
      contractName: string | null;
      repository: string;
      path: string | null;
      title: string;
      rule: string;
      breakRatePercent: number;
      confidence: number;
    }>;
  }>({ lanes: [], invariants: [] });
  const [radar, setRadar] = useState<{
    presence: Array<{
      contractId: string;
      contractName: string;
      ownerUnitId: string;
      ownerLeadLogin: string | null;
      collision: boolean;
      edits: Array<{
        repository: string;
        number: string;
        title: string;
        url: string;
        authorLogin: string;
        updatedAt: string;
        unitId: string;
      }>;
    }>;
    reviews: Array<{
      pr: { repository: string; number: string; title: string; url: string; unitId: string };
      contractId: string;
      contractName: string;
      reviewByLeadLogin: string | null;
      ownerUnitId: string;
      notifyUnitIds: string[];
    }>;
  }>({ presence: [], reviews: [] });
  const [rippleId, setRippleId] = useState<string | null>(null);
  const [collisions, setCollisions] = useState<
    Array<{
      id: string;
      kind: string;
      contracts: Array<{ id: string; name: string; owner: string }>;
      prs: Array<{
        repository: string;
        number: string;
        title: string;
        url: string;
        unitId: string;
      }>;
      affectedUnitIds: string[];
      verdict: string;
    }>
  >([]);
  const [preflight, setPreflight] = useState<
    Array<{
      pr: { repository: string; number: string; title: string; url: string; unitId: string };
      contracts: Array<{
        id: string;
        name: string;
        ownerUnitId: string;
        externalUnitIds: string[];
      }>;
      activeEdits: Array<{
        repository: string;
        number: string;
        title: string;
        url: string;
        unitId: string;
      }>;
      invariants: Array<{ title: string; breakRatePercent: number; confidence: number }>;
    }>
  >([]);

  useEffect(() => {
    setFixPlans(readFixPlans());
  }, []);

  async function load(reset: boolean, silent = false) {
    if (!silent) {
      if (reset) setLoading(true);
      else setLoadingMore(true);
      setError("");
    }
    try {
      const fetchPageAt = async (pageOffset: number) =>
        readResponse<{
          issues: WorkspaceIssue[];
          nextOffset: number;
          hasMore: boolean;
          source?: string;
          hint?: string;
        }>(
          await fetch(
            `/api/team/workspaces/${encodeURIComponent(workspaceId)}/issues?offset=${pageOffset}`,
            { signal: AbortSignal.timeout(20_000) },
          ),
        );
      type Page = Awaited<ReturnType<typeof fetchPageAt>>;
      let data: Page;
      if (silent && reset) {
        // Living refresh: always live (never the minute cache), and refetch
        // enough pages to cover what the user already loaded â€” plus one
        // page of slack so order shifts can't hide the open issue.
        let all: WorkspaceIssue[] = [];
        let page = await fetchPageAt(0);
        all = [...all, ...page.issues];
        const target = issuesCountRef.current + Math.max(page.issues.length, 1);
        while (page.hasMore && all.length < target && page.nextOffset > 0) {
          page = await fetchPageAt(page.nextOffset);
          all = [...all, ...page.issues];
        }
        data = { ...page, issues: all };
      } else if (reset && !silent) {
        // First page is cached for a minute on plain loads (tab switches are
        // instant); Refresh and silent live ticks always fetch live.
        data = await fetchIssuesPage0Cached(workspaceId, () => fetchPageAt(0));
      } else {
        data = await fetchPageAt(reset ? 0 : offset);
      }
      setIssues((current) => (reset ? data.issues : [...current, ...data.issues]));
      setOffset(data.nextOffset);
      setHasMore(data.hasMore);
      setSource(data.source ?? "");
      setHint(data.hint ?? "");
      setLastSyncAt(new Date());
      if (silent) {
        // Living detail: if the open issue changed upstream, refresh it
        // (and its ribbon) instead of showing stale data. If the whole
        // list was fetched and the issue is gone (closed/deleted), step
        // back to the list rather than showing a ghost.
        const sel = selectedRef.current;
        if (sel) {
          const fresh = data.issues.find(
            (i) => i.repository_full_name === sel.repo && i.issue_number === sel.number,
          );
          if (
            fresh &&
            selUpdatedRef.current &&
            fresh.issue_updated_at !== selUpdatedRef.current
          ) {
            void openIssue(fresh);
          } else if (!fresh && !data.hasMore && selUpdatedRef.current) {
            selUpdatedRef.current = "";
            depAutoOpenedForRef.current = null;
            setSelected(null);
            setDetail(null);
            setDepModel(null);
          }
        }
      }
    } catch (cause) {
      if (!silent)
        setError(cause instanceof Error ? cause.message : "Could not load issues.");
    } finally {
      if (!silent) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }

  async function loadOrg(silent = false) {
    // Silent ticks must bypass the minute cache or they'd poll stale data.
    if (silent) clearOrgCache(workspaceId);
    try {
      const data = await fetchOrgCached(workspaceId, async () => {
        const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`);
        return response.ok ? ((await readJsonSafe(response)) as never) : null;
      });
      const payload = data as {
        units?: Array<{ id: string; kind: string; name: string; parentId: string | null }>;
        repoToUnitId?: Record<string, string>;
        boundaryContracts?: BoundaryContract[];
        notes?: string[];
        radar?: typeof radar;
        handoffs?: typeof handoffs;
        collisions?: typeof collisions;
        preflight?: typeof preflight;
      } | null;
      setBoundaryContracts(payload?.boundaryContracts ?? []);
      setOrgNotes(payload?.notes ?? []);
      if (payload?.radar)
        setRadar({
          presence: payload.radar.presence ?? [],
          reviews: payload.radar.reviews ?? [],
        });
      if (payload?.handoffs)
        setHandoffs({
          lanes: payload.handoffs.lanes ?? [],
          invariants: payload.handoffs.invariants ?? [],
        });
      setCollisions(payload?.collisions ?? []);
      setPreflight(payload?.preflight ?? []);
      setRepoToUnitId(payload?.repoToUnitId ?? {});
      setUnitNames(Object.fromEntries((payload?.units ?? []).map((u) => [u.id, u.name])));
      setPodOptions((payload?.units ?? []).filter((u) => u.kind === "pod" || u.kind === "domain"));
    } catch {
      // Fail soft on silent ticks; the first load keeps its empty state.
      if (!silent) setBoundaryContracts([]);
    }
  }

  useEffect(() => {
    setIssues([]);
    setOffset(0);
    setSelected(null);
    setDetail(null);
    selUpdatedRef.current = "";
    void load(true);
    setPodFilter("all");
    setSearch("");
    void loadOrg(false);
    // Reload when the workspace changes or the user hits Refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, orgNonce]);

  // Living system: every 30s (paused while hidden, instant on return)
  // silently refetch issues + org so a change made anywhere â€” GitHub or
  // another tab â€” shows here without a manual Refresh. Failures are
  // ignored on ticks; the last good data stays on screen.
  useLiveRefresh(() => {
    void load(true, true);
    void loadOrg(true);
  }, 30_000);

  async function openIssue(issue: WorkspaceIssue) {
    selUpdatedRef.current = issue.issue_updated_at ?? "";
    // A (re)open â€” click or upstream change â€” shows the ribbon again.
    depAutoOpenedForRef.current = null;
    setSelected({
      repo: issue.repository_full_name,
      number: issue.issue_number,
      title: issue.title,
    });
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

  async function openDependencies(anchor: IssueDepAnchor) {
    setDepLoading(true);
    setDepError("");
    setDepModel(null);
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
          "Dependencies failed to load â€” the server returned an error page instead of data. Please try again.",
        );
      if (!response.ok) throw new Error(apiErrorMessage(ctx, response.status));
      setDepModel(buildIssueDependencyModel(anchor, ctx.repositories ?? []));
    } catch (cause) {
      setDepError(
        cause instanceof Error ? cause.message : "Could not load dependencies for this issue.",
      );
    } finally {
      setDepLoading(false);
    }
  }

  function closeDependencies() {
    setDepModel(null);
    setDepError("");
  }

  // Clicking an issue (either type) opens its detail with the dependency
  // ribbon already showing its chains â€” no (^) chrome in Issues. Closing
  // the ribbon lands back on the detail page underneath.
  useEffect(() => {
    if (!detail) {
      depAutoOpenedForRef.current = null;
      return;
    }
    const key = `${detail.issue.repositoryFullName}#${detail.issue.number}`;
    if (depAutoOpenedForRef.current === key) return;
    depAutoOpenedForRef.current = key;
    void openDependencies({
      title: detail.issue.title,
      number: detail.issue.number,
      state: detail.issue.state,
      repoFull: detail.issue.repositoryFullName,
      touched: detail.touchedPaths,
      extra: [
        ...detail.linkedPulls.flatMap((p) => p.files),
        ...detail.linkedCommits.flatMap((c) => c.files),
      ],
      body: detail.issue.body,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);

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

  /** The issues this person came to see: live rows, search + pod filter applied. */
  const visibleIssues = issues.filter((issue) => {
    if (podFilter !== "all" && (repoToUnitId[issue.repository_full_name] ?? "") !== podFilter)
      return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      issue.title.toLowerCase().includes(q) ||
      issue.repository_full_name.toLowerCase().includes(q) ||
      issue.author_login.toLowerCase().includes(q) ||
      issue.issue_number.includes(q) ||
      labelNames(issue.labels).some((label) => label.toLowerCase().includes(q))
    );
  });

  const systemGroups = useMemo(
    () =>
      groupIssuesBySystem(visibleIssues, (issue) => ({
        title: issue.title,
        labels: labelNames(issue.labels),
        touchedPaths: issue.touchedPaths,
        haystack: [issue.repository_full_name],
      })),
    [visibleIssues],
  );

  const issueRows =
    issueViewMode === "system"
      ? systemGroups.flatMap((g) => [
          {
            kind: "header" as const,
            label: g.label,
            count: g.issues.length,
            repos: new Set(g.issues.map((i) => i.repository_full_name)).size,
          },
          ...g.issues.map((issue) => ({
            kind: "issue" as const,
            issue,
            index: visibleIssues.indexOf(issue),
          })),
        ])
      : visibleIssues.map((issue, index) => ({ kind: "issue" as const, issue, index }));

  const findIssue = (repository: string, number: string) =>
    issues.find((x) => x.repository_full_name === repository && x.issue_number === number);

  // ---------- detail view: everything about this issue, on one page ----------
  if (selected)
    return (
      <div className="animate-rise mx-auto max-w-3xl space-y-4 py-2">
        <button
          type="button"
          onClick={() => {
            selUpdatedRef.current = "";
            setSelected(null);
            setDetail(null);
          }}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs transition-colors"
        >
          <ArrowLeft className="size-3.5" /> All issues
        </button>
        <a
          href={`/issues/${workspaceId}/${selected.number}?repo=${encodeURIComponent(selected.repo)}`}
          className="text-muted-foreground hover:text-foreground ml-3 inline-flex items-center gap-1 text-xs transition-colors"
          title="Open the full evidence page: files and source, where it is, why it broke, when it happened, what depends on it"
        >
          Open full evidence page <ArrowUpRight className="size-3.5" />
        </a>

        {detailLoading ? (
          <div className="text-muted-foreground flex items-center gap-2 py-16 text-xs">
            <LoaderCircle className="size-4 animate-spin" />
            Reading the issue, its commits and the import graphâ€¦
          </div>
        ) : detailError ? (
          <p role="alert" className="text-sm text-rose-300">
            {detailError}
          </p>
        ) : detail ? (
          <>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${detail.issue.isPullRequest ? "bg-sky-400" : "bg-emerald-400"}`}
                  />
                  {detail.issue.isPullRequest ? "Pull request" : "Issue"} Â· {detail.issue.state}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                    LEVEL_TONE[detail.impact.level] ?? "border-border text-muted-foreground"
                  }`}
                >
                  {detail.impact.level} impact
                </span>
                {detail.issue.labels.map((label) => (
                  <span
                    key={label}
                    className="border-border text-muted-foreground rounded-full border px-2.5 py-0.5 text-[10px]"
                  >
                    {label}
                  </span>
                ))}
              </div>
              <h2 className="mt-3 text-3xl leading-tight font-semibold tracking-tight">
                {detail.issue.title}
              </h2>
              <p className="text-muted-foreground mt-2 text-sm leading-relaxed sm:text-base">
                {detail.impact.verdict}
              </p>
              <p className="text-muted-foreground mt-2 font-mono text-[11px] break-all">
                {detail.issue.repositoryFullName}#{detail.issue.number} Â· by @{detail.issue.author}{" "}
                Â· opened {shortDate(detail.issue.createdAt)} Â· {detail.issue.comments} comment
                {detail.issue.comments === 1 ? "" : "s"}
              </p>
            </div>

            {(depLoading || depError || depModel) && (
              <section className="border-border bg-card/50 relative h-[460px] overflow-hidden rounded-2xl border">
                {depLoading ? (
                  <div className="text-muted-foreground grid h-full place-items-center">
                    <p className="flex items-center gap-2 text-xs">
                      <LoaderCircle className="size-4 animate-spin" /> Tracing this issue's
                      dependenciesâ€¦
                    </p>
                  </div>
                ) : depError ? (
                  <p role="alert" className="text-destructive p-4 text-xs">
                    {depError}
                  </p>
                ) : depModel ? (
                  <DependencyRibbon model={depModel} onClose={closeDependencies} />
                ) : null}
              </section>
            )}

            {detail.issue.body && (
              <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
                <Label>What it says</Label>
                <p className="text-muted-foreground mt-2 text-[13px] leading-relaxed whitespace-pre-wrap">
                  {detail.issue.body}
                </p>
              </section>
            )}

            {/* Go to the exact code â€” on GitHub, in this repo and beyond. */}
            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>Go to the code</Label>
              <div className="mt-3 divide-border/60 divide-y">
                {detail.issue.url && (
                  <a
                    href={detail.issue.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group hover:bg-surface-2 -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        Open {detail.issue.isPullRequest ? "the pull request" : "the issue"} on
                        GitHub
                      </span>
                      <span className="text-muted-foreground block truncate font-mono text-[11px]">
                        {detail.issue.repositoryFullName}#{detail.issue.number}
                      </span>
                    </span>
                    <ArrowUpRight className="text-primary size-4 shrink-0" />
                  </a>
                )}
                <Link
                  to="/issues/$workspaceId/$number"
                  params={{ workspaceId, number: detail.issue.number }}
                  search={{ repo: detail.issue.repositoryFullName }}
                  className="group hover:bg-surface-2 -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      Open the full issue workspace
                    </span>
                    <span className="text-muted-foreground block truncate text-[11px]">
                      Code on the left, dependencies and the fix on the right
                    </span>
                  </span>
                  <ArrowRight className="text-primary size-4 shrink-0" />
                </Link>
                {detail.touchedPaths.slice(0, 12).map((file) => {
                  const url = githubCodeUrl(detail.issue.repositoryFullName, file);
                  return url ? (
                    <a
                      key={file}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="group hover:bg-surface-2 -mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-2.5 transition-colors"
                    >
                      <span className="min-w-0 truncate font-mono text-[12px]">{file}</span>
                      <ArrowUpRight className="text-primary size-3.5 shrink-0" />
                    </a>
                  ) : null;
                })}
              </div>
              {detail.touchedPaths.length === 0 && (
                <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
                  No linked commit or pull request files found yet â€” the code behind this issue
                  appears here as soon as GitHub links them.
                </p>
              )}
            </section>

            <div className="grid gap-3 sm:grid-cols-2">
              <BigCard
                label="Files touched"
                value={String(detail.touchedPaths.length)}
                sub="Code this issue actually moved"
              />
              <BigCard
                label="Areas"
                value={String(detail.areas.length)}
                sub={
                  detail.areas.length
                    ? detail.areas.map((a) => a.area).join(" Â· ")
                    : "Nowhere recorded yet"
                }
              />
              <BigCard
                label="Direct dependents"
                value={String(detail.dependencies.directCount)}
                sub="Files that import the touched code"
              />
              <BigCard
                label="Impact"
                value={detail.impact.level}
                sub={`${detail.impact.runtimeDependents} runtime dependent${detail.impact.runtimeDependents === 1 ? "" : "s"} reach it`}
              />
            </div>

            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>How the impact travels</Label>
              <p className="text-muted-foreground mt-2 text-[13px] leading-relaxed">
                Touches{" "}
                <span className="text-foreground font-medium">
                  {detail.touchedPaths.length} file(s)
                </span>{" "}
                in{" "}
                <span className="text-foreground font-medium">{detail.areas.length} area(s)</span> Â·
                imported by{" "}
                <span className="text-foreground font-medium">
                  {detail.dependencies.directCount}
                </span>{" "}
                dependent(s) Â· which import{" "}
                <span className="text-foreground font-medium">
                  {detail.dependencies.micro.length}
                </span>{" "}
                more
                {detail.dependencies.entrypoints.length > 0
                  ? ` Â· reaches ${detail.dependencies.entrypoints.length} entry point(s)`
                  : ""}
                {detail.dependencies.services.length > 0
                  ? ` Â· ${detail.dependencies.services.length} service(s)`
                  : ""}{" "}
                Â·{" "}
                <span className="text-foreground font-medium">
                  {detail.dependencies.tests.length}
                </span>{" "}
                covering test(s).
              </p>
            </section>

            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>Dependencies â€” who breaks, what it depends on</Label>
              <div className="mt-3 grid gap-5 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold">
                    Direct dependents Â· {detail.dependencies.directCount}
                  </p>
                  {detail.dependencies.direct.length ? (
                    <ul className="mt-1 divide-y divide-border/50">
                      {detail.dependencies.direct.map((edge) => (
                        <DepRow
                          key={edge.path}
                          edge={edge}
                          repo={detail.issue.repositoryFullName}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                      No stored importers â€” nothing in the analysis imports this file. Tap a
                      dependent anywhere to open that exact code.
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-[11px] font-semibold">
                    Micro-dependencies Â· {detail.dependencies.micro.length}
                  </p>
                  {detail.dependencies.micro.length ? (
                    <ul className="mt-1 divide-y divide-border/50">
                      {detail.dependencies.micro.map((edge) => (
                        <DepRow
                          key={edge.path}
                          edge={edge}
                          repo={detail.issue.repositoryFullName}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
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
                      <p className="text-muted-foreground mt-0.5 font-mono text-[10px] break-all">
                        {detail.dependencies.tests.join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.services.length > 0 && (
                    <div>
                      <p className="font-semibold">Services reached</p>
                      <p className="text-muted-foreground mt-0.5 text-[10px]">
                        {detail.dependencies.services.join(", ")}
                      </p>
                    </div>
                  )}
                  {detail.dependencies.entrypoints.length > 0 && (
                    <div>
                      <p className="font-semibold">Endpoints affected</p>
                      <p className="text-muted-foreground mt-0.5 font-mono text-[10px] break-all">
                        {detail.dependencies.entrypoints.join(", ")}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>Commits &amp; pull requests behind it</Label>
              {detail.linkedCommits.length === 0 && detail.linkedPulls.length === 0 ? (
                <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                  No commit or pull request is linked to this issue yet.
                </p>
              ) : (
                <div className="mt-3 space-y-4">
                  {detail.linkedCommits.map((commit) => (
                    <div key={commit.sha}>
                      <a
                        href={commit.url}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-primary font-mono text-[11px]"
                      >
                        {commit.sha}
                      </a>
                      <span className="text-muted-foreground ml-2 text-[10px]">
                        {shortDate(commit.date)}
                      </span>
                      <p className="mt-0.5 text-xs">{commit.message}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {commit.files.map((file) => {
                          const url = githubCodeUrl(detail.issue.repositoryFullName, file);
                          return url ? (
                            <a
                              key={file}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="border-border hover:border-primary/40 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors"
                            >
                              {file}
                            </a>
                          ) : null;
                        })}
                      </div>
                    </div>
                  ))}
                  {detail.linkedPulls.map((pull) => (
                    <div key={pull.number}>
                      <a
                        href={pull.url}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-primary text-[12px] font-medium"
                      >
                        PR #{pull.number}: {pull.title}
                      </a>
                      <span className="text-muted-foreground ml-2 text-[10px]">{pull.state}</span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {pull.files.map((file) => {
                          const url = githubCodeUrl(detail.issue.repositoryFullName, file);
                          return url ? (
                            <a
                              key={file}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="border-border hover:border-primary/40 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors"
                            >
                              {file}
                            </a>
                          ) : null;
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>Impact on the organization</Label>
              {detail.organizationImpact.repositories.length ? (
                <div className="mt-3 space-y-4">
                  {detail.organizationImpact.repositories.map((entry) => (
                    <div key={entry.repository}>
                      <p className="text-[12px] font-semibold">{entry.repository}</p>
                      <p className="text-muted-foreground text-[11px]">
                        {entry.importers.length} file(s) import this code
                        {entry.sharedServices.length
                          ? ` Â· shared services: ${entry.sharedServices.join(", ")}`
                          : ""}
                      </p>
                      <ul className="mt-1 divide-y divide-border/50">
                        {entry.importers.map((edge) => (
                          <DepRow key={edge.path} edge={edge} repo={entry.repository} />
                        ))}
                      </ul>
                    </div>
                  ))}
                  <p className="text-[12px] leading-relaxed">
                    <span className="font-semibold">
                      {detail.organizationImpact.totalImporters}
                    </span>{" "}
                    file(s) across {detail.organizationImpact.repositories.length} other
                    repository(ies) depend on this code â€” a fix must consider all of them.
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                  No other team repository imports this code in the stored analyses.
                </p>
              )}
            </section>

            <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
              <Label>Fix it</Label>
              <button
                type="button"
                onClick={() => createFixPlan(detail)}
                className="mt-3 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                Create fix plan for #{detail.issue.number}
              </button>
              {(() => {
                const savedPlan = fixPlans.find(
                  (plan) =>
                    plan.repositoryFullName === detail.issue.repositoryFullName &&
                    plan.issueNumber === detail.issue.number,
                );
                return savedPlan ? (
                  <div className="mt-4 space-y-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                    <p className="text-[12px] font-semibold text-emerald-400">
                      Fix plan saved â€” shown in â€œCheck before changingâ€ whenever these files come
                      up.
                    </p>
                    <ol className="space-y-2 text-[12px] leading-relaxed">
                      <li>
                        <span className="font-semibold">1. Change:</span>{" "}
                        <span className="font-mono break-all">
                          {savedPlan.files.join(", ") || "the files behind this issue"}
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold">2. Update dependents:</span>{" "}
                        <span className="font-mono break-all">
                          {savedPlan.dependents.join(", ") || "none recorded"}
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold">3. Run:</span>{" "}
                        <span className="font-mono break-all">
                          {savedPlan.tests.join(", ") || "your test suite"}
                        </span>
                      </li>
                      <li>
                        <span className="font-semibold">4. Verify with the guard:</span> run
                        blast_radius with the exact before/after of every changed file. Blast level
                        here is <span className="font-semibold">{detail.impact.level}</span> â€”{" "}
                        {detail.impact.runtimeDependents} runtime dependent(s). Only a clear verdict
                        means the issue is truly fixed.
                      </li>
                    </ol>
                  </div>
                ) : null;
              })()}
            </section>
          </>
        ) : null}
      </div>
    );

  // ---------- list view: pick a card, everything fits on the next page ----------
  const rippleCount = new Set(preflight.flatMap((pf) => pf.contracts.map((c) => c.id))).size;
  const segments = [
    { id: "open-issues", label: "Open issues", count: issues.length },
    { id: "activity", label: "Activity", count: initialFeed?.signals.length ?? 0 },
    { id: "ripple", label: "Ripple", count: rippleCount },
    { id: "radar", label: "Radar", count: radar.presence.length },
    { id: "handoffs", label: "Handoffs", count: handoffs.lanes.length },
  ] as const;

  return (
    <div className="animate-rise mx-auto max-w-3xl py-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Issues</h2>
          <p className="text-muted-foreground mt-2 text-sm sm:text-base">
            Pick an issue. Everything you need fits on one page.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {issues.length} open Â· {collisions.length} cross-team collision
            {collisions.length === 1 ? "" : "s"}
            {source.includes("live") ? " Â· live from GitHub" : ""}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
            Live â€” auto-refreshes every 30s
            {lastSyncAt
              ? ` Â· synced ${lastSyncAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
              : ""}
          </p>
          {orgNotes.length > 0 && (
            <p className="text-muted-foreground mt-1 line-clamp-2 max-w-xl text-[11px] leading-relaxed">
              {orgNotes.slice(0, 2).join(" ")}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            clearOrgCache(workspaceId);
            clearIssuesCache(workspaceId);
            setOrgNonce((n) => n + 1);
            void load(true);
          }}
          disabled={loading}
          className="border-border hover:border-primary/40 shrink-0 rounded-full border px-4 py-2 text-xs font-medium transition-colors disabled:opacity-50"
        >
          {loading ? "Refreshingâ€¦" : "Refresh"}
        </button>
      </div>

      <div className="mt-6 flex flex-wrap gap-1.5" role="tablist" aria-label="Issues views">
        {segments.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={segment === t.id}
            onClick={() => setSegment(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12px] transition-colors ${
              segment === t.id
                ? "border-foreground bg-foreground text-background font-medium"
                : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
            }`}
          >
            {t.label}
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[9px] ${
                segment === t.id ? "bg-background/20" : "bg-surface-2"
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {segment === "open-issues" && (
        <div className="mt-5 space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-48 flex-1 sm:max-w-xs">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search issues, repos, peopleâ€¦"
                className="border-border bg-card focus-visible:border-primary/60 w-full rounded-full border py-2 pr-3 pl-9 text-xs outline-none transition-colors"
              />
            </div>
            {podOptions.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={podFilter === "all"}
                  onClick={() => setPodFilter("all")}
                  className={`rounded-full border px-3 py-1.5 text-[11px] transition-colors ${
                    podFilter === "all"
                      ? "border-foreground bg-foreground text-background font-medium"
                      : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                  }`}
                >
                  All pods
                </button>
                {podOptions.map((pod) => (
                  <button
                    key={pod.id}
                    type="button"
                    aria-pressed={podFilter === pod.id}
                    onClick={() => setPodFilter(pod.id)}
                    className={`rounded-full border px-3 py-1.5 text-[11px] transition-colors ${
                      podFilter === pod.id
                        ? "border-foreground bg-foreground text-background font-medium"
                        : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                    }`}
                  >
                    {pod.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {loading ? (
            <div className="text-muted-foreground flex items-center gap-2 py-10 text-xs">
              <LoaderCircle className="size-4 animate-spin" />
              Reading issues from GitHubâ€¦
            </div>
          ) : error ? (
            <div className="space-y-3 py-6">
              <p role="alert" className="text-sm text-rose-300">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void load(true)}
                className="rounded-full border border-border px-4 py-2 text-xs font-medium transition-colors hover:border-primary/40"
              >
                Try again
              </button>
            </div>
          ) : (
            <>
              {collisions.length > 0 && (
                <div className="space-y-3">
                  <p className="text-xs font-semibold">Cross-team collisions</p>
                  {collisions.map((group) => (
                    <div
                      key={group.id}
                      className="rounded-2xl border border-rose-400/30 bg-rose-400/5 p-5"
                    >
                      <p className="text-[13px] leading-relaxed">{group.verdict}</p>
                      <ul className="mt-3 space-y-1.5">
                        {group.prs.map((pr) => {
                          const match = findIssue(pr.repository, pr.number);
                          return (
                            <li key={`${pr.repository}#${pr.number}`} className="text-[12px]">
                              {match ? (
                                <button
                                  type="button"
                                  onClick={() => void openIssue(match)}
                                  className="text-primary font-mono hover:underline"
                                >
                                  {pr.repository}#{pr.number}
                                </button>
                              ) : pr.url ? (
                                <a
                                  href={pr.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-primary font-mono hover:underline"
                                >
                                  {pr.repository}#{pr.number}
                                </a>
                              ) : (
                                <span className="font-mono">
                                  {pr.repository}#{pr.number}
                                </span>
                              )}{" "}
                              <span className="text-muted-foreground">
                                {pr.title} Â· @{unitNames[pr.unitId] ?? pr.unitId}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-muted-foreground mt-3 font-mono text-[10px]">
                        {group.contracts.map((c) => `${c.name} (${c.owner})`).join(" Â· ")} â€” affects{" "}
                        {group.affectedUnitIds.map((id) => unitNames[id] ?? id).join(", ")}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="mb-3 flex gap-1.5" role="group" aria-label="Issue view">
                <button
                  type="button"
                  aria-pressed={issueViewMode === "repo"}
                  onClick={() => setIssueViewMode("repo")}
                  className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors ${issueViewMode === "repo" ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                >
                  Repo issues
                </button>
                <button
                  type="button"
                  aria-pressed={issueViewMode === "system"}
                  onClick={() => setIssueViewMode("system")}
                  className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors ${issueViewMode === "system" ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                >
                  System issues
                </button>
              </div>
              {visibleIssues.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {issueRows.map((row) => {
                    if (row.kind === "header")
                      return (
                        <div
                          key={`gh-${row.label}`}
                          className="text-muted-foreground sm:col-span-2 mt-2 text-[11px] font-semibold tracking-wider uppercase"
                        >
                          {row.label} Â· {row.count} issue{row.count === 1 ? "" : "s"} Â·{" "}
                          {row.repos} repo{row.repos === 1 ? "" : "s"}
                        </div>
                      );
                    const issue = row.issue;
                    const i = row.index;
                    return (
                    <div
                      key={`${issue.repository_full_name}#${issue.issue_number}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => void openIssue(issue)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openIssue(issue);
                        }
                      }}
                      className={`${CARD_CLASS} group cursor-pointer`}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                          <span
                            aria-hidden="true"
                            className={`size-1.5 rounded-full ${issue.is_pull_request ? "bg-sky-400" : "bg-emerald-400"}`}
                          />
                          {issue.is_pull_request ? "Pull request" : "Issue"}
                        </span>
                        <span className="text-muted-foreground/70 font-mono text-xs">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                      </span>
                      <span className="mt-2.5 line-clamp-2 block text-[15px] leading-snug font-semibold">
                        {issue.title}
                      </span>
                      <span className="text-muted-foreground mt-1 block truncate font-mono text-[11px]">
                        {issue.repository_full_name}#{issue.issue_number}
                      </span>
                      <span className="text-muted-foreground mt-2.5 flex items-center gap-2 text-[11px]">
                        @{issue.author_login}
                        {issue.issue_updated_at ? ` Â· ${timeAgo(issue.issue_updated_at)}` : ""}
                        {issue.touchedPaths.length > 0
                          ? ` Â· ${issue.touchedPaths.length} file${issue.touchedPaths.length === 1 ? "" : "s"} touched`
                          : ""}
                        <span
                          aria-hidden="true"
                          className="text-primary ml-auto inline-flex shrink-0 items-center gap-1 font-medium opacity-0 transition-opacity group-hover:opacity-100"
                        >
                          Open
                          <ArrowUpRight className="size-3.5" />
                        </span>
                      </span>
                    </div>
                    );
                  })}
                </div>
              ) : (
                <div className="border-border bg-card rounded-2xl border border-dashed p-6 text-center">
                  <p className="text-sm font-medium">
                    {issues.length > 0
                      ? "Nothing matches that search."
                      : "No open issues or pull requests right now."}
                  </p>
                  <p className="text-muted-foreground mx-auto mt-2 max-w-md text-xs leading-relaxed">
                    {issues.length > 0
                      ? "Try a different word, or clear the pod filter."
                      : hint ||
                        "Open a pull request on GitHub and it appears here as a card â€” tap it to see its code, dependents, and blast radius before you change anything."}
                  </p>
                </div>
              )}

              {hasMore && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => void load(false)}
                    disabled={loadingMore}
                    className="rounded-full border border-border px-4 py-2 text-xs font-medium transition-colors hover:border-primary/40 disabled:opacity-50"
                  >
                    {loadingMore ? "Loadingâ€¦" : "Show more issues"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {segment === "activity" && (
        <div className="mt-5">
          <WorkspaceSignals
            workspaceId={workspaceId}
            initialFeed={initialFeed ?? null}
            {...(onOpenCowork ? { onOpenCowork } : {})}
          />
        </div>
      )}

      {segment === "radar" && (
        <div className="mt-5 space-y-4">
          {radar.presence.length === 0 ? (
            <div className="border-border bg-card rounded-2xl border border-dashed p-6">
              <p className="text-sm font-medium">No live edits on a boundary right now.</p>
              <p className="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
                The moment a pod or agent starts changing a public contract, their presence shows
                here â€” and if two pods overlap, Radar alerts before anything merges.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {radar.presence.map((entry) => (
                <section
                  key={entry.contractId}
                  className={`border-border bg-card rounded-2xl border p-5 ${entry.collision ? "border-l-2 border-l-rose-400" : ""}`}
                >
                  <p className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className="font-mono font-semibold">{entry.contractName}</span>
                    {entry.collision && (
                      <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[9px] font-semibold text-rose-300">
                        Collision
                      </span>
                    )}
                  </p>
                  <p className="text-muted-foreground mt-1 text-[11px]">
                    Owned by {unitNames[entry.ownerUnitId] ?? entry.ownerUnitId}
                    {entry.ownerLeadLogin ? ` (@${entry.ownerLeadLogin})` : ""}
                  </p>
                  {entry.edits.map((e, i) => (
                    <p
                      key={`${e.repository}#${e.number}-${i}`}
                      className="text-muted-foreground mt-2 text-[11px] leading-relaxed"
                    >
                      {e.authorLogin ? `@${e.authorLogin}` : "unknown author"} Â·{" "}
                      {unitNames[e.unitId] ?? e.unitId} Â· {e.repository}#{e.number}
                      {e.updatedAt ? ` Â· edited ${timeAgo(e.updatedAt)}` : ""}
                      <span className="text-foreground/80"> â€” {e.title}</span>
                    </p>
                  ))}
                </section>
              ))}
            </div>
          )}

          <p className="text-xs font-semibold">Boundary reviews</p>
          {radar.reviews.length === 0 ? (
            <p className="text-muted-foreground text-xs leading-relaxed">
              No boundary-crossing change is waiting for review. When one appears, it routes here to
              the owning pod&apos;s lead â€” with every downstream pod named.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {radar.reviews.map((r, i) => (
                <section
                  key={`${r.pr.repository}#${r.pr.number}-${r.contractId}-${i}`}
                  className="border-border bg-card rounded-2xl border p-5"
                >
                  <p className="text-[13px] leading-relaxed font-medium">
                    {r.pr.repository}#{r.pr.number} â€” {r.pr.title}
                  </p>
                  <p className="text-muted-foreground mt-1.5 text-[11px] leading-relaxed">
                    Touches {r.contractName} â†’ review by{" "}
                    {r.reviewByLeadLogin ? `@${r.reviewByLeadLogin}` : "the owning lead"} (
                    {unitNames[r.ownerUnitId] ?? r.ownerUnitId})
                    {r.notifyUnitIds.length > 0
                      ? ` Â· also notify ${r.notifyUnitIds.map((id) => unitNames[id] ?? id).join(", ")}`
                      : ""}
                  </p>
                  {onOpenCowork && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCowork(
                          `Boundary review: ${r.pr.repository}#${r.pr.number} (${r.pr.title}) touches ${r.contractName}. Check its downstream consumers and propose the review checks.`,
                        )
                      }
                      className="text-primary mt-2 inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                    >
                      Hand to Co Work <ArrowRight className="size-3" />
                    </button>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {segment === "handoffs" && (
        <div className="mt-5 space-y-5">
          {handoffs.lanes.length === 0 ? (
            <div className="border-border bg-card rounded-2xl border border-dashed p-6">
              <p className="text-sm font-medium">No pod is waiting on another right now.</p>
              <p className="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
                When an upstream change is in flight, the pods it unblocks light up here â€” signalled
                by Napier, not discovered by chatter.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {handoffs.lanes.map((lane, i) => (
                <section
                  key={`${lane.contractId}-${lane.upstreamUnitId}-${i}`}
                  className="border-border bg-card rounded-2xl border p-5"
                >
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    <span className="font-semibold">
                      {unitNames[lane.upstreamUnitId] ?? lane.upstreamUnitId}
                    </span>
                    <ArrowRight className="text-primary size-3.5" aria-hidden="true" />
                    <span className="font-mono text-[12px]">{lane.contractName}</span>
                    <ArrowRight className="text-primary size-3.5" aria-hidden="true" />
                    <span>
                      {lane.downstreamUnitIds.map((id) => unitNames[id] ?? id).join(", ")}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                        lane.status === "unblocked"
                          ? "bg-emerald-500/10 text-emerald-300"
                          : "bg-primary/10 text-primary"
                      }`}
                    >
                      {lane.status === "unblocked" ? "Unblocked" : "In flight"}
                    </span>
                  </p>
                  <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
                    {lane.signal}
                    {lane.pr ? ` ${lane.pr.repository}#${lane.pr.number} â€” ${lane.pr.title}` : ""}
                  </p>
                </section>
              ))}
            </div>
          )}

          <p className="text-xs font-semibold">Living invariants</p>
          {handoffs.invariants.length === 0 ? (
            <p className="text-muted-foreground text-xs leading-relaxed">
              No measured rule is attached to a contract yet. When a break is resolved, its lesson
              becomes a living invariant here â€” on the exact edge it governs.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {handoffs.invariants.map((inv, i) => (
                <section
                  key={`${inv.repository}-${inv.path ?? inv.title}-${i}`}
                  className="border-border bg-card border-l-2 border-l-amber-400/70 rounded-2xl border p-5"
                >
                  <p className="text-[13px] leading-relaxed font-semibold">{inv.title}</p>
                  <p className="text-muted-foreground mt-1 font-mono text-[11px] break-all">
                    {inv.repository}
                    {inv.path ? ` Â· ${inv.path}` : ""}
                    {inv.contractName ? ` Â· contract ${inv.contractName}` : ""}
                  </p>
                  <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
                    {inv.rule}
                  </p>
                  <p className="text-muted-foreground mt-2 text-[11px]">
                    Broke {inv.breakRatePercent}% of checked changes Â· confidence{" "}
                    {Math.round(inv.confidence * 100)}%
                  </p>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {segment === "ripple" && (
        <div className="mt-5 space-y-3">
          {(() => {
            const touchedIds = new Set(preflight.flatMap((pf) => pf.contracts.map((c) => c.id)));
            // Every watched boundary contract is selectable â€” touched ones
            // first. The ripple of an untouched contract still shows who
            // would break if it changes, which is the pre-flight value.
            const watched = boundaryContracts
              .filter((c) => c.consumers.length > 0 || c.externalConsumers.length > 0)
              .sort((a, b) =>
                touchedIds.has(a.id) === touchedIds.has(b.id)
                  ? a.id.localeCompare(b.id)
                  : touchedIds.has(a.id)
                    ? -1
                    : 1,
              );
            if (!watched.length)
              return (
                <div className="border-border bg-card rounded-2xl border border-dashed p-6">
                  <p className="text-sm font-medium">No watched contract yet.</p>
                  <p className="text-muted-foreground mt-2 max-w-md text-xs leading-relaxed">
                    Contracts appear automatically once repositories are analyzed and any file
                    imports their exports, APIs, or schemas â€” in this repo or another.
                  </p>
                </div>
              );
            const selectedContract =
              watched.find((c) => c.id === rippleId) ??
              watched.find((c) => touchedIds.has(c.id)) ??
              watched[0]!;
            const pfForContract = preflight.filter((pf) =>
              pf.contracts.some((c) => c.id === selectedContract.id),
            );
            const byUnit = new Map<string, { files: number; repos: Set<string> }>();
            for (const consumer of selectedContract.externalConsumers) {
              const row = byUnit.get(consumer.unitId) ?? { files: 0, repos: new Set<string>() };
              row.files += 1;
              row.repos.add(consumer.repository);
              byUnit.set(consumer.unitId, row);
            }
            return (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {watched.slice(0, 12).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setRippleId(c.id)}
                      aria-pressed={selectedContract.id === c.id}
                      className={`rounded-full border px-3 py-1.5 font-mono text-[11px] transition-colors ${
                        selectedContract.id === c.id
                          ? "border-foreground bg-foreground text-background font-medium"
                          : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                  {watched.length > 12 && (
                    <span className="text-muted-foreground self-center text-[10px]">
                      +{watched.length - 12} more watched
                    </span>
                  )}
                </div>
                <section className="border-border bg-card rounded-2xl border p-5 sm:p-6">
                  <p className="text-base font-semibold break-all">{selectedContract.name}</p>
                  <p className="text-muted-foreground mt-1 text-[12px]">
                    Owned by{" "}
                    {unitNames[selectedContract.ownerUnitId] ?? selectedContract.ownerUnitId} (
                    {selectedContract.owner})
                  </p>
                  {byUnit.size > 0 ? (
                    <ul className="mt-3 space-y-1.5">
                      {[...byUnit.entries()].map(([unitId, row]) => (
                        <li key={unitId} className="flex items-center gap-2 text-[12px]">
                          <ArrowRight
                            className="text-primary size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="font-medium">@{unitNames[unitId] ?? unitId}</span>
                          <span className="text-muted-foreground">
                            {row.files} consuming file{row.files === 1 ? "" : "s"} in{" "}
                            {[...row.repos].join(", ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-3 text-[12px] leading-relaxed">
                      No consumers outside its owning repository in stored analysis.
                    </p>
                  )}
                  {pfForContract.map((pf) => (
                    <div key={`${pf.pr.repository}#${pf.pr.number}`} className="mt-3">
                      <p className="text-[12px] leading-relaxed">
                        <span className="text-muted-foreground">Active edit: </span>
                        {pf.pr.url ? (
                          <a
                            href={pf.pr.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary font-mono hover:underline"
                          >
                            {pf.pr.repository}#{pf.pr.number}
                          </a>
                        ) : (
                          <span className="font-mono">
                            {pf.pr.repository}#{pf.pr.number}
                          </span>
                        )}{" "}
                        <span className="text-muted-foreground">
                          Â· @{unitNames[pf.pr.unitId] ?? pf.pr.unitId}
                        </span>
                      </p>
                      {pf.invariants?.length ? (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-amber-300/90">
                          History: {pf.invariants[0]!.title} â€” broke{" "}
                          {pf.invariants[0]!.breakRatePercent}% of checked changes.
                        </p>
                      ) : null}
                    </div>
                  ))}
                </section>
              </>
            );
          })()}
        </div>
      )}

    </div>
  );
}



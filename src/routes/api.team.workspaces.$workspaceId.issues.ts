import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubFetch, githubListIssues, githubToken, json } from "@/lib/integrations/github";
import { mapConcurrent } from "@/lib/map-concurrent";
import { indexAnalysis } from "@/lib/analysis/impact";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { resolveWorkspaceReadToken } from "@/lib/github-app-installations.server";
import type { RepoAnalysis } from "@/lib/analysis/types";

/**
 * Workspace issues — the list, and the full picture of one issue.
 *
 *   GET ?offset=N                    → the paginated feed (snapshots, then live)
 *   GET ?repo=owner/name&number=42   → issue intelligence for one issue:
 *     the issue, the commits and pull requests that created or closed it
 *     (straight from GitHub), the code they touched, who depends on that
 *     code, its micro-dependencies, and the blast radius of changing it.
 *
 * Everything is deterministic: stored analysis plus real GitHub data.
 * No AI key anywhere.
 */

const PAGE_SIZE = 200;
const LIVE_MAX_PAGES = 3;
const LIVE_MAX_REPOS = 6;

/** One issue row, in the exact shape the workspace panel reads. */
type IssueRow = {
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
  /** Files this issue actually touched — used for domain/path filtering in the panel. */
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
  /** Cross-repo impact: other team repositories whose code imports this. */
  organizationImpact: {
    repositories: Array<{
      repository: string;
      importers: DependencyEdge[];
      sharedServices: string[];
    }>;
    totalImporters: number;
  };
  /** The touched paths grouped by directory — where in the codebase it lives. */
  areas: Array<{ area: string; files: string[] }>;
  codeLink: string;
};

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normPath(value: unknown): string {
  return str(value)
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "");
}

function nearby(touched: string, candidate: string) {
  const a = normPath(touched).replace(/\/$/, "");
  const b = normPath(candidate).replace(/\/$/, "");
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

function impactLevelFor(runtimeDependents: number): "Low" | "Moderate" | "High" | "Critical" {
  if (runtimeDependents >= 25) return "Critical";
  if (runtimeDependents >= 10) return "High";
  if (runtimeDependents >= 3) return "Moderate";
  return "Low";
}

/** Normalizes one raw GitHub issue into the panel's row shape. */
function toIssueRow(item: Record<string, unknown>, repositoryFullName: string): IssueRow {
  const user = (item["user"] ?? {}) as Record<string, unknown>;
  const labels = Array.isArray(item["labels"])
    ? (item["labels"] as Array<{ name?: string }>).map((label) => str(label?.name)).filter(Boolean)
    : [];
  return {
    repository_full_name: repositoryFullName,
    issue_id: str(item["id"], str(item["number"])),
    issue_number: str(item["number"]),
    title: str(item["title"], "Untitled GitHub issue").slice(0, 300),
    body: str(item["body"]).slice(0, 1200),
    state: str(item["state"], "unknown"),
    url: str(item["html_url"]).slice(0, 1000),
    issue_updated_at: str(item["updated_at"], str(item["created_at"])),
    labels,
    is_pull_request: item["pull_request"] !== undefined,
    author_login: str(user["login"]).slice(0, 100),
    contributor_github_login: "",
    snapshot_created_at: new Date().toISOString(),
    touchedPaths: [],
  };
}

/** Files an issue touched, computed from its linked commits and pull requests.
 * Real GitHub data only — never guessed. */
async function touchedPathsForIssue(
  token: string,
  owner: string,
  repo: string,
  issueNumber: string,
): Promise<string[]> {
  const touchedPaths = new Set<string>();
  try {
    const timeline = await githubFetch<Array<Record<string, unknown>>>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${encodeURIComponent(issueNumber)}/timeline?per_page=50`,
    );
    const commitShas = new Set<string>();
    const pullNumbers = new Set<string>();
    for (const event of timeline) {
      const eventName = str(event["event"]);
      const source = (event["source"] ?? {}) as Record<string, unknown>;
      const referenced = Object.keys(source).length ? source : event;
      if (eventName === "closed" || eventName === "referenced") {
        const sha = str(event["commit_id"]) || str(referenced["commit_id"]);
        if (sha) commitShas.add(sha);
      }
      if (eventName === "cross-referenced") {
        const sha = str(referenced["commit_id"]);
        if (sha) commitShas.add(sha);
        const pullNumber = str(referenced["number"]);
        if (pullNumber && referenced["pull_request"]) pullNumbers.add(pullNumber);
      }
    }
    for (const sha of [...commitShas].slice(0, 8)) {
      try {
        const commit = await githubFetch<Record<string, unknown>>(
          token,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`,
        );
        const files = Array.isArray(commit["files"])
          ? (commit["files"] as Array<Record<string, unknown>>)
              .map((file) => normPath(file["filename"]))
              .filter(Boolean)
          : [];
        for (const file of files) touchedPaths.add(file);
      } catch {
        // Skip silently.
      }
    }
    for (const pullNumber of [...pullNumbers].slice(0, 5)) {
      try {
        const files = await githubFetch<Array<Record<string, unknown>>>(
          token,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${encodeURIComponent(pullNumber)}/files?per_page=50`,
        )
          .then((rows) => rows.map((row) => normPath(row["filename"])).filter(Boolean))
          .catch(() => [] as string[]);
        for (const file of files) touchedPaths.add(file);
      } catch {
        // Skip silently.
      }
    }
  } catch {
    // Timeline may not be available; return empty.
  }
  return [...touchedPaths].slice(0, 30);
}

/**
 * Live fallback: read the workspace's linked repositories and fetch their
 * issues straight from GitHub. A connected user should never stare at an empty
 * list just because a snapshot missed the issues payload.
 */
async function liveIssueFeed(
  token: string,
  workspaceId: string,
): Promise<{ issues: IssueRow[]; repositories: string[] }> {
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("repository_full_name")
    .eq("workspace_id", workspaceId)
    .order("repository_full_name", { ascending: true })
    .limit(40);
  if (links.error || !links.data) return { issues: [], repositories: [] };

  const repositories = [
    ...new Set(
      links.data
        .map((row) => str((row as { repository_full_name?: unknown })["repository_full_name"]))
        .filter(Boolean),
    ),
  ].slice(0, LIVE_MAX_REPOS);

  const perRepo = await mapConcurrent(repositories, 3, async (repositoryFullName) => {
    const [owner, repo] = repositoryFullName.split("/");
    if (!owner || !repo) return [] as IssueRow[];
    try {
      const items = await githubListIssues(token, owner, repo, LIVE_MAX_PAGES);
      return items
        .filter((item) => typeof item === "object" && item !== null)
        .map((item) => toIssueRow(item, repositoryFullName));
    } catch {
      return [] as IssueRow[];
    }
  });

  const issues = perRepo
    .flat()
    .sort((a, b) => (a.issue_updated_at < b.issue_updated_at ? 1 : -1))
    .slice(0, 200);

  // Populate touchedPaths for domain filtering. Real GitHub data from commits
  // and pull requests — nothing invented. Limited to keep requests bounded.
  const firstBatch = issues.slice(0, 12);
  const rest = issues.slice(12);
  const resolvedFirstBatch = await mapConcurrent(firstBatch, 3, async (issue) => {
    const [owner, repo] = issue.repository_full_name.split("/");
    if (!owner || !repo) return issue;
    try {
      const paths = await touchedPathsForIssue(token, owner, repo, issue.issue_number);
      return { ...issue, touchedPaths: paths };
    } catch {
      return issue;
    }
  });
  const finalIssues = [...resolvedFirstBatch, ...rest];

  return { issues: finalIssues, repositories };
}

/** Issue intelligence: the issue, its code, its dependencies, its impact. */
async function issueDetail(
  token: string,
  repo: string,
  number: string,
  workspaceId: string,
): Promise<IssueDetail> {
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error("Repository must look like owner/name.");

  // Issue and timeline are independent reads — fetch them together.
  // (A missing timeline just means the issue stays partially unthreaded.)
  const timelinePromise = githubFetch<Array<Record<string, unknown>>>(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${encodeURIComponent(number)}/timeline?per_page=100`,
  ).catch(() => [] as Array<Record<string, unknown>>);
  const issue = await githubFetch<Record<string, unknown>>(
    token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${encodeURIComponent(number)}`,
  );
  const timeline = await timelinePromise;

  // Commits and pulls named by the timeline. `cross-referenced` carries a
  // commit or a pull; `closed` carries the commit that closed the issue.
  const commitShas = new Set<string>();
  const pullNumbers = new Set<string>();
  for (const event of timeline) {
    const eventName = str(event["event"]);
    const source = (event["source"] ?? {}) as Record<string, unknown>;
    const referenced = (Object.keys(source).length ? source : event) as Record<string, unknown>;
    if (eventName === "closed" || eventName === "referenced") {
      const sha = str(event["commit_id"]) || str(referenced["commit_id"]);
      if (sha) commitShas.add(sha);
    }
    if (eventName === "cross-referenced") {
      const sha = str(referenced["commit_id"]);
      if (sha) commitShas.add(sha);
      const pullNumber = str(referenced["number"]);
      if (pullNumber && referenced["pull_request"]) pullNumbers.add(pullNumber);
    }
  }

  // Each commit's touched files, and each pull request's touched files —
  // the code that actually moved.
  const linkedCommits: IssueDetail["linkedCommits"] = [];
  const touchedPaths = new Set<string>();
  const commitResults = await mapConcurrent([...commitShas].slice(0, 12), 3, async (sha) => {
    try {
      const commit = await githubFetch<Record<string, unknown>>(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits/${encodeURIComponent(sha)}`,
      );
      const files = Array.isArray(commit["files"])
        ? (commit["files"] as Array<Record<string, unknown>>)
            .map((file) => normPath(file["filename"]))
            .filter(Boolean)
        : [];
      const commitData = (commit["commit"] ?? {}) as Record<string, unknown>;
      const author = (commitData["author"] ?? {}) as Record<string, unknown>;
      return {
        sha: sha.slice(0, 7),
        message: str(commitData["message"], "(no message)").split("\n")[0]!.slice(0, 120),
        date: str(author["date"]),
        url: str(commit["html_url"]),
        files,
      };
    } catch {
      // A commit can vanish or be private to a fork; skip it silently.
      return null;
    }
  });
  for (const item of commitResults) {
    if (!item) continue;
    linkedCommits.push(item);
    for (const file of item.files) touchedPaths.add(file);
  }

  const linkedPulls: IssueDetail["linkedPulls"] = [];
  const pullResults = await mapConcurrent([...pullNumbers].slice(0, 8), 3, async (pullNumber) => {
    try {
      const pull = await githubFetch<Record<string, unknown>>(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${encodeURIComponent(pullNumber)}`,
      );
      const files = await githubFetch<Array<Record<string, unknown>>>(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${encodeURIComponent(pullNumber)}/files?per_page=100`,
      )
        .then((rows) => rows.map((row) => normPath(row["filename"])).filter(Boolean))
        .catch(() => [] as string[]);
      return {
        number: pullNumber,
        title: str(pull["title"], "(no title)"),
        state: str(pull["state"]) + (pull["merged_at"] ? " (merged)" : ""),
        merged: Boolean(pull["merged_at"]),
        url: str(pull["html_url"]),
        files,
      };
    } catch {
      // Same as commits: a missing pull must not fail the page.
      return null;
    }
  });
  for (const item of pullResults) {
    if (!item) continue;
    linkedPulls.push(item);
    for (const file of item.files) touchedPaths.add(file);
  }

  // The stored analysis turns touched paths into real dependency facts.
  const ingestion = await supabaseAdmin
    .from("repository_ingestions")
    .select("payload")
    .eq("provider", "github")
    .eq("repository_full_name", repo)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const analysis =
    (ingestion.data?.payload as { analysis?: RepoAnalysis } | null)?.analysis ?? null;

  const direct: DependencyEdge[] = [];
  const micro: DependencyEdge[] = [];
  const tests = new Set<string>();
  const services = new Set<string>();
  const entrypoints = new Set<string>();
  let runtimeDependents = 0;

  if (analysis) {
    const index = indexAnalysis(analysis);
    const touched = [...touchedPaths];
    const touchedSet = new Set(touched);

    // Direct dependents: files that import anything touched, with the exact
    // import line — the "who breaks if you change this" list.
    for (const [path] of index.files)
      for (const edge of index.dependents.get(path) ?? []) {
        const importer = edge.path;
        if (!touched.some((item) => nearby(item, path)) || touchedSet.has(importer)) continue;
        if (direct.some((item) => item.path === importer)) continue;
        direct.push({
          path: importer,
          role: str(index.files.get(importer)?.role, "other"),
          line: edge.line,
        });
      }

    // Micro-dependencies: what the touched code imports itself — the layer
    // below, so a fix knows what it depends on.
    for (const [path, edges] of index.dependencies) {
      if (!touched.some((item) => nearby(item, path))) continue;
      for (const edge of edges) {
        if (touchedSet.has(edge.path) || micro.some((item) => item.path === edge.path)) continue;
        micro.push({
          path: edge.path,
          role: str(index.files.get(edge.path)?.role, "other"),
          line: edge.line,
        });
      }
    }

    // Tests, services and entrypoints in scope of the touched code.
    for (const touchedPath of touched)
      for (const [path, file] of index.files) {
        if (!nearby(touchedPath, path)) continue;
        if (file.role === "test") tests.add(path);
        for (const service of file.services ?? []) services.add(str(service));
        if (file.role === "route" || file.role === "api") entrypoints.add(path);
      }

    for (const item of new Set(direct.map((edge) => edge.path))) {
      const role = index.files.get(item)?.role;
      if (role !== "test" && role !== "generated") runtimeDependents += 1;
    }
  }

  const issueUser = (issue["user"] ?? {}) as Record<string, unknown>;
  const labels = Array.isArray(issue["labels"])
    ? (issue["labels"] as Array<{ name?: string }>).map((label) => str(label?.name)).filter(Boolean)
    : [];

  // Organization-wide: other team repositories whose stored analysis imports
  // the code this issue touched — the impact a single repository cannot see.
  const organizationRepositories: IssueDetail["organizationImpact"]["repositories"] = [];
  const links = await supabaseAdmin
    .from("team_workspace_repositories")
    .select("repository_full_name")
    .eq("workspace_id", workspaceId)
    .order("repository_full_name", { ascending: true })
    .limit(20);
  const otherRepositories = [
    ...new Set(
      ((links.data ?? []) as Array<{ repository_full_name: string }>)
        .map((row) => str(row.repository_full_name))
        .filter((item) => item && item !== repo),
    ),
  ].slice(0, 6);

  const otherResults = await Promise.all(
    otherRepositories.map(async (otherRepo) => {
      const ingestion = await supabaseAdmin
        .from("repository_ingestions")
        .select("payload")
        .eq("provider", "github")
        .eq("repository_full_name", otherRepo)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const otherAnalysis = (ingestion.data?.payload as { analysis?: RepoAnalysis } | null)
        ?.analysis;
      if (!otherAnalysis) return null;
      const otherIndex = indexAnalysis(otherAnalysis);
      const importers: DependencyEdge[] = [];
      for (const [filePath] of otherIndex.files)
        for (const edge of otherIndex.dependents.get(filePath) ?? []) {
          const importer = edge.path;
          if (![...touchedPaths].some((item) => nearby(item, filePath))) continue;
          if (importers.some((item) => item.path === importer)) continue;
          importers.push({
            path: importer,
            role: str(otherIndex.files.get(importer)?.role, "other"),
            line: edge.line,
          });
        }
      if (importers.length === 0) return null;
      const shared = [
        ...new Set(importers.flatMap((item) => otherIndex.files.get(item.path)?.services ?? [])),
      ];
      return {
        repository: otherRepo,
        importers: importers.slice(0, 20),
        sharedServices: shared.map((service) => str(service)).slice(0, 8),
      };
    }),
  );
  for (const entry of otherResults) if (entry) organizationRepositories.push(entry);

  // Touched paths grouped by directory — "where in the codebase" in one glance.
  const areaMap = new Map<string, string[]>();
  for (const file of [...touchedPaths].slice(0, 60)) {
    const parts = file.split("/");
    const area = parts.length > 1 ? parts.slice(0, -1).join("/") : "(root)";
    areaMap.set(area, [...(areaMap.get(area) ?? []), file]);
  }
  const areas = [...areaMap.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([area, files]) => ({ area, files }));

  return {
    issue: {
      number: str(issue["number"], number),
      title: str(issue["title"], "Untitled issue"),
      body: str(issue["body"]).slice(0, 4000),
      state: str(issue["state"], "unknown"),
      url: str(issue["html_url"]),
      author: str(issueUser["login"], "unknown"),
      labels,
      createdAt: str(issue["created_at"]),
      updatedAt: str(issue["updated_at"]),
      repositoryFullName: repo,
      isPullRequest: issue["pull_request"] !== undefined,
      comments: typeof issue["comments"] === "number" ? issue["comments"] : 0,
    },
    linkedCommits,
    linkedPulls,
    touchedPaths: [...touchedPaths].slice(0, 60),
    dependencies: {
      direct: direct.slice(0, 40),
      directCount: direct.length,
      micro: micro.slice(0, 40),
      tests: [...tests].slice(0, 12),
      services: [...services].slice(0, 12),
      entrypoints: [...entrypoints].slice(0, 12),
    },
    impact: {
      level: impactLevelFor(runtimeDependents),
      runtimeDependents,
      verdict:
        runtimeDependents >= 10
          ? `Changing this code reaches ${runtimeDependents} runtime dependent(s) — review every one before merging.`
          : runtimeDependents > 0
            ? `Changing this code reaches ${runtimeDependents} runtime dependent(s).`
            : "No runtime dependents found in the stored analysis.",
    },
    organizationImpact: {
      repositories: organizationRepositories,
      totalImporters: organizationRepositories.reduce(
        (sum, item) => sum + item.importers.length,
        0,
      ),
    },
    areas,
    codeLink:
      touchedPaths.size > 0
        ? `https://github.com/${owner}/${name}/blob/HEAD/${[...touchedPaths][0]}`
        : str(issue["html_url"]),
  };
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/issues")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);

          // One route, two jobs: an issue's full picture, or the list.
          const detailRepo = url.searchParams.get("repo") ?? "";
          const detailNumber = url.searchParams.get("number") ?? "";
          if (detailRepo && detailNumber) {
            // OAuth cookie first; App-installed workspaces read through
            // the bound installation token instead of failing with 401.
            const token = await resolveWorkspaceReadToken(params.workspaceId, githubToken(request));
            if (!token)
              return json(
                { error: "Connect GitHub or install the GitHub App first." },
                { status: 401 },
              );
            return json(await issueDetail(token, detailRepo, detailNumber, params.workspaceId));
          }

          const rawOffset = Number(url.searchParams.get("offset") ?? 0);
          const offset = Number.isSafeInteger(rawOffset)
            ? Math.max(0, Math.min(rawOffset, 100_000))
            : 0;

          // Stored snapshots first: free, fast, and already normalized.
          const { data, error } = await supabaseAdmin.rpc("team_workspace_issue_feed", {
            p_workspace_id: params.workspaceId,
            p_limit: PAGE_SIZE,
            p_offset: offset,
          });
          if (error) throw new Error("Could not load workspace GitHub issues.");
          const snapshotIssues = (data ?? []) as IssueRow[];

          // Ensure every row has touchedPaths (the RPC may predate this field).
          const normalizedSnapshotIssues = snapshotIssues.map((issue) => ({
            ...issue,
            touchedPaths: issue.touchedPaths ?? [],
          }));

          // A stored snapshot is a point in time, not a live issue feed. This used
          // to fetch from GitHub only when the snapshot list was EMPTY — so a
          // workspace with one old issue from three months ago was stuck with
          // that single row forever, no matter how many issues existed now.
          // With a connected session, always read live on the first page and
          // merge it with the stored rows, newest first, one row per issue.
          const token = await resolveWorkspaceReadToken(params.workspaceId, githubToken(request));
          if (offset === 0 && token) {
            const live = await liveIssueFeed(token, params.workspaceId);
            const merged = new Map<string, IssueRow>();
            for (const row of live.issues)
              merged.set(`${row.repository_full_name}#${row.issue_number}`, row);
            for (const row of normalizedSnapshotIssues) {
              const key = `${row.repository_full_name}#${row.issue_number}`;
              const existing = merged.get(key);
              // Live GitHub data wins a tie. A snapshot only replaces it when
              // that snapshot is genuinely newer.
              if (!existing) merged.set(key, row);
              else if (existing.issue_updated_at < row.issue_updated_at) merged.set(key, row);
            }
            const issues = [...merged.values()].sort((a, b) =>
              b.issue_updated_at.localeCompare(a.issue_updated_at),
            );
            if (issues.length > 0)
              return json({
                issues,
                nextOffset: normalizedSnapshotIssues.length,
                hasMore: normalizedSnapshotIssues.length === PAGE_SIZE,
                source: live.issues.length ? "github-live+merged" : "github-snapshots",
                repositoriesSearched: live.repositories,
                liveCount: live.issues.length,
                storedCount: normalizedSnapshotIssues.length,
              });
            if (live.repositories.length === 0)
              return json({
                issues: [],
                nextOffset: 0,
                hasMore: false,
                source: "no-linked-repositories",
                hint: "Connect a repository to this workspace, then sync it.",
              });
          }

          return json({
            issues: normalizedSnapshotIssues,
            nextOffset: offset + normalizedSnapshotIssues.length,
            hasMore: normalizedSnapshotIssues.length === PAGE_SIZE,
            source: "github-snapshots",
            ...(token
              ? {}
              : {
                  hint: "Connect GitHub in this workspace to read live issues in addition to stored snapshots.",
                }),
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

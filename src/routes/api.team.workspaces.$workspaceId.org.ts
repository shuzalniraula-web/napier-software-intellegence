import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  analyzeRepositoryLive,
  githubFetch,
  githubListIssues,
  json,
} from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { buildOrgUnits, type OrgMemberInput } from "@/lib/org-units";
import {
  classifyBoundaries,
  groupMergeBundles,
  groupRootThreads,
  type BundlePrInput,
  type ThreadSymptom,
} from "@/lib/org-boundary";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";
import { deriveContractRisks, deriveMemoryHits, deriveRecurrences } from "@/lib/deep-activity";
import { buildPreflight, deriveHandoffs, deriveRadar, findCollisions } from "@/lib/cross-changes";
import { consequenceOverview } from "@/lib/consequence-memory.server";
import { fetchRustWorker, rustWorkerBinding } from "@/lib/rust-worker.server";
import { resolveWorkspaceReadToken } from "@/lib/github-app-installations.server";
import { mapConcurrent } from "@/lib/map-concurrent";
import type { RepositorySnapshot } from "@/lib/repository-graph";

/**
 * The org object for a workspace: derived units (SAP spine), boundary
 * contracts, and merge bundles (Palantir objects) — all computed
 * deterministically from memberships, stored analyses, and live open PRs.
 *
 *   GET /api/team/workspaces/$id/org
 *
 * Structure is inferred, never configured: pods come from members' team
 * names, domains from leads who share a reports-to target, repos attach to
 * their contributor's pod. Missing analyses/PR access degrade to honest
 * `notes` in the payload — never invented structure.
 */

const MAX_SNAPSHOT_REPOS = 6;

// Live analyses are expensive (tarball download + parse). Cache per isolate
// for 10 minutes so tab switches don't re-download the same repos.
const LIVE_ANALYSIS_TTL_MS = 10 * 60_000;
const liveAnalysisCache = new Map<string, { at: number; snapshot: RepositorySnapshot }>();
const MAX_PR_REPOS = 6;
const MAX_PR_FILE_FETCHES = 14;
const MAX_THREAD_ISSUES = 8;

type MemberRow = {
  github_user_id: string;
  github_login: string;
  role: string | null;
  team_name: string | null;
  reports_to_github_user_id: string | null;
  technical_lead: boolean | null;
};

type RepoRow = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
};

async function loadSnapshot(
  repositoryFullName: string,
  token: string | null,
  liveAnalyzed: string[],
  liveFailures: string[],
): Promise<RepositorySnapshot | null> {
  const { data } = await supabaseAdmin
    .from("repository_ingestions")
    .select("payload")
    .eq("provider", "github")
    .eq("repository_full_name", repositoryFullName)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const payload = data?.payload as RepositorySnapshot | null;
  // An analysis with zero files is as good as missing: fall through to live.
  if (payload?.analysis && (payload.analysis.files?.length ?? 0) > 0) {
    return {
      ...payload,
      repository: { full_name: repositoryFullName, ...(payload.repository ?? {}) },
    };
  }
  // No usable stored analysis: analyze live from GitHub with the caller's
  // token (same tarball + engine ingestion uses) so connected workspaces
  // light up immediately instead of staying empty until a manual re-ingest.
  // Failures are reported in notes, never swallowed silently.
  if (token) {
    const cached = liveAnalysisCache.get(repositoryFullName);
    if (cached && Date.now() - cached.at < LIVE_ANALYSIS_TTL_MS) {
      liveAnalyzed.push(repositoryFullName);
      return cached.snapshot;
    }
    try {
      const live = await analyzeRepositoryLive(token, repositoryFullName);
      liveAnalysisCache.set(repositoryFullName, {
        at: Date.now(),
        snapshot: live as RepositorySnapshot,
      });
      liveAnalyzed.push(repositoryFullName);
      return live as RepositorySnapshot;
    } catch (cause) {
      liveFailures.push(
        `${repositoryFullName}: ${cause instanceof Error ? cause.message.slice(0, 120) : "live analysis failed"}`,
      );
      return null;
    }
  }
  return null;
}

async function openPrsWithFiles(
  token: string,
  repositories: string[],
  notes: string[],
): Promise<BundlePrInput[]> {
  // Repositories and their PR-file fetches run with bounded concurrency
  // (3 in flight): enough speed, never a GitHub burst that triggers
  // secondary rate-limit sleeps. The file budget counter increments
  // synchronously per launch, so the cap holds.
  let fileFetches = 0;
  const perRepo = await mapConcurrent(
    repositories.slice(0, MAX_PR_REPOS),
    3,
    async (repositoryFullName) => {
      const [owner, repo] = repositoryFullName.split("/");
      if (!owner || !repo) return [] as BundlePrInput[];
      let pulls: Array<Record<string, unknown>>;
      try {
        const rows = await githubFetch<Array<Record<string, unknown>>>(
          token,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&per_page=30`,
        );
        pulls = Array.isArray(rows) ? rows : [];
      } catch {
        notes.push(`Open PRs could not be read for ${repositoryFullName}.`);
        return [] as BundlePrInput[];
      }
      const mapped = await mapConcurrent(pulls, 3, async (pull): Promise<BundlePrInput | null> => {
        const number = String(pull["number"] ?? "");
        if (!number) return null;
        let touchedPaths: string[] = [];
        if (fileFetches < MAX_PR_FILE_FETCHES) {
          fileFetches += 1;
          touchedPaths = await githubFetch<Array<Record<string, unknown>>>(
            token,
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${encodeURIComponent(number)}/files?per_page=100`,
          )
            .then((rows) =>
              (Array.isArray(rows) ? rows : [])
                .map((r) =>
                  String(r["filename"] ?? "")
                    .replace(/\\/g, "/")
                    .replace(/^\.\//, ""),
                )
                .filter(Boolean),
            )
            .catch(() => [] as string[]);
        }
        return {
          repositoryFullName,
          number,
          title: String(pull["title"] ?? "Untitled pull request").slice(0, 200),
          url: String(pull["html_url"] ?? ""),
          authorLogin: String(
            (pull["user"] as Record<string, unknown> | undefined)?.["login"] ?? "",
          ),
          updatedAt: String(pull["updated_at"] ?? ""),
          touchedPaths,
        };
      });
      return mapped.filter((r): r is BundlePrInput => r !== null);
    },
  );
  return perRepo.flat();
}

/**
 * Upstream origin refs for one GitHub issue, from its timeline — the same
 * evidence the issue detail view uses: commits that referenced/closed it and
 * pulls cross-referenced from it. Real GitHub data only.
 */
async function originRefsForIssue(
  token: string,
  repositoryFullName: string,
  issueNumber: string,
): Promise<string[]> {
  const [owner, repo] = repositoryFullName.split("/");
  if (!owner || !repo) return [];
  const refs = new Set<string>();
  try {
    const timeline = await githubFetch<Array<Record<string, unknown>>>(
      token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${encodeURIComponent(issueNumber)}/timeline?per_page=50`,
    );
    for (const event of Array.isArray(timeline) ? timeline : []) {
      const eventName = String(event["event"] ?? "");
      const source = (event["source"] ?? {}) as Record<string, unknown>;
      const referenced = Object.keys(source).length ? source : event;
      if (eventName === "closed" || eventName === "referenced") {
        const sha = String(event["commit_id"] ?? referenced["commit_id"] ?? "");
        if (sha) refs.add(`commit:${sha}`);
      }
      if (eventName === "cross-referenced") {
        const sha = String(referenced["commit_id"] ?? "");
        if (sha) refs.add(`commit:${sha}`);
        const pullNumber = String(referenced["number"] ?? "");
        if (pullNumber && referenced["pull_request"])
          refs.add(`pull:${repositoryFullName}#${pullNumber}`);
      }
    }
  } catch {
    // A missing timeline just means this issue stays unthreaded.
  }
  return [...refs];
}

function signalOriginSha(payload: Record<string, unknown> | null | undefined): string {
  if (!payload) return "";
  const candidates = [
    payload["head_sha"],
    payload["sha"],
    (payload["commit"] as Record<string, unknown> | undefined)?.["id"],
  ];
  for (const c of candidates) if (typeof c === "string" && c) return c;
  return "";
}

/**
 * Root-cause threads: open issues grouped by shared upstream origin
 * (commit/pull from their timelines), plus error/warning signals that
 * reference the same origin sha. Bounded and fail-soft per issue.
 */
async function computeThreads(
  token: string | null,
  workspaceId: string,
  repositories: string[],
  unitOfRepo: (repo: string) => string,
  notes: string[],
  prefetchedSignals?: Awaited<ReturnType<typeof loadWorkspaceSignals>>["signals"],
) {
  const symptoms: ThreadSymptom[] = [];

  if (token) {
    const openIssues: Array<{
      repositoryFullName: string;
      number: string;
      title: string;
      url: string;
    }> = [];
    const perRepoIssues = await mapConcurrent(
      repositories.slice(0, MAX_PR_REPOS),
      3,
      async (repositoryFullName) => {
        const [owner, repo] = repositoryFullName.split("/");
        if (!owner || !repo) return [];
        try {
          const rows = await githubListIssues(token, owner, repo, 1);
          return rows
            .filter(
              (row) => String(row["state"] ?? "") === "open" && row["pull_request"] === undefined,
            )
            .map((row) => ({
              repositoryFullName,
              number: String(row["number"] ?? ""),
              title: String(row["title"] ?? "Untitled issue").slice(0, 200),
              url: String(row["html_url"] ?? ""),
            }));
        } catch {
          notes.push(`Open issues could not be read for ${repositoryFullName}.`);
          return [];
        }
      },
    );
    openIssues.push(...perRepoIssues.flat());
    const traced = await mapConcurrent(
      openIssues.slice(0, MAX_THREAD_ISSUES),
      3,
      async (issue) => ({
        issue,
        originRefs: await originRefsForIssue(token, issue.repositoryFullName, issue.number),
      }),
    );
    for (const { issue, originRefs } of traced) {
      if (!originRefs.length) continue;
      symptoms.push({
        kind: "issue",
        repositoryFullName: issue.repositoryFullName,
        unitId: unitOfRepo(issue.repositoryFullName),
        title: issue.title,
        url: issue.url,
        number: issue.number,
        state: "open",
        originRefs,
      });
    }
    if (openIssues.length > MAX_THREAD_ISSUES)
      notes.push(`Root-cause threading covered the first ${MAX_THREAD_ISSUES} open issues.`);
  }

  try {
    const signals =
      prefetchedSignals ?? (await loadWorkspaceSignals(workspaceId, null, 200)).signals;
    for (const signal of signals) {
      if (signal.source !== "github") continue;
      if (
        signal.severity !== "warning" &&
        signal.severity !== "error" &&
        signal.severity !== "critical"
      )
        continue;
      const sha = signalOriginSha(signal.payload);
      if (!sha || !signal.repository_full_name) continue;
      symptoms.push({
        kind: "signal",
        repositoryFullName: signal.repository_full_name,
        unitId: unitOfRepo(signal.repository_full_name),
        title: signal.title,
        state: signal.severity,
        originRefs: [`commit:${sha}`],
      });
    }
  } catch {
    // Signals are additive; threads from issues still stand.
  }

  return groupRootThreads(symptoms);
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/org")({
  server: {
    handlers: {
      GET: async ({ request, params, context }) => {
        try {
          const { identity, token, github } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);

          const [{ data: memberRows }, { data: repoRows }, { data: wsRow }] = await Promise.all([
            supabaseAdmin
              .from("team_workspace_members")
              .select(
                "github_user_id, github_login, role, team_name, reports_to_github_user_id, technical_lead",
              )
              .eq("workspace_id", params.workspaceId)
              .order("joined_at", { ascending: true })
              .limit(100),
            supabaseAdmin
              .from("team_workspace_repositories")
              .select(
                "repository_full_name, contributor_github_user_id, contributor_github_login, ingestion_id",
              )
              .eq("workspace_id", params.workspaceId)
              .order("repository_full_name", { ascending: true })
              .limit(100),
            supabaseAdmin
              .from("team_workspaces")
              .select("name")
              .eq("id", params.workspaceId)
              .maybeSingle(),
          ]);

          const members: OrgMemberInput[] = ((memberRows ?? []) as MemberRow[]).map((r) => ({
            githubUserId: r.github_user_id,
            githubLogin: r.github_login,
            role: r.role,
            teamName: r.team_name,
            reportsToGithubUserId: r.reports_to_github_user_id,
            technicalLead: r.technical_lead,
          }));
          const repositories = (repoRows ?? []) as RepoRow[];

          const org = buildOrgUnits({
            workspaceName: String(wsRow?.name ?? "Workspace"),
            members,
            repositories: repositories.map((r) => ({
              repositoryFullName: r.repository_full_name,
              contributorGithubLogin: r.contributor_github_login,
              contributorGithubUserId: r.contributor_github_user_id,
            })),
          });

          // OAuth when the caller connected GitHub; otherwise the bound
          // App installation's token — App-only workspaces must still get
          // live analyses, contracts, and open PRs (previously everything
          // silently degraded to stored-only here, i.e. empty).
          const tokenForGithub = await resolveWorkspaceReadToken(
            params.workspaceId,
            github ? token : null,
          );
          const notes: string[] = [];
          const liveAnalyzed: string[] = [];
          const liveFailures: string[] = [];
          // Independent heavy reads start NOW and overlap — the response
          // waits for the slowest branch, not the sum of all of them.
          const signalsPromise = loadWorkspaceSignals(params.workspaceId, null, 200)
            .then((r) => r.signals)
            .catch(() => {
              notes.push("Activity signals could not be read for derived intelligence.");
              return [] as Awaited<ReturnType<typeof loadWorkspaceSignals>>["signals"];
            });
          const lessonsPromise = consequenceOverview(params.workspaceId)
            .then((r) => r.lessons)
            .catch(() => {
              notes.push("Consequence memory could not be read for lesson hits.");
              return [] as Awaited<ReturnType<typeof consequenceOverview>>["lessons"];
            });
          const threadsPromise = signalsPromise.then((sigs) =>
            computeThreads(
              tokenForGithub,
              params.workspaceId,
              repositories.map((r) => r.repository_full_name),
              (repo) => org.repoToUnitId[repo] ?? "org",
              notes,
              sigs,
            ),
          );
          const prsPromise: Promise<BundlePrInput[]> = tokenForGithub
            ? openPrsWithFiles(
                tokenForGithub,
                repositories.map((r) => r.repository_full_name),
                notes,
              )
            : Promise.resolve([]);

          const snapshots: RepositorySnapshot[] = [];
          const loadedSnapshots = await Promise.all(
            repositories
              .slice(0, MAX_SNAPSHOT_REPOS)
              .map((repo) =>
                loadSnapshot(
                  repo.repository_full_name,
                  tokenForGithub,
                  liveAnalyzed,
                  liveFailures,
                ).then((snapshot) => ({ name: repo.repository_full_name, snapshot })),
              ),
          );
          for (const { name, snapshot } of loadedSnapshots) {
            if (snapshot) snapshots.push(snapshot);
            else notes.push(`No stored analysis for ${name} — its contracts are unknown.`);
          }
          if (liveAnalyzed.length)
            notes.push(
              `Analyzed live from GitHub (no stored analysis): ${liveAnalyzed.join(", ")}.`,
            );
          if (liveFailures.length) notes.push(`Live analysis failed — ${liveFailures.join(" · ")}`);
          if (repositories.length > MAX_SNAPSHOT_REPOS)
            notes.push(
              `Boundary analysis covered the first ${MAX_SNAPSHOT_REPOS} of ${repositories.length} repositories.`,
            );

          const boundary = classifyBoundaries(snapshots, (repo) => org.repoToUnitId[repo] ?? "org");

          const prs = await prsPromise;
          if (!tokenForGithub && repositories.length)
            notes.push("Connect GitHub to see merge bundles from open pull requests.");

          const bundles = groupMergeBundles(prs, boundary);

          // Signals loaded once (started above), shared by threads + deep activity.
          const sharedSignals = await signalsPromise;
          const activitySignals = sharedSignals.map((s) => ({
            source: s.source,
            repositoryFullName: s.repository_full_name,
            path: s.path,
            actor: s.actor,
            severity: s.severity,
            title: s.title,
            occurredAt: s.occurred_at,
          }));

          const threads = await threadsPromise;

          // Deep activity: contract risks, recurrences, memory hits.
          const lessons = await lessonsPromise;
          const deepActivity = {
            contractRisks: deriveContractRisks(activitySignals, boundary),
            recurrences: deriveRecurrences(activitySignals),
            memoryHits: deriveMemoryHits(activitySignals, lessons),
          };

          // Cross-team collisions + pre-flight (from the same bounded PR fetches).
          const prInputs = prs.map((p) => ({
            repositoryFullName: p.repositoryFullName,
            number: p.number,
            title: p.title,
            url: p.url ?? "",
            unitId: org.repoToUnitId[p.repositoryFullName] ?? "org",
            touchedPaths: p.touchedPaths,
          }));
          // Rust verdict engine first (napier-core collisions on the
          // Cloudflare wasm worker); the pure TS grouping above stays
          // only as a labelled fallback if the worker is unreachable —
          // never a silent substitution. No Fly anywhere in this path.
          const radar = deriveRadar(prInputs, boundary, org.units);
          let collisions = findCollisions(prInputs, boundary);
          let preflight = buildPreflight(prInputs, boundary, lessons, collisions);
          let verdictEngine: "rust" | "ts-fallback" = "ts-fallback";
          const rustUrl = (process.env["NAPIER_RUST_URL"] ?? "").replace(/\/$/, "");
          // Prefer the service binding: fetching the rust worker's
          // *.workers.dev URL from inside this Worker fails with
          // Cloudflare error 1042, which silently demoted this radar to
          // the TS fallback on every request.
          const binding = rustWorkerBinding(context);
          const verdictEndpoints: Array<{ url: string }> = binding
            ? [{ url: "" }]
            : rustUrl
              ? [{ url: rustUrl }]
              : [];
          for (const endpoint of verdictEndpoints) {
            if (verdictEngine === "rust") break;
            try {
              const init: RequestInit = {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                },
                body: JSON.stringify({
                  prs: prInputs,
                  contracts: boundary,
                  lessons: lessons.slice(0, 500).map((l) => ({
                    repository: l.repository,
                    path: l.path,
                    title: l.title,
                    breakRatePercent: l.breakRatePercent,
                    confidence: l.confidence,
                    breaks: l.breaks,
                    lift: l.lift,
                  })),
                }),
                signal: AbortSignal.timeout(4_000),
              };
              const res = binding
                ? await fetchRustWorker(context, "/collisions", init)
                : await fetch(`${endpoint.url}/collisions`, init);
              if (res.ok) {
                const data = (await res.json().catch(() => null)) as {
                  collisions?: Array<{
                    id: string;
                    kind: string;
                    contracts: Array<{ id: string; name: string; owner: string }>;
                    prs: Array<{
                      repository?: string;
                      repositoryFullName?: string;
                      number: string;
                      title: string;
                      url?: string;
                      unitId: string;
                    }>;
                    affectedUnitIds: string[];
                    verdict: string;
                  }>;
                  preflight?: Array<{
                    pr: {
                      repository?: string;
                      repositoryFullName?: string;
                      number: string;
                      title: string;
                      url?: string;
                      unitId: string;
                    };
                    contracts: Array<{
                      id: string;
                      name: string;
                      ownerUnitId: string;
                      externalUnitIds: string[];
                    }>;
                    activeEdits: Array<{
                      repository?: string;
                      repositoryFullName?: string;
                      number: string;
                      title: string;
                      url?: string;
                      unitId: string;
                    }>;
                    invariants: Array<{
                      title: string;
                      breakRatePercent: number;
                      confidence: number;
                    }>;
                  }>;
                } | null;
                if (data && Array.isArray(data.collisions) && Array.isArray(data.preflight)) {
                  const toPr = (p: {
                    repository?: string;
                    repositoryFullName?: string;
                    number: string;
                    title: string;
                    url?: string;
                    unitId: string;
                  }) => ({
                    repositoryFullName: p.repositoryFullName ?? p.repository ?? "",
                    number: p.number,
                    title: p.title,
                    url: p.url ?? "",
                    unitId: p.unitId,
                    touchedPaths: [] as string[],
                  });
                  collisions = data.collisions.map((g) => ({
                    ...g,
                    kind: g.kind as (typeof collisions)[number]["kind"],
                    prs: g.prs.map(toPr),
                  }));
                  preflight = data.preflight.map((pf) => ({
                    ...pf,
                    pr: toPr(pf.pr),
                    activeEdits: pf.activeEdits.map(toPr),
                  }));
                  verdictEngine = "rust";
                }
              }
            } catch {
              // Try the next Rust endpoint, then the labelled TS fallback.
            }
          }
          const handoffs = deriveHandoffs({
            preflight,
            threads,
            boundary,
            lessons,
            units: org.units,
          });

          if (verdictEngine === "ts-fallback")
            notes.push(
              "Collision verdicts computed by the TypeScript fallback (Rust engine unreachable).",
            );

          return json({
            units: org.units,
            repoToUnitId: org.repoToUnitId,
            memberToUnitId: org.memberToUnitId,
            unassignedRepositories: org.unassignedRepositories,
            boundaryContracts: boundary.map((c) => ({
              id: c.id,
              kind: c.kind,
              name: c.name,
              owner: c.owner,
              ownerUnitId: c.ownerUnitId,
              path: c.path,
              visibility: c.visibility,
              externalConsumers: c.externalConsumers,
            })),
            bundles: bundles.map((b) => ({
              id: b.id,
              contracts: b.contracts.map((c) => ({ id: c.id, name: c.name, owner: c.owner })),
              prs: b.prs.map((p) => ({
                repository: p.repositoryFullName,
                number: p.number,
                title: p.title,
                url: p.url ?? "",
              })),
              externalUnitIds: b.externalUnitIds,
              verdict: b.verdict,
            })),
            threads: threads.map((t) => ({
              id: t.id,
              originRef: t.originRef,
              ownerUnitId: t.ownerUnitId,
              unitIds: t.unitIds,
              state: t.state,
              symptoms: t.symptoms.map((s) => ({
                kind: s.kind,
                repository: s.repositoryFullName,
                unitId: s.unitId,
                title: s.title,
                url: s.url ?? "",
                number: s.number ?? "",
                state: s.state,
              })),
            })),
            deepActivity,
            verdictEngine,
            collisions: collisions.map((c) => ({
              id: c.id,
              kind: c.kind,
              contracts: c.contracts,
              prs: c.prs.map((p) => ({
                repository: p.repositoryFullName,
                number: p.number,
                title: p.title,
                url: p.url ?? "",
                unitId: p.unitId,
              })),
              affectedUnitIds: c.affectedUnitIds,
              verdict: c.verdict,
            })),
            preflight: preflight.map((pf) => ({
              pr: {
                repository: pf.pr.repositoryFullName,
                number: pf.pr.number,
                title: pf.pr.title,
                url: pf.pr.url ?? "",
                unitId: pf.pr.unitId,
              },
              contracts: pf.contracts,
              activeEdits: pf.activeEdits.map((p) => ({
                repository: p.repositoryFullName,
                number: p.number,
                title: p.title,
                url: p.url ?? "",
                unitId: p.unitId,
              })),
              invariants: pf.invariants,
            })),
            radar: {
              presence: radar.presence.map((entry) => ({
                contractId: entry.contractId,
                contractName: entry.contractName,
                ownerUnitId: entry.ownerUnitId,
                ownerLeadLogin: entry.ownerLeadLogin,
                collision: entry.collision,
                edits: entry.edits.map((e) => ({
                  repository: e.pr.repositoryFullName,
                  number: e.pr.number,
                  title: e.pr.title,
                  url: e.pr.url ?? "",
                  authorLogin: e.pr.authorLogin ?? "",
                  updatedAt: e.pr.updatedAt ?? "",
                  unitId: e.unitId,
                })),
              })),
              reviews: radar.reviews.map((r) => ({
                pr: {
                  repository: r.pr.repositoryFullName,
                  number: r.pr.number,
                  title: r.pr.title,
                  url: r.pr.url ?? "",
                  unitId: r.pr.unitId,
                },
                contractId: r.contractId,
                contractName: r.contractName,
                reviewByLeadLogin: r.reviewByLeadLogin,
                ownerUnitId: r.ownerUnitId,
                notifyUnitIds: r.notifyUnitIds,
              })),
            },
            handoffs: {
              lanes: handoffs.lanes.map((lane) => ({
                upstreamUnitId: lane.upstreamUnitId,
                contractId: lane.contractId,
                contractName: lane.contractName,
                pr: lane.pr ?? null,
                downstreamUnitIds: lane.downstreamUnitIds,
                status: lane.status,
                signal: lane.signal,
              })),
              invariants: handoffs.invariants,
            },
            notes,
          });
        } catch (error) {
          if (error instanceof Response) return error;
          return apiError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubFetch, json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { buildOrgUnits, type OrgMemberInput } from "@/lib/org-units";
import { classifyBoundaries, groupMergeBundles, type BundlePrInput } from "@/lib/org-boundary";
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

const MAX_SNAPSHOT_REPOS = 10;
const MAX_PR_REPOS = 6;
const MAX_PR_FILE_FETCHES = 15;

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

async function loadSnapshot(repositoryFullName: string): Promise<RepositorySnapshot | null> {
  const { data } = await supabaseAdmin
    .from("repository_ingestions")
    .select("payload")
    .eq("provider", "github")
    .eq("repository_full_name", repositoryFullName)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const payload = data?.payload as RepositorySnapshot | null;
  if (!payload?.analysis) return null;
  return {
    ...payload,
    repository: { full_name: repositoryFullName, ...(payload.repository ?? {}) },
  };
}

async function openPrsWithFiles(
  token: string,
  repositories: string[],
  notes: string[],
): Promise<BundlePrInput[]> {
  const out: BundlePrInput[] = [];
  let fileFetches = 0;
  for (const repositoryFullName of repositories.slice(0, MAX_PR_REPOS)) {
    const [owner, repo] = repositoryFullName.split("/");
    if (!owner || !repo) continue;
    let pulls: Array<Record<string, unknown>>;
    try {
      const rows = await githubFetch<Array<Record<string, unknown>>>(
        token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&per_page=30`,
      );
      pulls = Array.isArray(rows) ? rows : [];
    } catch {
      notes.push(`Open PRs could not be read for ${repositoryFullName}.`);
      continue;
    }
    for (const pull of pulls) {
      const number = String(pull["number"] ?? "");
      if (!number) continue;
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
      out.push({
        repositoryFullName,
        number,
        title: String(pull["title"] ?? "Untitled pull request").slice(0, 200),
        url: String(pull["html_url"] ?? ""),
        touchedPaths,
      });
    }
  }
  return out;
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/org")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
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

          const notes: string[] = [];
          const snapshots: RepositorySnapshot[] = [];
          for (const repo of repositories.slice(0, MAX_SNAPSHOT_REPOS)) {
            const snapshot = await loadSnapshot(repo.repository_full_name);
            if (snapshot) snapshots.push(snapshot);
            else
              notes.push(
                `No stored analysis for ${repo.repository_full_name} — its contracts are unknown.`,
              );
          }
          if (repositories.length > MAX_SNAPSHOT_REPOS)
            notes.push(
              `Boundary analysis covered the first ${MAX_SNAPSHOT_REPOS} of ${repositories.length} repositories.`,
            );

          const boundary = classifyBoundaries(snapshots, (repo) => org.repoToUnitId[repo] ?? "org");

          const tokenForGithub = github ? token : null;
          const prs = tokenForGithub
            ? await openPrsWithFiles(
                tokenForGithub,
                repositories.map((r) => r.repository_full_name),
                notes,
              )
            : [];
          if (!tokenForGithub && repositories.length)
            notes.push("Connect GitHub to see merge bundles from open pull requests.");

          const bundles = groupMergeBundles(prs, boundary);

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

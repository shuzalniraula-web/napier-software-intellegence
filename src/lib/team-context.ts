import type { RepositorySnapshot } from "@/lib/repository-graph";
import { contractBrief, contractsForSnapshot } from "@/lib/contracts";

/**
 * Team context bridges: a single-repo view can carry the rest of the team's
 * repositories into generation, Co Work and the pre-change safety verdict.
 */
export type TeamRow = {
  repository_full_name: string;
  contributor_github_login?: string | null;
  snapshot_created_at?: string;
  context?: unknown;
};

export type TeamInfo = {
  workspaceId: string;
  name: string;
  role: string;
  teamLead: boolean;
  repositories: TeamRow[];
};

export function toTeamSnapshots(teams: TeamInfo[], exclude: string): RepositorySnapshot[] {
  const seen = new Set<string>();
  const snapshots: RepositorySnapshot[] = [];
  for (const team of teams) {
    for (const row of team.repositories) {
      if (row.repository_full_name === exclude || seen.has(row.repository_full_name)) continue;
      seen.add(row.repository_full_name);
      const context =
        typeof row.context === "object" && row.context !== null
          ? (row.context as Record<string, unknown>)
          : {};
      snapshots.push({
        repository: {
          full_name: row.repository_full_name,
          default_branch:
            typeof context["default_branch"] === "string" ? context["default_branch"] : "main",
          description: null,
          html_url: "",
        },
        files: Array.isArray(context["files"]) ? context["files"] : [],
        commits: Array.isArray(context["commits"]) ? context["commits"] : [],
        branches: [],
        pull_requests: Array.isArray(context["pull_requests"]) ? context["pull_requests"] : [],
        issues: [],
        contributors: [],
        dependency_graph: { generated_at: "", method: "", scanned_files: 0, edges: [] },
        validation_profile: {},
        analysis: (context["analysis"] ?? undefined) as RepositorySnapshot["analysis"],
        history: (context["history"] ?? undefined) as RepositorySnapshot["history"],
      } as unknown as RepositorySnapshot);
    }
  }
  return snapshots;
}

function normalize(value: string) {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function touches(candidate: string, paths: string[]) {
  const value = normalize(candidate);
  return paths.some((path) => {
    const target = normalize(path);
    return value === target || value.endsWith(`/${target}`) || target.endsWith(`/${value}`);
  });
}

/** Cross-repo files that import the paths being changed, plus shared services. */
export function teamImpactForPaths(snapshots: RepositorySnapshot[], paths: string[]) {
  const importers: Array<{ repository: string; path: string }> = [];
  const services = new Set<string>();
  const resources = new Set<string>();
  for (const snapshot of snapshots) {
    for (const file of snapshot.analysis?.files ?? []) {
      if (file.imports.some((entry) => entry.target && touches(entry.target, paths))) {
        importers.push({ repository: snapshot.repository?.full_name ?? "unknown repository", path: file.path });
      }
      for (const service of file.services ?? []) services.add(service);
      for (const resource of file.resources ?? []) resources.add(resource.id);
    }
    for (const service of snapshot.analysis?.services ?? []) services.add(service.name);
    for (const resource of snapshot.analysis?.resources ?? []) resources.add(resource.name);
  }
  return { importers, services: [...services].slice(0, 12), resources: [...resources].slice(0, 12) };
}

/** Compact brief injected into generation prompts alongside the repo's five pillars. */
export function teamContextBrief(teams: TeamInfo[], exclude: string) {
  if (!teams.length) return "";
  const lines: string[] = [];
  for (const team of teams) {
    const others = team.repositories.filter((row) => row.repository_full_name !== exclude);
    lines.push(
      `TEAM CONTEXT · ${team.name} (your role: ${team.role}${team.teamLead ? ", team head" : ""})`,
      `Team repositories: ${others.map((row) => row.repository_full_name).join(", ") || "none yet"}`,
    );
    for (const row of others.slice(0, 8)) {
      const context =
        typeof row.context === "object" && row.context !== null
          ? (row.context as Record<string, unknown>)
          : {};
      const analysis = (context["analysis"] ?? {}) as Record<string, unknown>;
      const stats = (analysis["stats"] ?? {}) as Record<string, unknown>;
      const services = Array.isArray(analysis["services"])
        ? analysis["services"]
            .map((item) => {
              const service = item as Record<string, unknown>;
              return typeof service["name"] === "string" ? service["name"] : "";
            })
            .filter(Boolean)
            .slice(0, 5)
        : [];
      lines.push(
        `- ${row.repository_full_name}: ${stats["sourceFiles"] ?? "?"} source files, ${stats["internalEdges"] ?? "?"} internal edges, services: ${services.join(", ") || "none detected"}`,
      );
      const snapshot = toTeamSnapshots([team], exclude).find(
        (item) => item.repository?.full_name === row.repository_full_name,
      );
      const brief = snapshot
        ? contractBrief(contractsForSnapshot(snapshot).slice(0, 6))
        : "";
      if (brief) lines.push(brief);
    }
  }
  return lines.join("\n");
}

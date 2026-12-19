import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowUpRight,
  Brain,
  Check,
  Code,
  Copy,
  GitBranch,
  History,
  Layers,
  LoaderCircle,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import type { NodeSignal } from "@/components/graph/GraphCanvas";
import type { Phase2Snapshot } from "@/lib/phase2";
import type { ConsequenceLesson } from "@/lib/neural-consequence";
import { explainLesson } from "@/lib/consequence-explain";
import { readJsonSafe } from "@/lib/safe-json";

/**
 * Team Node Inspector — the same 5 pillars as the single-repository
 * dossier (Code Analysis · Architecture · Impact · History · Memory),
 * but every tab answers only the CROSS-REPO question:
 *
 *   1. Code Analysis — contracts that link Repo A to Repo B (exports,
 *      services, data resources, env vars), who consumes them, and where
 *      live collision / contract-risk evidence sits.
 *   2. Architecture — the multi-repo topology: owners/units per repo,
 *      service/resource links between repos, coupling worth watching.
 *   3. Impact — cross-repo blast radius: which other repos, teams and
 *      open PR bundles are affected before anything merges.
 *   4. History — one combined timeline (commits · PRs · signals) across
 *      all connected repos, with same-origin threads and same-day
 *      multi-repo change days highlighted.
 *   5. Memory — shared consequence lessons in plain words, recurrence
 *      hits, and a copyable agent brief so Cursor / Claude Code inherit
 *      the team's cross-repo rules instead of re-learning them.
 *
 * Real data only: workspace context analyses, the /org object (boundary
 * contracts, units, collisions, preflight, threads), the consequence
 * ledger and live signals. Where no evidence exists the tab says so —
 * nothing is invented to fill space.
 */

type TabId = "code" | "architecture" | "impact" | "history" | "memory";

type WorkspaceRepo = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
  added_at: string;
  updated_at: string;
};
type WorkspaceMember = {
  github_user_id: string;
  github_login: string;
  role: string;
  team_name?: string | null;
  technical_lead?: boolean;
  joined_at?: string;
};
type WorkspaceSignalLite = {
  id: string;
  source: string;
  repository_full_name: string | null;
  path: string | null;
  actor: string | null;
  severity: string;
  title: string;
  summary: string;
  occurred_at: string;
};
type ContextRow = {
  repository_full_name: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  context: unknown;
};
type OrgContract = {
  id: string;
  kind: string;
  name: string;
  owner: string;
  ownerUnitId: string;
  path: string;
  visibility: string;
  externalConsumers: Array<{ repository: string; unitId: string; file: string }>;
};
type OrgUnit = { id: string; name: string; leadLogin: string | null };
type OrgResponse = {
  units?: OrgUnit[];
  repoToUnitId?: Record<string, string>;
  boundaryContracts?: OrgContract[];
  bundles?: Array<{
    id: string;
    contracts: Array<{ id: string; name: string; owner: string }>;
    prs: Array<{ repository: string; number: string; title: string; url: string }>;
    externalUnitIds: string[];
    verdict: string;
  }>;
  collisions?: Array<{
    id: string;
    kind: string;
    contracts: Array<{ id: string; name: string; owner: string }>;
    prs: Array<{ repository: string; number: string; title: string; url: string; unitId: string }>;
    affectedUnitIds: string[];
    verdict: string;
  }>;
  preflight?: Array<{
    pr: { repository: string; number: string; title: string; url: string; unitId: string };
    contracts: Array<{ id: string; name: string; ownerUnitId: string; externalUnitIds: string[] }>;
    activeEdits: Array<{ repository: string; number: string; title: string; url: string }>;
    invariants: Array<{ title: string; breakRatePercent: number; confidence: number }>;
  }>;
  threads?: Array<{
    id: string;
    originRef: string;
    state: string;
    symptoms: Array<{
      kind: string;
      repository: string;
      title: string;
      url: string;
      number: string;
      state: string;
    }>;
  }>;
  deepActivity?: {
    contractRisks?: Array<{
      signalTitle: string;
      repository: string;
      path: string;
      at: string;
      contracts: Array<{ id: string; name: string; ownerUnitId: string; externalUnitIds: string[] }>;
    }>;
    recurrences?: Array<{
      repository: string;
      path: string | null;
      count: number;
      firstAt: string;
      lastAt: string;
      titles: string[];
    }>;
    memoryHits?: Array<{
      lessonTitle: string;
      lesson: string;
      kind: string;
      confidence: number;
      breakRatePercent: number;
      repository: string;
      path: string | null;
      matchedSignalTitles: string[];
    }>;
  };
  verdictEngine?: string;
  notes?: string[];
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function normalizePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}
function pathInScope(candidate: string, scope: string[]) {
  const value = normalizePath(candidate);
  return scope.some((p) => {
    const target = normalizePath(p);
    return (
      value === target ||
      value.endsWith(`/${target}`) ||
      target.endsWith(`/${value}`) ||
      value.startsWith(`${target.replace(/\/$/, "")}/`) ||
      target.startsWith(`${value.replace(/\/$/, "")}/`)
    );
  });
}
function shortDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value.slice(0, 10) : value.slice(0, 10);
}
function githubUrl(repository: string, path: string): string {
  return `https://github.com/${repository}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;
}

type TimelineItem = {
  key: string;
  at: string;
  repository: string;
  kind: "commit" | "pull" | "signal";
  title: string;
  actor: string;
  url?: string | undefined;
  severity?: string | undefined;
};

export function TeamNodeInspector({
  node,
  open,
  onClose,
  workspaceId,
  workspaceName,
  repositories,
  members,
  signals,
  contextRows,
  phase2,
  focusedSnapshot,
  nodeSignal,
}: {
  node: GraphNode | null;
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  workspaceName: string;
  repositories: WorkspaceRepo[];
  members: WorkspaceMember[];
  signals: WorkspaceSignalLite[];
  contextRows: ContextRow[];
  phase2?: Phase2Snapshot | null;
  focusedSnapshot?: RepositorySnapshot | null;
  nodeSignal?: NodeSignal | undefined;
}) {
  const [tab, setTab] = useState<TabId>("code");
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [orgLoading, setOrgLoading] = useState(false);
  const [orgError, setOrgError] = useState("");
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);
  const [copied, setCopied] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "fixes" | "reverts">("all");

  useEffect(() => {
    if (open) {
      setTab("code");
      setCopied(false);
      setHistoryFilter("all");
    }
  }, [open, node?.id]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    setOrgLoading(true);
    setOrgError("");
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
    })
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as OrgResponse | null;
        if (!response.ok || !data) throw new Error("Cross-repo org data unavailable.");
        return data;
      })
      .then((data) => active && setOrg(data))
      .catch((cause) => {
        if (active)
          setOrgError(
            cause instanceof Error ? cause.message : "Could not load cross-repo contracts.",
          );
      })
      .finally(() => active && setOrgLoading(false));

    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence?limit=25&offset=0`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { lessons?: ConsequenceLesson[] } | null;
        return Array.isArray(data?.lessons) ? data.lessons : [];
      })
      .then((rows) => active && setLessons(rows))
      .catch(() => active && setLessons([]));

    return () => {
      active = false;
      controller.abort();
    };
  }, [open, workspaceId]);

  /* ---------------- scope: which repos this node touches ---------------- */

  const scope = useMemo(() => {
    const repos = new Set<string>();
    const all = repositories.map((r) => r.repository_full_name);
    if (!node) return { repos: new Set(all), label: "Whole workspace" };

    if (node.repo) repos.add(node.repo);
    for (const dep of [...node.dependencies, ...node.dependents]) {
      if (all.includes(dep)) repos.add(dep);
    }
    for (const child of node.children ?? []) {
      if (child.repo) repos.add(child.repo);
      for (const dep of child.dependencies) if (all.includes(dep)) repos.add(dep);
    }
    // Repo node label is the full name; owner-group label is the owner prefix.
    if (all.includes(node.label)) repos.add(node.label);
    const ownerPrefix = node.label.split("/")[0];
    if (node.kind === "domain" && !node.repo) {
      for (const repo of all) if (repo.startsWith(`${ownerPrefix}/`)) repos.add(repo);
    }
    // Member node: label/owners are @login.
    const login = node.label.replace(/^@/, "");
    const member = members.find((m) => m.github_login === login);
    if (member) {
      for (const repo of repositories) {
        if (repo.contributor_github_user_id === member.github_user_id) repos.add(repo.repository_full_name);
      }
    }
    // Shared-service/resource nodes carry their repos in children ids ("…:repo:owner%2Fname").
    for (const repo of all) {
      const slug = encodeURIComponent(repo.toLowerCase());
      if (node.id.includes(slug) || (node.children ?? []).some((c) => c.id.includes(slug))) {
        repos.add(repo);
      }
    }

    if (!repos.size || node.kind === "org") {
      return { repos: new Set(all), label: "Whole workspace" };
    }
    const label =
      repos.size === 1 ? [...repos][0]! : `${repos.size} repositories`;
    return { repos, label };
  }, [node, repositories, members]);

  const nodePathsList = useMemo(() => {
    if (!node) return [] as string[];
    return [
      ...(node.analysisRef?.paths ?? []),
      ...(node.detail?.path ? [node.detail.path] : []),
    ];
  }, [node]);

  /* ---------------- per-repo analysis facts (from workspace context) ---------------- */

  type RepoFact = {
    fullName: string;
    contributor: string;
    snapshotAt: string;
    fileCount: number;
    internalEdges: number;
    unresolvedImports: number;
    services: Array<{ id: string; name: string; files: string[] }>;
    resources: Array<{ id: string; kind: string; name: string; service: string }>;
    envVars: Array<{ name: string; files: string[] }>;
    hasAnalysis: boolean;
  };

  const repoFacts = useMemo<RepoFact[]>(() => {
    const byRepo = new Map(contextRows.map((row) => [row.repository_full_name, row]));
    return repositories.map((repo) => {
      const row = byRepo.get(repo.repository_full_name);
      const context = record(row?.context);
      const analysis = record(context["analysis"]);
      const files = list(analysis["files"]).map((item) => record(item));
      const stats = record(analysis["stats"]);
      return {
        fullName: repo.repository_full_name,
        contributor: repo.contributor_github_login,
        snapshotAt: row?.snapshot_created_at ?? "",
        fileCount: files.length || num(stats["sourceFiles"]),
        internalEdges: num(stats["internalEdges"]),
        unresolvedImports: num(stats["unresolvedImports"]),
        services: list(analysis["services"]).map((item) => {
          const s = record(item);
          return {
            id: text(s["id"]) || text(s["name"]),
            name: text(s["name"]) || text(s["id"]),
            files: list(s["files"]).map((f) => text(f)).filter(Boolean),
          };
        }).filter((s) => s.id),
        resources: list(analysis["resources"]).map((item) => {
          const r = record(item);
          return {
            id: text(r["id"]),
            kind: text(r["kind"]) || text(r["type"]),
            name: text(r["name"]) || text(r["id"]),
            service: text(r["service"]),
          };
        }).filter((r) => r.name),
        envVars: list(analysis["envVars"]).map((item) => {
          const e = record(item);
          return {
            name: text(e["name"]),
            files: list(e["files"]).map((f) => text(f)).filter(Boolean),
          };
        }).filter((e) => e.name),
        hasAnalysis: files.length > 0,
      };
    });
  }, [contextRows, repositories]);

  const unitName = useMemo(() => {
    const map = new Map<string, string>((org?.units ?? []).map((u) => [u.id, u.name]));
    return (repo: string) => {
      const unitId = org?.repoToUnitId?.[repo];
      if (unitId && map.has(unitId)) return map.get(unitId)!;
      const member = members.find(
        (m) => m.github_login === repositories.find((r) => r.repository_full_name === repo)?.contributor_github_login,
      );
      return member?.team_name ?? null;
    };
  }, [org, members, repositories]);

  /* Shared surfaces: same service / resource / env var in >1 repo. */
  const sharedSurfaces = useMemo(() => {
    const services = new Map<string, { name: string; repos: string[] }>();
    const resources = new Map<string, { name: string; kind: string; repos: string[] }>();
    const envs = new Map<string, { name: string; repos: string[] }>();
    for (const fact of repoFacts) {
      for (const s of fact.services) {
        const entry = services.get(s.id) ?? { name: s.name, repos: [] };
        if (!entry.repos.includes(fact.fullName)) entry.repos.push(fact.fullName);
        services.set(s.id, entry);
      }
      for (const r of fact.resources) {
        const entry = resources.get(r.id) ?? { name: r.name, kind: r.kind, repos: [] };
        if (!entry.repos.includes(fact.fullName)) entry.repos.push(fact.fullName);
        resources.set(r.id, entry);
      }
      for (const e of fact.envVars) {
        const entry = envs.get(e.name) ?? { name: e.name, repos: [] };
        if (!entry.repos.includes(fact.fullName)) entry.repos.push(fact.fullName);
        envs.set(e.name, entry);
      }
    }
    return {
      services: [...services.values()].filter((v) => v.repos.length > 1),
      resources: [...resources.values()].filter((v) => v.repos.length > 1),
      envs: [...envs.values()].filter((v) => v.repos.length > 1),
    };
  }, [repoFacts]);

  const contracts = useMemo(() => org?.boundaryContracts ?? [], [org]);

  const relevantContracts = useMemo(() => {
    if (!node) return contracts;
    return contracts.filter(
      (c) =>
        scope.repos.has(c.owner) ||
        c.externalConsumers.some((consumer) => scope.repos.has(consumer.repository)) ||
        (c.path && nodePathsList.length > 0 && pathInScope(c.path, nodePathsList)),
    );
  }, [contracts, node, scope.repos, nodePathsList]);

  const publicContracts = useMemo(
    () => relevantContracts.filter((c) => c.visibility === "public"),
    [relevantContracts],
  );

  const collisions = useMemo(() => {
    const relevantIds = new Set(relevantContracts.map((c) => c.id));
    return (org?.collisions ?? []).filter(
      (collision) =>
        collision.contracts.some((c) => relevantIds.has(c.id)) ||
        collision.prs.some((p) => scope.repos.has(p.repository)),
    );
  }, [org, relevantContracts, scope.repos]);

  const contractRisks = useMemo(() => {
    const relevantIds = new Set(relevantContracts.map((c) => c.id));
    return (org?.deepActivity?.contractRisks ?? []).filter(
      (risk) =>
        scope.repos.has(risk.repository) ||
        risk.contracts.some((c) => relevantIds.has(c.id)),
    );
  }, [org, relevantContracts, scope.repos]);

  /* Affected repos for Impact: consumers of relevant contracts + repos
     sharing a service/resource/env with a scoped repo + collision units. */
  const affectedRepos = useMemo(() => {
    const affected = new Map<
      string,
      { repository: string; reasons: string[]; verdict?: string }
    >();
    const add = (repository: string, reason: string, verdict?: string) => {
      if (scope.repos.has(repository) && !verdict) return;
      const entry = affected.get(repository) ?? { repository, reasons: [] };
      if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
      if (verdict) entry.verdict = verdict;
      affected.set(repository, entry);
    };
    for (const contract of publicContracts) {
      for (const consumer of contract.externalConsumers) {
        if (consumer.repository === contract.owner) continue;
        add(
          consumer.repository,
          `Uses ${contract.kind} “${contract.name}” from ${contract.owner}${consumer.file ? ` (${consumer.file})` : ""}`,
        );
      }
    }
    const scopedServices = new Set(
      repoFacts.filter((f) => scope.repos.has(f.fullName)).flatMap((f) => f.services.map((s) => s.id)),
    );
    const scopedResources = new Set(
      repoFacts.filter((f) => scope.repos.has(f.fullName)).flatMap((f) => f.resources.map((r) => r.id)),
    );
    const scopedEnvs = new Set(
      repoFacts.filter((f) => scope.repos.has(f.fullName)).flatMap((f) => f.envVars.map((e) => e.name)),
    );
    for (const fact of repoFacts) {
      if (scope.repos.has(fact.fullName)) continue;
      const sharedService = fact.services.find((s) => scopedServices.has(s.id));
      if (sharedService) add(fact.fullName, `Shares service “${sharedService.name}”`);
      const sharedResource = fact.resources.find((r) => scopedResources.has(r.id));
      if (sharedResource) add(fact.fullName, `Shares ${sharedResource.kind} “${sharedResource.name}”`);
      const sharedEnv = fact.envVars.find((e) => scopedEnvs.has(e.name));
      if (sharedEnv) add(fact.fullName, `Shares env var ${sharedEnv.name}`);
    }
    for (const collision of collisions) {
      for (const pr of collision.prs) {
        if (!scope.repos.has(pr.repository)) {
          add(pr.repository, `Open PR #${pr.number} in a colliding bundle`, collision.verdict);
        }
      }
      for (const unitId of collision.affectedUnitIds) {
        for (const repo of repositories) {
          if (org?.repoToUnitId?.[repo.repository_full_name] === unitId && !scope.repos.has(repo.repository_full_name)) {
            add(repo.repository_full_name, `Team in affected unit ${unitId}`, collision.verdict);
          }
        }
      }
    }
    return [...affected.values()].sort((a, b) => a.repository.localeCompare(b.repository));
  }, [publicContracts, repoFacts, scope.repos, collisions, repositories, org]);

  /* Coupling flags — computed facts, labelled as derived. */
  const couplingFlags = useMemo(() => {
    const flags: Array<{ title: string; detail: string }> = [];
    for (const contract of publicContracts) {
      const consumers = [...new Set(contract.externalConsumers.map((c) => c.repository))].filter(
        (r) => r !== contract.owner,
      );
      if (consumers.length >= 2) {
        flags.push({
          title: `“${contract.name}” is consumed by ${consumers.length} other repos`,
          detail: `${contract.owner} · ${contract.kind} · consumers: ${consumers.join(", ")}`,
        });
      }
    }
    const pairSurfaces = new Map<string, Set<string>>();
    for (const contract of contracts.filter((c) => c.visibility === "public")) {
      for (const consumer of contract.externalConsumers) {
        if (consumer.repository === contract.owner) continue;
        const key = [contract.owner, consumer.repository].sort().join(" ↔ ");
        const kinds = pairSurfaces.get(key) ?? new Set<string>();
        kinds.add(contract.kind);
        pairSurfaces.set(key, kinds);
      }
    }
    for (const [pair, kinds] of pairSurfaces) {
      if (kinds.size >= 2) {
        flags.push({
          title: `${pair} share ${kinds.size} contract surfaces`,
          detail: `Kinds: ${[...kinds].join(", ")} — a change on one side has more than one way to break the other.`,
        });
      }
    }
    return flags.slice(0, 8);
  }, [publicContracts, contracts]);

  /* Combined history timeline across all scoped repos. */
  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    const seen = new Set<string>();
    const push = (item: TimelineItem) => {
      if (seen.has(item.key) || !item.at) return;
      seen.add(item.key);
      items.push(item);
    };
    for (const row of contextRows) {
      if (!scope.repos.has(row.repository_full_name)) continue;
      const context = record(row.context);
      const history = record(context["history"]);
      for (const raw of list(history["commits"])) {
        const c = record(raw);
        const sha = text(c["sha"]);
        push({
          key: `${row.repository_full_name}:commit:${sha}`,
          at: text(c["date"]),
          repository: row.repository_full_name,
          kind: "commit",
          title: text(c["message"]) || sha,
          actor: text(c["author"]),
          url: text(c["url"]) || (sha ? `https://github.com/${row.repository_full_name}/commit/${sha}` : undefined),
        });
      }
      for (const raw of list(history["pullRequests"])) {
        const p = record(raw);
        push({
          key: `${row.repository_full_name}:pr:${text(p["number"])}`,
          at: text(p["mergedAt"]) || text(p["updatedAt"]) || text(p["createdAt"]),
          repository: row.repository_full_name,
          kind: "pull",
          title: `#${text(p["number"])} ${text(p["title"])}`,
          actor: text(p["author"]),
          url: text(p["url"]),
        });
      }
      // Fallback shapes stored at context top level (older snapshots).
      for (const raw of list(context["commits"])) {
        const c = record(raw);
        const sha = text(c["sha"]) || text(c["id"]);
        push({
          key: `${row.repository_full_name}:commit:${sha}`,
          at: text(c["date"]) || text(c["created_at"]),
          repository: row.repository_full_name,
          kind: "commit",
          title: text(c["message"]) || text(c["title"]) || sha,
          actor: text(c["author"]) || text(c["login"]),
          url: text(c["url"]) || text(c["html_url"]),
        });
      }
      for (const raw of list(context["pull_requests"])) {
        const p = record(raw);
        push({
          key: `${row.repository_full_name}:pr:${text(p["number"])}`,
          at: text(p["merged_at"]) || text(p["updated_at"]) || text(p["created_at"]),
          repository: row.repository_full_name,
          kind: "pull",
          title: `#${text(p["number"])} ${text(p["title"])}`,
          actor: text(p["author"]) || text((record(p["user"]))["login"]),
          url: text(p["url"]) || text(p["html_url"]),
        });
      }
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) {
        for (const c of focusedSnapshot.history.commits ?? []) {
          push({
            key: `${repoName}:commit:${c.sha}`,
            at: c.date,
            repository: repoName,
            kind: "commit",
            title: c.message,
            actor: c.author,
            url: c.url,
          });
        }
        for (const p of focusedSnapshot.history.pullRequests ?? []) {
          push({
            key: `${repoName}:pr:${p.number}`,
            at: p.mergedAt ?? "",
            repository: repoName,
            kind: "pull",
            title: `#${p.number} ${p.title}`,
            actor: "",
            url: p.url,
          });
        }
      }
    }
    for (const signal of signals) {
      if (signal.repository_full_name && !scope.repos.has(signal.repository_full_name)) continue;
      push({
        key: `signal:${signal.id}`,
        at: signal.occurred_at,
        repository: signal.repository_full_name ?? "workspace",
        kind: "signal",
        title: signal.title,
        actor: signal.actor ?? signal.source,
        severity: signal.severity,
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at));
  }, [contextRows, signals, scope.repos, focusedSnapshot]);

  const sameDayChanges = useMemo(() => {
    const byDay = new Map<string, Set<string>>();
    for (const item of timeline) {
      if (item.kind === "signal") continue;
      const day = item.at.slice(0, 10);
      if (!day) continue;
      const repos = byDay.get(day) ?? new Set<string>();
      repos.add(item.repository);
      byDay.set(day, repos);
    }
    return [...byDay.entries()]
      .filter(([, repos]) => repos.size >= 2)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 5)
      .map(([day, repos]) => ({ day, repos: [...repos].sort() }));
  }, [timeline]);

  /* Memory: fetched lessons + phase2 lessons, deduped. */
  const allLessons = useMemo(() => {
    const map = new Map<string, ConsequenceLesson>();
    for (const lesson of [...lessons, ...(phase2?.consequence?.lessons ?? [])]) {
      map.set(lesson.id, lesson);
    }
    return [...map.values()];
  }, [lessons, phase2]);

  const relevantLessons = useMemo(() => {
    if (!node) return allLessons;
    const isRelevant = (lesson: ConsequenceLesson) =>
      scope.repos.has(lesson.repository) &&
      (!lesson.path || nodePathsList.length === 0 || pathInScope(lesson.path, nodePathsList) || pathInScope(node.label, [lesson.path]));
    const direct = allLessons.filter(isRelevant);
    return direct.length ? direct : allLessons.filter((l) => scope.repos.has(l.repository));
  }, [allLessons, node, scope.repos, nodePathsList]);

  const agentBrief = useMemo(() => {
    if (!node) return "";
    const lines = [
      `NAPier cross-repo brief — ${workspaceName}`,
      `Scope: ${scope.label} (${[...scope.repos].join(", ")})`,
      `Node: ${node.label} (${node.kind})`,
      "",
      "Shared contracts (change these carefully — other repos consume them):",
      ...(publicContracts.length
        ? publicContracts.slice(0, 10).map(
            (c) =>
              `- ${c.kind} “${c.name}” owner ${c.owner} (${c.path}) · consumed by ${[...new Set(c.externalConsumers.map((x) => `${x.repository}:${x.file}`))].join("; ") || "none recorded"}`,
          )
        : ["- No public cross-repo contracts recorded in current analyses."]),
      "",
      "Cross-repo impact (affected before merge):",
      ...(affectedRepos.length
        ? affectedRepos.slice(0, 10).map((a) => `- ${a.repository} — ${a.reasons.join("; ")}`)
        : ["- No cross-repo consumers recorded in current analyses."]),
      "",
      "Shared team memory (do not repeat these breaks):",
      ...(relevantLessons.length
        ? relevantLessons.slice(0, 8).map((l) => `- [${l.kind}] ${explainLesson(l).what} ${explainLesson(l).handled}`)
        : ["- No consequence lessons recorded yet for this scope."]),
      "",
      "Rules for agents editing this area (derived only from the evidence above):",
      "- Verify every public contract's consumers in other repos before changing its shape.",
      "- If a lesson says this path broke before, reproduce that failure mode in a test first.",
      "- Keep changes to shared services/resources/env vars in the same PR bundle as their consumers.",
    ];
    return lines.join("\n");
  }, [node, workspaceName, scope, publicContracts, affectedRepos, relevantLessons]);

  if (!node) return null;

  const tabs: Array<{ id: TabId; label: string; icon: typeof Code }> = [
    { id: "code", label: "1. Code Analysis", icon: Code },
    { id: "architecture", label: "2. Architecture", icon: Layers },
    { id: "impact", label: "3. Impact", icon: GitBranch },
    { id: "history", label: "4. History", icon: History },
    { id: "memory", label: "5. Memory", icon: Brain },
  ];

  const filteredTimeline = timeline.filter((item) => {
    if (historyFilter === "fixes") return /fix|bug|patch/i.test(item.title);
    if (historyFilter === "reverts") return /revert/i.test(item.title);
    return true;
  });

  const renderCode = () => (
    <div className="space-y-6">
      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">PUBLIC CONTRACTS LINKING REPOSITORIES</p>
        {orgLoading && !org ? (
          <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" /> Loading cross-repo contracts…
          </p>
        ) : publicContracts.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {publicContracts.slice(0, 30).map((contract) => {
              const consumers = [...new Set(contract.externalConsumers.map((c) => c.repository))].filter(
                (r) => r !== contract.owner,
              );
              return (
                <div key={contract.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-primary">
                      {contract.kind}
                    </span>
                    <span className="text-sm font-medium">{contract.name}</span>
                    <span className="text-[11px] text-muted-foreground">
                      owner {contract.owner} · {unitName(contract.owner) ?? "unassigned unit"}
                    </span>
                  </div>
                  {contract.path && (
                    <a
                      href={githubUrl(contract.owner, contract.path)}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 block truncate font-mono text-[11px] text-muted-foreground hover:text-primary"
                    >
                      {contract.path}
                      <ArrowUpRight className="ml-1 inline size-3" />
                    </a>
                  )}
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {consumers.length
                      ? `Consumed from ${consumers.join(", ")} — a shape change here breaks those repos first.`
                      : "No consumer in another repository recorded in the current analyses."}
                  </p>
                  {contract.externalConsumers.slice(0, 4).map((consumer, i) => (
                    <p key={`${consumer.repository}-${consumer.file}-${i}`} className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                      → {consumer.repository} · {consumer.file}
                    </p>
                  ))}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No public cross-repo contracts recorded for this scope yet. Contracts appear when a
            repository’s analysis proves another repo imports its exports, services, resources or
            env vars — run analysis on the connected repos to populate this.
          </p>
        )}
      </section>

      {(sharedSurfaces.services.length > 0 ||
        sharedSurfaces.resources.length > 0 ||
        sharedSurfaces.envs.length > 0) && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">SHARED SURFACES ACROSS REPOSITORIES</p>
          <div className="mt-3 divide-y divide-border/60">
            {sharedSurfaces.services.slice(0, 10).map((s) => (
              <p key={`svc:${s.name}`} className="py-2 text-xs leading-relaxed">
                <span className="font-medium">Service “{s.name}”</span>{" "}
                <span className="text-muted-foreground">in {s.repos.join(", ")}</span>
              </p>
            ))}
            {sharedSurfaces.resources.slice(0, 10).map((r) => (
              <p key={`res:${r.name}`} className="py-2 text-xs leading-relaxed">
                <span className="font-medium">
                  {r.kind} “{r.name}”
                </span>{" "}
                <span className="text-muted-foreground">in {r.repos.join(", ")}</span>
              </p>
            ))}
            {sharedSurfaces.envs.slice(0, 10).map((e) => (
              <p key={`env:${e.name}`} className="py-2 text-xs leading-relaxed">
                <span className="font-medium">Env var {e.name}</span>{" "}
                <span className="text-muted-foreground">read by {e.repos.join(", ")}</span>
              </p>
            ))}
          </div>
        </section>
      )}

      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">MISMATCH / COLLISION EVIDENCE</p>
        {contractRisks.length || collisions.length ? (
          <div className="mt-3 space-y-2">
            {contractRisks.slice(0, 6).map((risk, i) => (
              <p key={i} className="text-xs leading-relaxed">
                <span className="font-medium text-rose-400">Contract risk</span>{" "}
                <span className="text-muted-foreground">
                  {shortDate(risk.at)} · {risk.signalTitle} touched{" "}
                  {risk.contracts.map((c) => c.name).join(", ")} in {risk.repository}
                </span>
              </p>
            ))}
            {collisions.slice(0, 6).map((collision) => (
              <p key={collision.id} className="text-xs leading-relaxed">
                <span className="font-medium text-amber-400">Collision · {collision.verdict}</span>{" "}
                <span className="text-muted-foreground">
                  {collision.contracts.map((c) => c.name).join(", ")} —{" "}
                  {collision.prs.map((p) => `${p.repository}#${p.number}`).join(", ")}
                </span>
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No live collision or contract-risk evidence between these repositories in the current
            analysis. That means no open PRs are fighting over the same contract right now — not a
            guarantee about future changes.
          </p>
        )}
        {orgError && <p className="mt-2 text-xs text-rose-400">Org data: {orgError}</p>}
        {(org?.notes ?? []).slice(0, 3).map((note) => (
          <p key={note} className="mt-1 text-[11px] text-muted-foreground">
            {note}
          </p>
        ))}
      </section>
    </div>
  );

  const renderArchitecture = () => (
    <div className="space-y-6">
      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">MULTI-REPO TOPOLOGY</p>
        <div className="mt-3 divide-y divide-border/60">
          {repoFacts.map((fact) => {
            const inbound = publicContracts.filter((c) => c.owner === fact.fullName);
            const outbound = publicContracts.filter((c) =>
              c.externalConsumers.some((consumer) => consumer.repository === fact.fullName),
            );
            const sharedSvc = fact.services.filter((s) =>
              sharedSurfaces.services.some((shared) => shared.name === s.name),
            );
            return (
              <div key={fact.fullName} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium">{fact.fullName}</span>
                  <span className="text-[11px] text-muted-foreground">
                    @{fact.contributor}
                    {unitName(fact.fullName) ? ` · ${unitName(fact.fullName)}` : ""}
                  </span>
                  {!fact.hasAnalysis && (
                    <span className="text-[11px] text-amber-400">no analysis snapshot</span>
                  )}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {fact.fileCount} analyzed files · {fact.internalEdges} internal import edges
                  {fact.snapshotAt ? ` · snapshot ${shortDate(fact.snapshotAt)}` : ""}
                </p>
                {inbound.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Provides {inbound.length} public contract{inbound.length === 1 ? "" : "s"} to other repos.
                  </p>
                )}
                {outbound.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Consumes contracts from{" "}
                    {[...new Set(outbound.map((c) => c.owner))].join(", ")}.
                  </p>
                )}
                {sharedSvc.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Shared services: {sharedSvc.map((s) => s.name).join(", ")}.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <p className="text-[11px] font-mono font-semibold text-primary">COUPLING TO WATCH (DERIVED)</p>
        {couplingFlags.length ? (
          <div className="mt-3 space-y-2.5">
            {couplingFlags.map((flag, i) => (
              <div key={i}>
                <p className="text-sm">{flag.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{flag.detail}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No multi-repo coupling pattern (widely consumed contracts or multi-surface repo pairs)
            found in the current analyses for this scope.
          </p>
        )}
      </section>

      {(org?.units?.length ?? 0) > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">TEAMS / UNITS</p>
          <div className="mt-3 divide-y divide-border/60">
            {(org?.units ?? []).map((unit) => {
              const repos = repositories.filter(
                (r) => org?.repoToUnitId?.[r.repository_full_name] === unit.id,
              );
              return (
                <p key={unit.id} className="py-2 text-xs leading-relaxed">
                  <span className="font-medium">{unit.name}</span>
                  {unit.leadLogin ? <span className="text-muted-foreground"> · lead @{unit.leadLogin}</span> : null}
                  <span className="text-muted-foreground">
                    {" "}
                    · {repos.map((r) => r.repository_full_name).join(", ") || "no repo attached yet"}
                  </span>
                </p>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );

  const renderImpact = () => {
    const bundles = (org?.bundles ?? []).filter(
      (bundle) =>
        bundle.prs.some((p) => scope.repos.has(p.repository)) ||
        bundle.contracts.some((c) => relevantContracts.some((rc) => rc.id === c.id)),
    );
    return (
      <div className="space-y-6">
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">
            CROSS-REPO BLAST RADIUS — BEFORE MERGE
          </p>
          {nodeSignal?.score !== undefined && (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Live health for this node: <strong className="text-foreground">{nodeSignal.score}/100</strong>
              {nodeSignal.label ? ` · ${nodeSignal.label}` : ""}
              {nodeSignal.accuracy !== undefined && nodeSignal.accuracy !== null
                ? ` · risk accuracy ${nodeSignal.accuracy}%`
                : ""}
            </p>
          )}
          {phase2?.learning && (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Workspace learning: {phase2.learning.predictions} predictions · {phase2.learning.resolved}{" "}
              resolved outcomes · {phase2.learning.caught} risks caught.
            </p>
          )}
          {affectedRepos.length ? (
            <div className="mt-3 divide-y divide-border/60">
              {affectedRepos.slice(0, 30).map((entry) => (
                <div key={entry.repository} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm font-medium">{entry.repository}</span>
                    <span className="text-[11px] text-muted-foreground">
                      @{repoFacts.find((f) => f.fullName === entry.repository)?.contributor}
                      {unitName(entry.repository) ? ` · ${unitName(entry.repository)}` : ""}
                    </span>
                    {entry.verdict && (
                      <span className="rounded border border-amber-400/40 px-1.5 py-0.5 text-[10px] text-amber-300">
                        {entry.verdict}
                      </span>
                    )}
                  </div>
                  {entry.reasons.map((reason) => (
                    <p key={reason} className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {reason}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              No other repository is recorded as consuming this scope’s contracts, and no shared
              service/resource/env link was found in the current analyses. Impact stays inside
              {scope.repos.size === 1 ? ` ${[...scope.repos][0]}` : " this workspace scope"} for now.
            </p>
          )}
        </section>

        {bundles.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">MERGE BUNDLES (LAND TOGETHER)</p>
            <div className="mt-3 space-y-2.5">
              {bundles.slice(0, 6).map((bundle) => (
                <div key={bundle.id}>
                  <p className="text-sm">
                    {bundle.contracts.map((c) => c.name).join(", ")}{" "}
                    <span className="text-muted-foreground">· {bundle.verdict}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {bundle.prs.map((p) => `${p.repository}#${p.number} ${p.title}`).join(" · ")}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {collisions.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary">ACTIVE COLLISIONS</p>
            <div className="mt-3 space-y-2.5">
              {collisions.slice(0, 6).map((collision) => (
                <div key={collision.id}>
                  <p className="text-sm">
                    {collision.contracts.map((c) => c.name).join(", ")}{" "}
                    <span className="text-amber-400">· {collision.verdict}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Affected teams: {collision.affectedUnitIds.join(", ") || "—"} · PRs:{" "}
                    {collision.prs.map((p) => `${p.repository}#${p.number}`).join(", ")}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  };

  const renderHistory = () => (
    <div className="space-y-6">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] font-mono font-semibold text-primary">COMBINED TIMELINE — ALL REPOS</p>
          <div className="flex gap-1">
            {(
              [
                ["all", "All"],
                ["fixes", "Fixes"],
                ["reverts", "Reverts"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setHistoryFilter(value)}
                aria-pressed={historyFilter === value}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                  historyFilter === value
                    ? "border-foreground bg-foreground text-background font-medium"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <p className="mt-2 text-xs text-muted-foreground">
          {timeline.length} recorded events across {scope.repos.size} repositor
          {scope.repos.size === 1 ? "y" : "ies"} (commits · PRs · live signals).
        </p>

        {filteredTimeline.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {filteredTimeline.slice(0, 60).map((item) => {
              const body = (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-[10px] text-primary uppercase">{item.kind}</span>
                    <span className="text-[11px] text-muted-foreground">{item.repository}</span>
                    {item.severity && (
                      <span className="text-[11px] text-rose-400">{item.severity}</span>
                    )}
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {shortDate(item.at)}
                      {item.actor ? ` · ${item.actor.startsWith("@") ? item.actor : `@${item.actor.replace(/^@/, "")}`}` : ""}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm leading-snug">{item.title}</p>
                </>
              );
              return (
                <div key={item.key} className="py-2.5 first:pt-0 last:pb-0">
                  {item.url ? (
                    <a href={item.url} target="_blank" rel="noreferrer" className="block hover:text-primary">
                      {body}
                    </a>
                  ) : (
                    body
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No commits, PRs or signals recorded for this scope in the current snapshots. History
            appears here after repositories are analyzed and the live feed streams events.
          </p>
        )}
      </section>

      {(org?.threads?.length ?? 0) > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">REPOS BREAKING TOGETHER (SHARED ORIGIN)</p>
          <div className="mt-3 space-y-2.5">
            {(org?.threads ?? []).slice(0, 5).map((thread) => (
              <div key={thread.id}>
                <p className="text-sm">
                  Origin <span className="font-mono text-[11px] text-primary">{thread.originRef}</span>{" "}
                  <span className="text-muted-foreground">· {thread.state}</span>
                </p>
                {thread.symptoms.slice(0, 4).map((symptom, i) => (
                  <p key={i} className="mt-0.5 text-xs text-muted-foreground">
                    {symptom.repository} · {symptom.title}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {sameDayChanges.length > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">SAME-DAY MULTI-REPO CHANGES</p>
          <div className="mt-3 space-y-1.5">
            {sameDayChanges.map((entry) => (
              <p key={entry.day} className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-mono text-foreground">{entry.day}</span> — {entry.repos.join(", ")} changed on the same day.
              </p>
            ))}
          </div>
        </section>
      )}

      {(org?.deepActivity?.recurrences?.length ?? 0) > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">RECURRING BREAK SIGNALS</p>
          <div className="mt-3 space-y-2">
            {(org?.deepActivity?.recurrences ?? []).slice(0, 5).map((recurrence, i) => (
              <p key={i} className="text-xs leading-relaxed text-muted-foreground">
                <span className="text-foreground font-medium">{recurrence.count}×</span>{" "}
                {recurrence.repository}
                {recurrence.path ? ` · ${recurrence.path}` : ` · ${recurrence.titles[0] ?? ""}`} · last{" "}
                {shortDate(recurrence.lastAt)}
              </p>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  const renderMemory = () => (
    <div className="space-y-6">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] font-mono font-semibold text-primary">SHARED TEAM MEMORY (PLAIN WORDS)</p>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(agentBrief);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                setCopied(false);
              }
            }}
            className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy for Cursor / Claude Code"}
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Paste this brief into your coding agent. It carries the cross-repo contracts, impact and
          lessons above — so agents stop repeating mistakes the team already paid for.
        </p>

        {relevantLessons.length ? (
          <div className="mt-3 divide-y divide-border/60">
            {relevantLessons.slice(0, 12).map((lesson) => {
              const explain = explainLesson(lesson);
              const solved = lesson.caught > 0 || lesson.breaks === 0;
              return (
                <div key={lesson.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[11px] font-medium text-primary">{lesson.kind}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {lesson.repository}
                      {lesson.path ? ` · ${lesson.path}` : " · whole repo"}
                    </span>
                    <span className={cn("ml-auto text-[11px] font-medium", solved ? "text-emerald-500" : "text-rose-400")}>
                      {solved ? "Resolved" : "Open"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed">{explain.what}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{explain.handled}</p>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Affected: {lesson.resolved} checked · broke {lesson.breaks} · confidence{" "}
                    {Math.round(lesson.confidence * 100)}% · last {shortDate(lesson.lastAt)}
                  </p>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No consequence lessons recorded for this scope yet. Lessons are learned from reviewed
            changes and their real CI/deploy outcomes — connect the live feed (GitHub App or
            reconnect a repo) and Napier starts recording rules here.
          </p>
        )}
      </section>

      {(org?.deepActivity?.memoryHits?.length ?? 0) > 0 && (
        <section>
          <p className="text-[11px] font-mono font-semibold text-primary">LESSONS MATCHING RECENT ACTIVITY</p>
          <div className="mt-3 space-y-2.5">
            {(org?.deepActivity?.memoryHits ?? []).slice(0, 5).map((hit, i) => (
              <div key={i}>
                <p className="text-sm">{hit.lessonTitle}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {hit.repository} · {hit.path ?? ""} · matched: {hit.matchedSignalTitles.join(", ") || "recent signals"} ·
                  breaks {hit.breakRatePercent}% of the time · confidence {Math.round(hit.confidence * 100)}%
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  const content =
    tab === "code"
      ? renderCode()
      : tab === "architecture"
        ? renderArchitecture()
        : tab === "impact"
          ? renderImpact()
          : tab === "history"
            ? renderHistory()
            : renderMemory();

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="border-border bg-card h-[92vh] w-[min(1480px,calc(100vw-1rem))] max-w-[min(1480px,calc(100vw-1rem))] gap-0 overflow-hidden p-0 [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">
          {node.label} · {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")} (cross-repo)
        </DialogTitle>
        <DialogDescription className="sr-only">
          Cross-repository code analysis, architecture, impact, combined history and shared team
          memory for {node.label} in {workspaceName}.
        </DialogDescription>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <aside className="w-full shrink-0 border-b border-border bg-surface p-3 sm:w-64 sm:border-b-0 sm:border-r sm:p-4">
            <div className="border-b border-border pb-4">
              <span className="text-[10px] font-mono tracking-normal text-primary">Team dossier · cross-repo</span>
              <h3 className="mt-1 truncate text-sm font-semibold">{node.label}</h3>
              <p className="mt-1 text-[10px] text-muted-foreground">{node.summary}</p>
              <p className="mt-2 text-[10px] text-muted-foreground">
                Scope: <span className="text-foreground">{scope.label}</span>
                {scope.repos.size > 1 ? ` (${scope.repos.size} repos)` : ""}
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {orgLoading && !org ? "Loading contracts…" : orgError ? orgError : "Cross-repo evidence loaded"}
                {org?.verdictEngine ? ` · verdicts: ${org.verdictEngine === "rust" ? "Rust engine" : "TS fallback"}` : ""}
                {nodeSignal?.score !== undefined && (
                  <span className="block">Live health {nodeSignal.score}/100{nodeSignal.label ? ` · ${nodeSignal.label}` : ""}</span>
                )}
              </p>
            </div>
            <nav className="flex gap-1 overflow-x-auto pt-3 sm:block sm:space-y-1">
              {tabs.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-medium sm:w-full",
                    tab === id
                      ? "border border-primary/30 bg-primary/20 text-primary"
                      : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </nav>
            <p className="mt-3 hidden text-[10px] leading-relaxed text-muted-foreground sm:block">
              Single-repo detail lives in that repo’s own map. This panel only connects repos to
              each other.
            </p>
          </aside>

          <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto bg-background/50 p-4 sm:p-6 lg:p-8">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">
                  {tabs.find((item) => item.id === tab)?.label.replace(/^\d\. /, "")}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {workspaceName} · scope {scope.label} · cross-repo evidence only
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dossier"
                className="text-muted-foreground hover:text-foreground hover:bg-surface-2 rounded-lg p-2 transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>
            {content}
          </main>
        </div>
      </DialogContent>
    </Dialog>
  );
}

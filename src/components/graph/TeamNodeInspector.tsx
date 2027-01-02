import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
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
import { classifyBoundaries, type BoundaryContract } from "@/lib/org-boundary";
import { impactPathsWithRust } from "@/lib/rust-engine";
import { explainLesson } from "@/lib/consequence-explain";
import { ArchitectureGraph } from "@/components/graph/ArchitectureGraph";
import { PreWritePanel } from "@/components/graph/PreWritePanel";
import { SymbolDetail, type SymbolDetailTarget, type SymbolFileInfo } from "@/components/graph/SymbolDetail";
import { SafeBoundary } from "@/components/SafeBoundary";
import {
  chainFor,
  impactOf,
  indexAnalysis,
  levelFor,
  type ImpactReport,
} from "@/lib/analysis/impact";
import type { CoreAiFileEvidence } from "@/lib/core-ai";
import { readJsonSafe } from "@/lib/safe-json";

/**
 * Team Node Inspector — the 5 pillars, cross-repo only, and deliberately
 * different data from the Issues tab (per-issue depth) and the
 * Consequence Memory tab (per-path lesson list):
 *
 *   1. Code Analysis — which contracts link Repo A to Repo B, grouped by
 *      repo pair, from the GitHub analyses already loaded. No server
 *      round-trip: contracts are classified locally from real exports /
 *      services / resources / env vars and proven external consumers.
 *   2. Architecture — the live multi-repo topology between analyzed
 *      repos (provides/consumes), plus derived coupling. Unanalyzed
 *      repos are one quiet line, not eight empty rows.
 *   3. Impact — cross-repo blast radius computed by the Rust/WASM
 *      engine over the merged multi-repo import graph (internal imports
 *      + proven cross-repo contract edges), grouped by affected repo.
 *      The engine verdict is labelled honestly (Rust authoritative vs
 *      TypeScript fallback) — never silently substituted.
 *   4. History — one combined timeline of commits · PRs · telemetry
 *      signals across repos. Identical telemetry repeated on a day is
 *      collapsed into one counted row instead of flooding the panel.
 *   5. Memory — cross-repo rules ONLY: consequence lessons that touch a
 *      shared contract or a path pattern present in several repos, plus
 *      a copyable agent brief. The full per-path lesson list stays in
 *      the Consequence Memory tab where it belongs.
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
type DecisionEntry = {
  id: string;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload?: Record<string, unknown>;
  created_at: string;
};
type ContextRow = {
  repository_full_name: string;
  contributor_github_login: string;
  snapshot_created_at: string;
  context: unknown;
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
  return value ? value.slice(0, 10) : "—";
}
function githubUrl(repository: string, path: string): string {
  return `https://github.com/${repository}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;
}
function repoShort(fullName: string): string {
  return fullName.split("/")[1] ?? fullName;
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
  count?: number | undefined;
};

type RustImpact = {
  engine: "rust" | "typescript";
  ok: boolean;
  limitations: string[];
  /** impacted "repo::path" grouped by repo */
  byRepo: Array<{ repository: string; count: number; examples: string[]; crossRepo: boolean }>;
  total: number;
} | null;

type PillarTab = {
  id: TabId;
  label: string;
  icon: typeof Code;
  eyebrow: string;
  headline: string;
  subtitle: string;
  pills: string[];
};

const TABS: PillarTab[] = [
  {
    id: "code",
    label: "1. Code analysis",
    icon: Code,
    eyebrow: "01 · Code analysis",
    headline: "What does this code actually do?",
    subtitle: "Reads every connected repo and explains the links between them in plain words, with proof.",
    pills: ["Shared contracts", "Cross-repo surfaces", "Mismatch evidence", "Coverage"],
  },
  {
    id: "architecture",
    label: "2. Architecture",
    icon: Layers,
    eyebrow: "02 · Architecture",
    headline: "",
    subtitle: "A live map of services, data and boundaries, with broken rules marked.",
    pills: ["Service and data map", "Boundaries and contracts", "Owners", "Rule violations", "Dependencies in and out"],
  },
  {
    id: "impact",
    label: "3. Impact",
    icon: GitBranch,
    eyebrow: "03 · Impact",
    headline: "What breaks if I change this?",
    subtitle: "Shows the blast radius of a change before a single line is written.",
    pills: ["Direct and indirect callers", "Tests that cover it", "Boundaries crossed", "Rules at stake", "Risk score"],
  },
  {
    id: "history",
    label: "4. History",
    icon: History,
    eyebrow: "04 · History",
    headline: "Why does this code look the way it does?",
    subtitle: "Recovers the reason behind old code from commits, fixes and decisions.",
    pills: ["Timeline of changes", "Why each change happened", "Who knew it", "Still used or not", "Safe to remove?"],
  },
  {
    id: "memory",
    label: "5. Memory",
    icon: Brain,
    eyebrow: "05 · Memory",
    headline: "What has happened here before?",
    subtitle: "Decisions, failures and rules the team already learned — in plain words.",
    pills: ["Shared decisions", "Past failures", "Rules", "Agent brief"],
  },
];

/* ------------------------------------------------------------------ */
/* Team Architecture facts — carbon copy of the single-repo            */
/* ArchitecturePanel (AnalysisPanels.tsx), aggregated across every     */
/* analyzed repo in scope. Same sections, same fields, same evidence   */
/* links; each row is prefixed with its repository so multi-repo       */
/* totals stay absolute instead of ambiguous.                          */
/* ------------------------------------------------------------------ */

function archGithubUrl(repo: string, path: string, line?: number): string {
  return `https://github.com/${repo}/blob/HEAD/${path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}${line ? `#L${line}` : ""}`;
}

function ArchCard({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 min-w-0 max-w-full">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-3">
        <span className="text-primary font-mono text-[11px] font-semibold tracking-normal break-words">
          {title}
        </span>
        {hint && <span className="text-muted-foreground text-[10px] break-words">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function ArchFileLink({
  href,
  path,
  line,
  tag,
}: {
  href: string | undefined;
  path: string;
  line?: number;
  tag?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="hover:text-primary min-w-0 truncate"
        title={path}
      >
        {path}
        {line ? <span className="text-muted-foreground">:{line}</span> : null}
      </a>
      {tag && <span className="text-muted-foreground shrink-0 text-[10px]">{tag}</span>}
    </div>
  );
}

function ArchShowMore<T>({
  items,
  limit = 12,
  render,
}: {
  items: T[];
  limit?: number;
  render: (item: T, index: number) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const visible = open ? items : items.slice(0, limit);
  return (
    <div className="space-y-1">
      {visible.map(render)}
      {items.length > limit && (
        <button onClick={() => setOpen((value) => !value)} className="text-primary text-[11px]">
          {open ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

type ArchSnap = {
  repo: string;
  analysis: NonNullable<RepositorySnapshot["analysis"]>;
};

export function TeamArchitectureFacts({
  snaps,
  rustImpact,
  nodeSignal,
  repoTotal,
  scopeLabel,
  signalCount,
}: {
  snaps: ArchSnap[];
  rustImpact: RustImpact;
  nodeSignal: NodeSignal | undefined;
  repoTotal: number;
  scopeLabel: string;
  signalCount: number;
}) {
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [liveProofOpen, setLiveProofOpen] = useState(false);

  if (!snaps.length) {
    return (
      <ArchCard title="Analysis">
        <p className="text-muted-foreground text-xs">
          No analyzed repositories in this scope yet — run an analysis to see the full
          architecture facts here.
        </p>
      </ArchCard>
    );
  }

  const allFiles = snaps.flatMap(({ repo, analysis }) =>
    (analysis.files ?? []).map((file) => ({ repo, file })),
  );
  const entrypoints = allFiles.filter(
    ({ file }) => file.role === "route" || file.role === "api",
  );
  const firstWith = (pred: (file: (typeof allFiles)[number]["file"]) => boolean) =>
    allFiles.find(({ file }) => pred(file));

  const totalStats = {
    sourceFiles: snaps.reduce(
      (n, { analysis }) => n + (analysis.stats?.analyzedFiles ?? analysis.files?.length ?? 0),
      0,
    ),
    internalEdges: snaps.reduce(
      (n, { analysis }) =>
        n +
        (analysis.stats?.internalEdges ??
          (analysis.files ?? []).reduce(
            (m, f) => m + (f.imports ?? []).filter((i) => i.kind === "internal").length,
            0,
          )),
      0,
    ),
    externalPackages: snaps.reduce(
      (n, { analysis }) =>
        n +
        new Set(
          (analysis.files ?? []).flatMap((f) =>
            (f.imports ?? []).filter((i) => i.kind === "external").map((i) => i.target ?? ""),
          ),
        ).size,
      0,
    ),
    loc: snaps.reduce(
      (n, { analysis }) =>
        n + (analysis.stats?.loc ?? (analysis.files ?? []).reduce((m, f) => m + (f.loc ?? 0), 0)),
      0,
    ),
    unresolved: snaps.reduce(
      (n, { analysis }) =>
        n +
        (analysis.stats?.unresolvedImports ??
          (analysis.files ?? []).reduce(
            (m, f) => m + (f.imports ?? []).filter((i) => i.kind === "unresolved").length,
            0,
          )),
      0,
    ),
    cycles: snaps.reduce((n, { analysis }) => n + (analysis.cycles?.length ?? 0), 0),
    workspaces: snaps.reduce((n, { analysis }) => n + (analysis.packages?.length ?? 0), 0),
  };

  const methods = [...new Set(snaps.map(({ analysis }) => analysis.method).filter(Boolean))];
  const refs = [...new Set(snaps.map(({ analysis }) => analysis.ref).filter(Boolean))];
  const analysisHint = [
    methods.join(" + "),
    refs.length > 3
      ? `${refs.slice(0, 3).map((r) => r.slice(0, 8)).join(", ")} +${refs.length - 3} more`
      : refs.map((r) => r.slice(0, 8)).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");

  const statRows: Array<[string, string, { repo: string; path: string } | undefined]> = [
    ["Source files", totalStats.sourceFiles.toLocaleString("en-US"), allFiles[0] && { repo: allFiles[0].repo, path: allFiles[0].file.path }],
    ["Import edges", totalStats.internalEdges.toLocaleString("en-US"), (() => { const f = firstWith((file) => (file.imports ?? []).length > 0); return f ? { repo: f.repo, path: f.file.path } : undefined; })()],
    ["Packages", String(totalStats.externalPackages), (() => { const f = firstWith((file) => (file.imports ?? []).some((i) => i.kind === "external")); return f ? { repo: f.repo, path: f.file.path } : undefined; })()],
    ["Entry points", String(entrypoints.length), entrypoints[0] ? { repo: entrypoints[0].repo, path: entrypoints[0].file.path } : undefined],
    ["LOC", totalStats.loc.toLocaleString("en-US"), allFiles[0] && { repo: allFiles[0].repo, path: allFiles[0].file.path }],
    ["Unresolved", String(totalStats.unresolved), (() => { const f = firstWith((file) => (file.imports ?? []).some((i) => i.kind === "unresolved")); return f ? { repo: f.repo, path: f.file.path } : undefined; })()],
    ["Cycles", String(totalStats.cycles), (() => { const s = snaps.find(({ analysis }) => (analysis.cycles?.length ?? 0) > 0); const p = s?.analysis.cycles?.[0]?.[0]; return s && p ? { repo: s.repo, path: p } : undefined; })()],
    ["Workspaces", String(totalStats.workspaces), allFiles[0] && { repo: allFiles[0].repo, path: allFiles[0].file.path }],
  ];

  const symbols = snaps.flatMap(({ repo, analysis }) =>
    (analysis.files ?? []).flatMap((file) =>
      (file.symbols ?? []).map((symbol) => ({
        ...symbol,
        repo,
        path: file.path,
        uid: `${repo}::${symbol.id}`,
      })),
    ),
  );
  const symbol = symbols.find((item) => item.uid === selectedUid);
  const symbolByUid = new Map(symbols.map((item) => [item.uid, item]));
  const symbolRepoAnalysis = symbol
    ? snaps.find(({ repo }) => repo === symbol.repo)?.analysis
    : undefined;
  const rels = symbolRepoAnalysis?.symbolRelations ?? [];
  const callers = symbol ? rels.filter((r) => r.to === symbol.id && r.kind === "calls") : [];
  const callees = symbol ? rels.filter((r) => r.from === symbol.id && r.kind === "calls") : [];
  const structure = symbol
    ? rels.filter(
        (r) =>
          (r.from === symbol.id || r.to === symbol.id) &&
          (r.kind === "extends" || r.kind === "implements" || r.kind === "http"),
      )
    : [];

  const dataFlows = snaps.flatMap(({ repo, analysis }) =>
    (analysis.dataFlows ?? []).map((flow) => ({ ...flow, repo })),
  );

  const services = (() => {
    const byId = new Map<
      string,
      {
        id: string;
        name: string;
        category: string;
        files: Set<string>;
        envVars: Set<string>;
        evidence: Array<{ repo: string; path: string; line?: number; reason: string }>;
      }
    >();
    for (const { repo, analysis } of snaps) {
      for (const service of analysis.services ?? []) {
        const entry =
          byId.get(service.id) ??
          {
            id: service.id,
            name: service.name,
            category: service.category,
            files: new Set<string>(),
            envVars: new Set<string>(),
            evidence: [],
          };
        for (const f of service.files ?? []) entry.files.add(`${repo}::${f}`);
        for (const e of service.envVars ?? []) entry.envVars.add(e);
        for (const ev of service.evidence ?? [])
          entry.evidence.push({ repo, path: ev.path, ...(ev.line ? { line: ev.line } : {}), reason: ev.reason });
        byId.set(service.id, entry);
      }
    }
    return [...byId.values()];
  })();

  const resources = (() => {
    const byKey = new Map<
      string,
      {
        key: string;
        kind: string;
        name: string;
        useFiles: Set<string>;
        definedIn: Set<string>;
        repos: Set<string>;
      }
    >();
    for (const { repo, analysis } of snaps) {
      for (const resource of analysis.resources ?? []) {
        const key = `${resource.service}:${resource.kind}:${resource.name}`;
        const entry =
          byKey.get(key) ??
          {
            key,
            kind: resource.kind,
            name: resource.name,
            useFiles: new Set<string>(),
            definedIn: new Set<string>(),
            repos: new Set<string>(),
          };
        entry.repos.add(repo);
        for (const use of resource.uses ?? []) entry.useFiles.add(`${repo}::${use.path}`);
        for (const d of resource.definedIn ?? []) entry.definedIn.add(`${repo}::${d}`);
        byKey.set(key, entry);
      }
    }
    return [...byKey.values()].sort((a, b) => b.useFiles.size - a.useFiles.size);
  })();

  const hotspots = snaps
    .flatMap(({ repo, analysis }) => {
      try {
        const index = indexAnalysis(analysis);
        return [...index.dependents.entries()].map(([path, edges]) => ({
          repo,
          path,
          count: new Set(edges.map((edge) => edge.path)).size,
        }));
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const envVars = (() => {
    const byName = new Map<string, Set<string>>();
    for (const { repo, analysis } of snaps) {
      for (const env of analysis.envVars ?? []) {
        const files = byName.get(env.name) ?? new Set<string>();
        for (const f of env.files ?? []) files.add(`${repo}::${f}`);
        byName.set(env.name, files);
      }
    }
    return [...byName.entries()].map(([name, files]) => ({ name, files: [...files] }));
  })();

  const cycles = snaps.flatMap(({ repo, analysis }) =>
    (analysis.cycles ?? []).map((cycle) => ({ repo, cycle })),
  );
  const limitations = [
    ...new Set(snaps.flatMap(({ analysis }) => analysis.limitations ?? [])),
  ];

  const health = nodeSignal?.score !== undefined && nodeSignal?.score !== null
    ? { score: nodeSignal.score, label: nodeSignal.label ?? "" }
    : null;

  return (
    <div className="space-y-4">
      <ArchCard title="Live state">
        <button
          type="button"
          onClick={() => setLiveProofOpen((v) => !v)}
          aria-expanded={liveProofOpen}
          className="flex w-full items-center justify-between gap-3 text-left transition-colors hover:text-primary"
        >
          <span className="min-w-0 flex-1 space-y-2">
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
              {health && (
                <>
                  <span>
                    Health <strong>{health.score}/100</strong>
                    {health.label ? ` · ${health.label}` : ""} ·{" "}
                    <span className="font-mono">{scopeLabel}</span>
                  </span>
                  <span className="text-muted-foreground">
                    {signalCount
                      ? `${signalCount} signals in scope`
                      : "No path-level signals yet"}
                  </span>
                </>
              )}
              {rustImpact && (
                <span className="text-muted-foreground">
                  Rust engine ·{" "}
                  <span className={rustImpact.ok ? "text-emerald-400" : "text-amber-400"}>
                    {rustImpact.ok ? "authoritative" : "unavailable (TypeScript fallback)"}
                  </span>{" "}
                  · {rustImpact.total} impacted
                </span>
              )}
              {nodeSignal?.accuracy !== undefined && nodeSignal?.accuracy !== null && (
                <span className="text-muted-foreground">
                  Path accuracy <strong>{nodeSignal.accuracy}%</strong>
                  {nodeSignal.calibration ? ` · ${nodeSignal.calibration}` : ""}
                </span>
              )}
            </span>
            <span className="text-muted-foreground block text-[10px]">
              Workspace coverage: {snaps.length} analyzed · {repoTotal} repositories in scope
            </span>
          </span>
          <span className="text-primary shrink-0 font-mono text-[10px]">
            {liveProofOpen ? "Hide proof ▲" : "Show proof ▼"}
          </span>
        </button>
        {liveProofOpen && (
          <div className="space-y-3">
            <p className="text-primary font-mono text-[10px] font-semibold">
              PROOF — every number above, and where it came from
            </p>
            <div className="space-y-1">
              {snaps.map(({ repo, analysis }) => (
                <ArchFileLink
                  key={repo}
                  href={`https://github.com/${repo}`}
                  path={`${repoShort(repo)} · ${analysis.files?.length ?? 0} files · ${analysis.method} · ${analysis.ref.slice(0, 8)}`}
                />
              ))}
            </div>
            {rustImpact && rustImpact.limitations.length > 0 && (
              <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-[11px]">
                {rustImpact.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </ArchCard>

      <ArchCard title="Analysis" hint={analysisHint || undefined}>
        <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
          {statRows.map(([label, value, target]) => (
            <button
              key={label}
              type="button"
              disabled={!target}
              onClick={() => target && window.open(archGithubUrl(target.repo, target.path), "_blank")}
              title={target ? `Open evidence in ${target.repo} · ${target.path}` : "No source evidence available"}
              className="p-2 text-left transition hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
            >
              {label} <strong className="block text-primary">{value}</strong>
              <span className="mt-1 block text-[9px] font-sans text-muted-foreground">
                {target ? "Open evidence →" : "No source path"}
              </span>
            </button>
          ))}
        </div>
      </ArchCard>

      <ArchCard title="Functions and symbols" hint={`${symbols.length} found · click one to trace it`}>
        {symbols.length ? (
          <div className="flex max-h-48 flex-wrap gap-1.5 overflow-auto">
            {symbols.slice(0, 160).map((item) => (
              <button
                key={item.uid}
                onClick={() => setSelectedUid(item.uid)}
                className={cn(
                  "px-1 py-1 text-left font-mono text-[10px]",
                  selectedUid === item.uid
                    ? "text-primary font-semibold"
                    : "text-muted-foreground hover:text-primary",
                )}
                title={`${item.repo} · ${item.path}:${item.line}`}
              >
                {item.name} <span className="text-muted-foreground">· {item.kind}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">No symbols were found in these analyses.</p>
        )}
        {symbol && (
          <div className="grid gap-3 border-t border-border pt-3 text-xs md:grid-cols-3">
            <div>
              <p className="text-muted-foreground">Selected</p>
              <a
                href={archGithubUrl(symbol.repo, symbol.path, symbol.line)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-primary hover:underline"
              >
                {repoShort(symbol.repo)} · {symbol.path}:{symbol.line}
              </a>
              <p className="font-mono">{symbol.name}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Callers</p>
              {callers.length ? (
                callers.map((item, i) => {
                  const target = symbolByUid.get(`${symbol.repo}::${item.from}`);
                  return (
                    <button
                      key={`${item.from}-${i}`}
                      onClick={() => target && setSelectedUid(target.uid)}
                      className="block font-mono hover:text-primary"
                    >
                      {target?.name ?? item.from}
                    </button>
                  );
                })
              ) : (
                <p className="text-muted-foreground text-xs">No analyzed callers found.</p>
              )}
            </div>
            <div>
              <p className="text-muted-foreground">Callees</p>
              {callees.length ? (
                callees.map((item, i) => {
                  const target = symbolByUid.get(`${symbol.repo}::${item.to}`);
                  return (
                    <button
                      key={`${item.to}-${i}`}
                      onClick={() => target && setSelectedUid(target.uid)}
                      className="block font-mono hover:text-primary"
                    >
                      {target?.name ?? item.to}
                    </button>
                  );
                })
              ) : (
                <p className="text-muted-foreground text-xs">No analyzed callees found.</p>
              )}
            </div>
            {structure.length > 0 && (
              <div className="border-border col-span-full border-t pt-3">
                <p className="text-muted-foreground mb-1.5">Structure &amp; routes</p>
                <div className="flex flex-wrap gap-1.5">
                  {structure.map((relation, index) => {
                    const otherRaw = relation.from === symbol.id ? relation.to : relation.from;
                    const other = symbolByUid.get(`${symbol.repo}::${otherRaw}`);
                    const label =
                      relation.kind === "extends"
                        ? "extends"
                        : relation.kind === "implements"
                          ? "implements"
                          : relation.from === symbol.id
                            ? "calls route"
                            : "served by";
                    return (
                      <button
                        key={`${relation.kind}-${otherRaw}-${index}`}
                        onClick={() => {
                          if (other) setSelectedUid(other.uid);
                          else window.open(archGithubUrl(symbol.repo, otherRaw.split("#")[0] ?? ""), "_blank");
                        }}
                        className="px-1 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:text-primary"
                      >
                        {label} · {other?.name ?? otherRaw}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </ArchCard>

      <ArchCard title="Data flow" hint="source → transform → storage or use">
        {dataFlows.length ? (
          <ArchShowMore
            items={dataFlows}
            limit={10}
            render={(flow) => (
              <button
                key={`${flow.repo}-${flow.path}-${flow.line}-${flow.destination}`}
                onClick={() => window.open(archGithubUrl(flow.repo, flow.path, flow.line), "_blank")}
                className="block w-full p-2 text-left text-[11px] hover:text-primary"
              >
                <span className="font-mono text-primary">
                  {repoShort(flow.repo)} · {flow.path}:{flow.line}
                </span>
                <span className="mt-1 block">
                  {flow.source} → {flow.transform} → {flow.destination}
                </span>
              </button>
            )}
          />
        ) : (
          <p className="text-muted-foreground text-xs">
            No database-backed data flow was found in these analyses.
          </p>
        )}
      </ArchCard>

      <ArchCard title="External services" hint="with the evidence that proves each one">
        {services.length ? (
          services.map((service) => (
            <details key={service.id} className="text-xs">
              <summary className="cursor-pointer">
                <strong>{service.name}</strong>{" "}
                <span className="text-muted-foreground">
                  · {service.category} · {service.files.size} file
                  {service.files.size === 1 ? "" : "s"}
                  {service.envVars.size ? ` · ${[...service.envVars].join(", ")}` : ""}
                </span>
              </summary>
              <div className="mt-1.5 space-y-1 pl-3">
                {service.evidence.slice(0, 12).map((item, i) => (
                  <ArchFileLink
                    key={`${item.repo}-${item.path}-${i}`}
                    href={archGithubUrl(item.repo, item.path, item.line)}
                    path={`${repoShort(item.repo)} · ${item.path}`}
                    {...(item.line ? { line: item.line } : {})}
                    tag={item.reason}
                  />
                ))}
              </div>
            </details>
          ))
        ) : (
          <p className="text-muted-foreground text-xs">No external services were detected.</p>
        )}
      </ArchCard>

      <ArchCard title="Data" hint="tables, functions and models">
        {resources.length ? (
          <ArchShowMore
            items={resources}
            limit={12}
            render={(resource) => (
              <div key={resource.key} className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono">
                  {resource.kind} {resource.name}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {resource.useFiles.size
                    ? `${resource.useFiles.size} files`
                    : "unused in code"}
                  {resource.definedIn.size ? "" : " · no definition found"}
                  {resource.repos.size > 1 ? ` · in ${resource.repos.size} repos` : ""}
                </span>
              </div>
            )}
          />
        ) : (
          <p className="text-muted-foreground text-xs">
            No database tables, RPC functions or ORM models were found.
          </p>
        )}
      </ArchCard>

      <ArchCard title="Most depended-on files" hint="changes here ripple the furthest">
        {hotspots.length ? (
          hotspots.map((item) => (
            <ArchFileLink
              key={`${item.repo}::${item.path}`}
              href={archGithubUrl(item.repo, item.path)}
              path={`${repoShort(item.repo)} · ${item.path}`}
              tag={`${item.count} file(s) use this`}
            />
          ))
        ) : (
          <p className="text-muted-foreground text-xs">No import relationships were found.</p>
        )}
      </ArchCard>

      <ArchCard title="Environment variables">
        {envVars.length ? (
          <ArchShowMore
            items={envVars}
            limit={12}
            render={(env) => (
              <div key={env.name} className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono">{env.name}</span>
                <span className="text-muted-foreground truncate text-[10px]" title={env.files.join("\n")}>
                  {env.files.length} file{env.files.length === 1 ? "" : "s"}
                </span>
              </div>
            )}
          />
        ) : (
          <p className="text-muted-foreground text-xs">No environment variable reads were found.</p>
        )}
      </ArchCard>

      {cycles.length > 0 && (
        <ArchCard title="Circular imports">
          {cycles.slice(0, 8).map(({ repo, cycle }, i) => (
            <p key={`${repo}-${i}`} className="text-muted-foreground font-mono text-[10px]">
              {repoShort(repo)}: {cycle.slice(0, 8).join(" ↔ ")}
              {cycle.length > 8 ? ` … (${cycle.length})` : ""}
            </p>
          ))}
        </ArchCard>
      )}

      {limitations.length > 0 && (
        <details className="text-[11px]">
          <summary className="text-muted-foreground cursor-pointer">
            What this analysis cannot see
          </summary>
          <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-4">
            {limitations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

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
  initialTab,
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
  initialTab?: TabId | undefined;
}) {
  const [tab, setTab] = useState<TabId>("code");
  const [symbolTarget, setSymbolTarget] = useState<SymbolDetailTarget | null>(null);
  const [lessons, setLessons] = useState<ConsequenceLesson[]>([]);
  const [decisions, setDecisions] = useState<DecisionEntry[]>([]);
  const [rustImpact, setRustImpact] = useState<RustImpact>(null);
  const [rustLoading, setRustLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | "commits" | "telemetry">("all");
  const [expandedPairs, setExpandedPairs] = useState<Set<string>>(new Set());
  const [selectedLegacyKey, setSelectedLegacyKey] = useState<string | null>(null);
  const [legacySha, setLegacySha] = useState<string | null>(null);
  const [legacyEvidence, setLegacyEvidence] = useState<CoreAiFileEvidence | null>(null);
  const [legacyLoading, setLegacyLoading] = useState(false);
  const [legacyError, setLegacyError] = useState("");

  // Pillar data from new typed-envelope endpoints
  const [pillarCodeAnalysis, setPillarCodeAnalysis] = useState<any>(null);
  const [pillarArchitecture, setPillarArchitecture] = useState<any>(null);
  const [pillarHistory, setPillarHistory] = useState<any>(null);
  const [pillarMemory, setPillarMemory] = useState<any>(null);
  const [pillarImpact, setPillarImpact] = useState<any>(null);
  const [pillarLoading, setPillarLoading] = useState(false);
  const [pillarError, setPillarError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setPillarLoading(true);
    setPillarError(null);
    // Each pillar settles independently: one endpoint failing (e.g. Memory
    // returning its 503 envelope when the ledger table is unavailable) must
    // never blank the other four. Pillars render from already-loaded local
    // evidence immediately; endpoint data only enriches Code Analysis.
    const loadPillar = async (name: string) => {
      const r = await fetch(
        `/api/teams/${encodeURIComponent(workspaceId)}/pillars/${name}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      const d = await r.json().catch(() => null);
      if (!r.ok || d?.status === "error")
        throw new Error(d?.error?.message || `${name} failed`);
      return d?.data ?? null;
    };
    Promise.allSettled([
      loadPillar("code-analysis"),
      loadPillar("architecture"),
      loadPillar("history"),
      loadPillar("memory"),
      loadPillar("impact"),
    ]).then((results) => {
      if (!active) return;
      const [ca, arch, hist, mem, imp] = results.map((r) =>
        r.status === "fulfilled" ? r.value : null,
      );
      setPillarCodeAnalysis(ca);
      setPillarArchitecture(arch);
      setPillarHistory(hist);
      setPillarMemory(mem);
      setPillarImpact(imp);
      const firstFailure = results.find((r) => r.status === "rejected");
      if (firstFailure?.status === "rejected") {
        setPillarError(
          firstFailure.reason instanceof Error
            ? firstFailure.reason.message
            : "A pillar endpoint failed to load",
        );
      }
      setPillarLoading(false);
    });
    return () => { active = false; };
  }, [open, workspaceId]);

  useEffect(() => {
    if (open) {
      setTab(initialTab ?? "code");
      setCopied(false);
      setHistoryFilter("all");
      setExpandedPairs(new Set());
      setSelectedLegacyKey(null);
      setLegacySha(null);
      setLegacyEvidence(null);
      setLegacyError("");
    }
  }, [open, node?.id, initialTab]);

  useEffect(() => {
    if (!open) return;
    let active = true;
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
    };
  }, [open, workspaceId]);

  /* Shared team decisions ledger — fail-soft, renders only when present. */
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions`, {
      signal: AbortSignal.timeout(30_000),
    })
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { entries?: DecisionEntry[] } | null;
        return Array.isArray(data?.entries) ? data.entries : [];
      })
      .then((rows) => active && setDecisions(rows))
      .catch(() => active && setDecisions([]));
    return () => {
      active = false;
    };
  }, [open, workspaceId]);

  /* Legacy snapshot fetch for the selected vault file — one bounded
     GitHub file-evidence read, only when a file is opened. */
  useEffect(() => {
    if (!open || !selectedLegacyKey) return;
    const separator = selectedLegacyKey.indexOf("::");
    if (separator < 0) return;
    const repository = selectedLegacyKey.slice(0, separator);
    const path = selectedLegacyKey.slice(separator + 2);
    const [owner, repo] = repository.split("/");
    if (!owner || !repo || !path) return;
    const controller = new AbortController();
    let active = true;
    setLegacyLoading(true);
    setLegacyError("");
    setLegacyEvidence(null);
    fetch(
      `/api/integrations/github/file-evidence?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}`,
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) },
    )
      .then(async (response) => {
        const data = (await readJsonSafe(response)) as { evidence?: CoreAiFileEvidence; error?: string } | null;
        if (!response.ok || !data?.evidence) throw new Error(data?.error ?? "Legacy snapshot unavailable.");
        return data.evidence;
      })
      .then((evidence) => {
        if (!active) return;
        setLegacyEvidence(evidence);
        setLegacySha(evidence.legacyVersions?.[0]?.sha ?? null);
      })
      .catch((cause) => {
        if (active)
          setLegacyError(
            cause instanceof Error ? cause.message : "Could not load the legacy snapshot for this file.",
          );
      })
      .finally(() => active && setLegacyLoading(false));
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, selectedLegacyKey]);

  /* ---------------- scope ---------------- */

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
    if (all.includes(node.label)) repos.add(node.label);
    if (node.kind === "domain" && !node.repo) {
      const ownerPrefix = node.label.split("/")[0];
      for (const repo of all) if (repo.startsWith(`${ownerPrefix}/`)) repos.add(repo);
    }
    const login = node.label.replace(/^@/, "");
    const member = members.find((m) => m.github_login === login);
    if (member) {
      for (const repo of repositories) {
        if (repo.contributor_github_user_id === member.github_user_id) repos.add(repo.repository_full_name);
      }
    }
    for (const repo of all) {
      const slug = encodeURIComponent(repo.toLowerCase());
      if (node.id.includes(slug) || (node.children ?? []).some((c) => c.id.includes(slug))) {
        repos.add(repo);
      }
    }
    if (!repos.size || node.kind === "org") return { repos: new Set(all), label: "Whole workspace" };
    return {
      repos,
      label: repos.size === 1 ? [...repos][0]! : `${repos.size} repositories`,
    };
  }, [node, repositories, members]);

  const nodePathsList = useMemo(() => {
    if (!node) return [] as string[];
    return [...(node.analysisRef?.paths ?? []), ...(node.detail?.path ? [node.detail.path] : [])];
  }, [node]);

  /* ---------------- snapshots from workspace context (local, no round-trip) ---------------- */

  const snapshots = useMemo<RepositorySnapshot[]>(() => {
    return contextRows.map((row) => {
      const ctx = record(row.context);
      return {
        repository: {
          full_name: row.repository_full_name,
          default_branch: text(ctx["default_branch"]) || "main",
          description: null,
          html_url: `https://github.com/${row.repository_full_name}`,
        },
        files: list(ctx["files"]) as RepositorySnapshot["files"],
        commits: list(ctx["commits"]) as RepositorySnapshot["commits"],
        branches: [],
        pull_requests: list(ctx["pull_requests"]) as RepositorySnapshot["pull_requests"],
        issues: [],
        contributors: [],
        dependency_graph: { generated_at: "", method: "", scanned_files: 0, edges: [] },
        validation_profile: {},
        analysis: (ctx["analysis"] ?? undefined) as RepositorySnapshot["analysis"],
        history: (ctx["history"] ?? undefined) as RepositorySnapshot["history"],
      } as RepositorySnapshot;
    });
  }, [contextRows]);

  const unitOfRepo = useMemo(() => {
    const byLogin = new Map(members.map((m) => [m.github_login, m]));
    return (repo: string) => {
      const contributor = repositories.find((r) => r.repository_full_name === repo)?.contributor_github_login;
      const member = contributor ? byLogin.get(contributor) : undefined;
      return member?.team_name ?? (contributor ? `@${contributor}` : "org");
    };
  }, [members, repositories]);

  /** Boundary contracts classified locally from the loaded GitHub analyses. */
  const boundaryContracts = useMemo<BoundaryContract[]>(() => {
    const analyzed = snapshots.filter((s) => (s.analysis?.files?.length ?? 0) > 0);
    if (!analyzed.length) return [];
    try {
      return classifyBoundaries(analyzed, unitOfRepo);
    } catch {
      return [];
    }
  }, [snapshots, unitOfRepo]);

  const relevantContracts = useMemo(() => {
    const inScope = boundaryContracts.filter(
      (c) =>
        scope.repos.has(c.owner) ||
        c.externalConsumers.some((consumer) => scope.repos.has(consumer.repository)) ||
        (c.path && nodePathsList.length > 0 && pathInScope(c.path, nodePathsList)),
    );
    return inScope.filter((c) => c.visibility === "public");
  }, [boundaryContracts, scope.repos, nodePathsList]);

  /* Contracts grouped by owner → consumer-repo pair (the clean summary unit). */
  const contractPairs = useMemo(() => {
    const pairs = new Map<
      string,
      {
        key: string;
        owner: string;
        consumer: string;
        contracts: BoundaryContract[];
        files: string[];
      }
    >();
    for (const contract of relevantContracts) {
      const consumers = new Map<string, string[]>();
      for (const consumer of contract.externalConsumers) {
        if (consumer.repository === contract.owner) continue;
        const files = consumers.get(consumer.repository) ?? [];
        if (consumer.file) files.push(consumer.file);
        consumers.set(consumer.repository, files);
      }
      for (const [consumerRepo, files] of consumers) {
        const key = `${contract.owner}→${consumerRepo}`;
        const entry = pairs.get(key) ?? { key, owner: contract.owner, consumer: consumerRepo, contracts: [], files: [] };
        entry.contracts.push(contract);
        for (const f of files) if (!entry.files.includes(f)) entry.files.push(f);
        pairs.set(key, entry);
      }
    }
    return [...pairs.values()].sort((a, b) => b.contracts.length - a.contracts.length);
  }, [relevantContracts]);

  /* ---------------- per-repo facts ---------------- */

  type RepoFact = {
    fullName: string;
    contributor: string;
    snapshotAt: string;
    fileCount: number;
    internalEdges: number;
    unresolvedImports: number;
    services: Array<{ id: string; name: string }>;
    resources: Array<{ id: string; kind: string; name: string }>;
    envVars: string[];
    hasAnalysis: boolean;
    /** Analyzed files' symbol inventory (functions/classes) for Code Analysis. */
    scopedFiles: Array<{ path: string; functions: string[]; classes: string[] }>;
  };

  const repoFacts = useMemo<RepoFact[]>(() => {
    const byRepo = new Map(contextRows.map((row) => [row.repository_full_name, row]));
    return repositories.map((repo) => {
      const row = byRepo.get(repo.repository_full_name);
      const ctx = record(row?.context);
      const analysis = record(ctx["analysis"]);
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
          return { id: text(s["id"]) || text(s["name"]), name: text(s["name"]) || text(s["id"]) };
        }).filter((s) => s.id),
        resources: list(analysis["resources"]).map((item) => {
          const r = record(item);
          return {
            id: text(r["id"]),
            kind: text(r["kind"]) || text(r["type"]),
            name: text(r["name"]) || text(r["id"]),
          };
        }).filter((r) => r.name),
        envVars: list(analysis["envVars"]).map((item) => text(record(item)["name"])).filter(Boolean),
        hasAnalysis: files.length > 0,
        scopedFiles: files
          .map((f) => ({
            path: text(f["path"]),
            functions: list(f["functions"]).map((n) => text(n)).filter(Boolean),
            classes: list(f["classes"]).map((n) => text(n)).filter(Boolean),
          }))
          .filter((f) => f.path),
      };
    });
  }, [contextRows, repositories]);

  /* Signals are real evidence too: a "Live signals" node has no file paths,
     but its signals name exact repository+path+severity. Use them as impact
     seeds so the Impact pillar never shows a false zero. */
  type SignalRef = {
    id: string;
    repository: string;
    path: string | null;
    severity: string;
    title: string;
    at: string;
  };
  const nodeSignalRefs = useMemo<SignalRef[]>(() => {
    const childIds = new Set((node?.children ?? []).map((child) => child.id));
    const wholeWorkspace = node?.kind === "org" || node?.label === "Live signals";
    const refs: SignalRef[] = [];
    for (const signal of signals) {
      if (!signal.repository_full_name) continue;
      const childId = `workspace:${workspaceId}:signal:${encodeURIComponent(signal.id)}`;
      const inChild = childIds.has(childId);
      const inScope = scope.repos.has(signal.repository_full_name);
      if (!inChild && !(wholeWorkspace && inScope)) continue;
      refs.push({
        id: signal.id,
        repository: signal.repository_full_name,
        path: signal.path,
        severity: signal.severity,
        title: signal.title,
        at: signal.occurred_at,
      });
    }
    return refs.sort((a, b) => b.at.localeCompare(a.at));
  }, [node, signals, workspaceId, scope.repos]);

  const analyzedFacts = repoFacts.filter((f) => f.hasAnalysis);
  const unanalyzedFacts = repoFacts.filter((f) => !f.hasAnalysis);

  // Function + Class inventory across this domain's scoped repos (real parser
  // output; scope.repos already narrows to the inspected node's repos).
  const domainSymbols = useMemo(() => {
    const collect = (pick: (f: RepoFact["scopedFiles"][number]) => string[]) => {
      const seen = new Set<string>();
      const out: Array<{ name: string; repo: string; path: string }> = [];
      for (const fact of analyzedFacts.filter((f) => scope.repos.has(f.fullName))) {
        for (const file of fact.scopedFiles) {
          for (const name of pick(file)) {
            const key = `${name}|${fact.fullName}|${file.path}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ name, repo: fact.fullName, path: file.path });
          }
        }
      }
      out.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
      return out;
    };
    return {
      functions: collect((f) => f.functions),
      classes: collect((f) => f.classes),
    };
  }, [analyzedFacts, scope.repos]);

  /* Shared surfaces grouped by repo pair: "A ↔ B · 9 services · 5 tables". */
  const pairSurfaces = useMemo(() => {
    const pairs = new Map<
      string,
      { a: string; b: string; services: string[]; resources: string[]; envs: string[] }
    >();
    const addPair = (repoA: string, repoB: string, kind: "service" | "resource" | "env", name: string) => {
      if (repoA === repoB) return;
      const [a, b] = [repoA, repoB].sort();
      if (!a || !b) return;
      const key = `${a}↔${b}`;
      const entry = pairs.get(key) ?? { a, b, services: [], resources: [], envs: [] };
      const bucket = kind === "service" ? entry.services : kind === "resource" ? entry.resources : entry.envs;
      if (!bucket.includes(name)) bucket.push(name);
      pairs.set(key, entry);
    };
    const indexByKey = <T extends { id: string }>(items: (fact: RepoFact) => T[]) => {
      const map = new Map<string, { label: string; repos: string[] }>();
      for (const fact of repoFacts) {
        if (!fact.hasAnalysis) continue;
        for (const item of items(fact)) {
          const entry = map.get(item.id) ?? { label: item.id, repos: [] };
          if (!entry.repos.includes(fact.fullName)) entry.repos.push(fact.fullName);
          map.set(item.id, entry);
        }
      }
      return map;
    };
    for (const { label, repos } of indexByKey((f) => f.services).values()) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "service", label);
    }
    for (const { label, repos } of indexByKey((f) => f.resources).values()) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "resource", label);
    }
    const envIndex = new Map<string, string[]>();
    for (const fact of repoFacts) {
      if (!fact.hasAnalysis) continue;
      for (const name of fact.envVars) {
        const repos = envIndex.get(name) ?? [];
        if (!repos.includes(fact.fullName)) repos.push(fact.fullName);
        envIndex.set(name, repos);
      }
    }
    for (const [name, repos] of envIndex) {
      if (repos.length > 1) for (let i = 0; i < repos.length; i++) for (let j = i + 1; j < repos.length; j++) addPair(repos[i]!, repos[j]!, "env", name);
    }
    return [...pairs.values()]
      .map((p) => ({ ...p, total: p.services.length + p.resources.length + p.envs.length }))
      .filter((p) => scope.repos.has(p.a) || scope.repos.has(p.b))
      .sort((x, y) => y.total - x.total);
  }, [repoFacts, scope.repos]);

  /* Real cross-repo links from SHARED EXTERNAL SURFACES. The analysis
     exports nothing (exports: 0), so internal-import contracts find no
     cross-repo edges — but both repos use the same Supabase tables /
     services. Those are real, file-level evidence of a cross-repo link:
     a change to a table's usage in repo A reaches the files in repo B
     that use the same table. */
  type SharedSurface = {
    kind: "service" | "resource";
    id: string;
    name: string;
    usage: Array<{ repository: string; files: string[] }>;
  };
  type SurfaceLink = {
    owner: string;
    consumer: string;
    surfaces: SharedSurface[];
    files: string[];
  };

  const sharedSurfaces = useMemo<SharedSurface[]>(() => {
    const byKey = new Map<
      string,
      { kind: "service" | "resource"; id: string; name: string; byRepo: Map<string, Set<string>> }
    >();
    const add = (kind: "service" | "resource", id: string, name: string, repo: string, file: string) => {
      const key = `${kind}:${id}`;
      const entry =
        byKey.get(key) ??
        { kind, id, name, byRepo: new Map<string, Set<string>>() };
      const files = entry.byRepo.get(repo) ?? new Set<string>();
      files.add(file);
      entry.byRepo.set(repo, files);
      byKey.set(key, entry);
    };
    for (const snapshot of snapshots) {
      const repository = snapshot.repository?.full_name ?? "";
      if (!repository || !scope.repos.has(repository) || !snapshot.analysis) continue;
      const services = new Map(
        (snapshot.analysis.services ?? []).map((s) => [s.id, s.name]),
      );
      const resources = new Map(
        (snapshot.analysis.resources ?? []).map((r) => [r.id, r.name]),
      );
      // Evidence source B: the service/resource catalogue lists the files
      // that use it. Stored snapshots often carry usage here but not on the
      // file rows — reading only file.services misses half the repos.
      const serviceFiles = new Map<string, string[]>();
      for (const service of snapshot.analysis.services ?? []) {
        for (const file of service.files ?? []) {
          serviceFiles.set(file, [...(serviceFiles.get(file) ?? []), service.id]);
        }
      }
      const resourceFiles = new Map<string, string[]>();
      for (const resource of snapshot.analysis.resources ?? []) {
        for (const use of resource.uses ?? []) {
          resourceFiles.set(use.path, [...(resourceFiles.get(use.path) ?? []), resource.id]);
        }
      }
      for (const file of snapshot.analysis.files ?? []) {
        const serviceIds = new Set<string>([
          ...(file.services ?? []),
          ...(serviceFiles.get(file.path) ?? []),
        ]);
        for (const serviceId of serviceIds) {
          if (serviceId) add("service", serviceId, services.get(serviceId) ?? serviceId, repository, file.path);
        }
        const resourceIds = new Set<string>([
          ...(file.resources ?? []).map((use) => use.id),
          ...(resourceFiles.get(file.path) ?? []),
        ]);
        for (const resourceId of resourceIds) {
          if (resourceId) add("resource", resourceId, resources.get(resourceId) ?? resourceId, repository, file.path);
        }
      }
    }
    return [...byKey.values()]
      .map((entry) => ({
        kind: entry.kind,
        id: entry.id,
        name: entry.name,
        usage: [...entry.byRepo.entries()]
          .filter(([, files]) => files.size > 0)
          .map(([repository, files]) => ({ repository, files: [...files].sort() })),
      }))
      .filter((surface) => surface.usage.length >= 2)
      .sort(
        (a, b) =>
          b.usage.length - a.usage.length ||
          a.kind.localeCompare(b.kind) ||
          a.name.localeCompare(b.name),
      );
  }, [snapshots, scope.repos]);

  const surfaceLinks = useMemo<SurfaceLink[]>(() => {
    const links = new Map<string, SurfaceLink>();
    for (const surface of sharedSurfaces) {
      for (let i = 0; i < surface.usage.length; i++) {
        for (let j = 0; j < surface.usage.length; j++) {
          if (i === j) continue;
          const owner = surface.usage[i]!;
          const consumer = surface.usage[j]!;
          const key = `${owner.repository}→${consumer.repository}`;
          const link =
            links.get(key) ??
            { owner: owner.repository, consumer: consumer.repository, surfaces: [], files: [] };
          link.surfaces.push(surface);
          for (const file of consumer.files) if (!link.files.includes(file)) link.files.push(file);
          links.set(key, link);
        }
      }
    }
    return [...links.values()].sort(
      (a, b) =>
        b.surfaces.length - a.surfaces.length ||
        a.owner.localeCompare(b.owner) ||
        a.consumer.localeCompare(b.consumer),
    );
  }, [sharedSurfaces]);

  /* Exact shared-surface blast radius: the node's real files (or all
     files in scope when it has none) use surfaces that other repos also
     use — those other files are the affected ones, counted exactly. */
  const surfaceImpact = useMemo(() => {
    const seedFiles = new Set<string>([
      ...nodePathsList,
      ...nodeSignalRefs.map((ref) => ref.path ?? "").filter(Boolean),
    ]);
    if (!seedFiles.size) {
      for (const surface of sharedSurfaces)
        for (const usage of surface.usage) for (const file of usage.files) seedFiles.add(file);
    }
    const seedsByRepo = new Map<string, Set<string>>();
    for (const surface of sharedSurfaces) {
      for (const usage of surface.usage) {
        for (const file of usage.files) {
          if (!seedFiles.has(file)) continue;
          const set = seedsByRepo.get(usage.repository) ?? new Set<string>();
          set.add(file);
          seedsByRepo.set(usage.repository, set);
        }
      }
    }
    const byRepo = new Map<string, { files: string[]; surfaces: string[] }>();
    for (const [seedRepo, seeds] of seedsByRepo) {
      const usedSurfaceIds = new Set(
        sharedSurfaces
          .filter((s) => s.usage.some((u) => u.repository === seedRepo && u.files.some((f) => seeds.has(f))))
          .map((s) => s.id),
      );
      for (const surface of sharedSurfaces) {
        if (!usedSurfaceIds.has(surface.id)) continue;
        for (const usage of surface.usage) {
          if (usage.repository === seedRepo) continue;
          const entry = byRepo.get(usage.repository) ?? { files: [], surfaces: [] };
          for (const file of usage.files) if (!entry.files.includes(file)) entry.files.push(file);
          if (!entry.surfaces.includes(surface.name)) entry.surfaces.push(surface.name);
          byRepo.set(usage.repository, entry);
        }
      }
    }
    return {
      seedRepos: [...seedsByRepo.keys()].sort(),
      impacted: [...byRepo.entries()]
        .map(([repository, value]) => ({ repository, ...value }))
        .sort((a, b) => b.files.length - a.files.length || a.repository.localeCompare(b.repository)),
    };
  }, [sharedSurfaces, nodePathsList, nodeSignalRefs]);

  /* The SAME impact engine the single-repo dossier uses (indexAnalysis +
     impactOf), applied to every analyzed repo in scope. Seeds come from
     signal paths for that repo, the node's own analyzed paths, and — for
     whole-workspace nodes — shared-surface files. No estimates. */
  type RepoImpact = {
    repository: string;
    report: ImpactReport;
    services: string[];
    packages: string[];
    cycles: string[][];
  };
  const crossRepoImpact = useMemo<RepoImpact[]>(() => {
    const out: RepoImpact[] = [];
    for (const snapshot of snapshots) {
      const repository = snapshot.repository?.full_name ?? "";
      const analysis = snapshot.analysis;
      if (!repository || !scope.repos.has(repository) || !analysis?.files?.length) continue;
      const seeds = new Set<string>();
      for (const ref of nodeSignalRefs) {
        if (ref.repository === repository && ref.path) seeds.add(ref.path);
      }
      const nodePathsForRepo = node?.repo && node.repo !== repository ? [] : nodePathsList;
      for (const path of nodePathsForRepo) seeds.add(path);
      if (!nodePathsForRepo.length && !nodeSignalRefs.length) {
        for (const surface of sharedSurfaces) {
          for (const usage of surface.usage) {
            if (usage.repository === repository)
              for (const file of usage.files) seeds.add(file);
          }
        }
      }
      if (!seeds.size) continue;
      const index = indexAnalysis(analysis);
      const report = impactOf(index, [...seeds], 8);
      const seedList = [...seeds];
      const services = [...new Set(seedList.flatMap((path) => index.files.get(path)?.services ?? []))];
      const packages = [
        ...new Set(
          seedList.flatMap(
            (path) =>
              index.files
                .get(path)
                ?.imports.filter((imp) => imp.kind === "external" && imp.target)
                .map((imp) => imp.target!) ?? [],
          ),
        ),
      ].sort();
      const seedSet = new Set(seedList);
      const cycles = (analysis.cycles ?? []).filter((cycle) => cycle.some((path) => seedSet.has(path)));
      out.push({ repository, report, services, packages, cycles });
    }
    return out.sort((a, b) => b.report.impacted.length - a.report.impacted.length || a.repository.localeCompare(b.repository));
  }, [snapshots, scope.repos, node, nodePathsList, nodeSignalRefs, sharedSurfaces]);

  /* ---------------- Rust cross-repo impact ---------------- */

  const rustGraph = useMemo(() => {
    const paths: string[] = [];
    const index = new Map<string, number>();
    const addPath = (key: string) => {
      if (index.has(key)) return;
      index.set(key, paths.length);
      paths.push(key);
    };
    const edges: Array<{ from: string; to: string }> = [];
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo) continue;
      for (const file of snapshot.analysis?.files ?? []) addPath(`${repo}::${file.path}`);
    }
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo) continue;
      for (const file of snapshot.analysis?.files ?? []) {
        for (const imp of file.imports ?? []) {
          if (imp.kind !== "internal" || !imp.target) continue;
          const target = normalizePath(imp.target);
          const to = `${repo}::${target}`;
          if (index.has(to)) edges.push({ from: `${repo}::${file.path}`, to });
        }
      }
    }
    // Proven cross-repo contract edges: consumer file → contract's owner file.
    for (const contract of boundaryContracts) {
      if (!contract.path) continue;
      const to = `${contract.owner}::${normalizePath(contract.path)}`;
      if (!index.has(to)) continue;
      for (const consumer of contract.externalConsumers) {
        const from = `${consumer.repository}::${normalizePath(consumer.file)}`;
        if (index.has(from) && from !== to) edges.push({ from, to });
      }
    }
    // Seeds: signal-named files (repo+path), this node's files in scoped
    // repos, then public-contract owner files. All are real, never guessed.
    const seeds: string[] = [];
    for (const ref of nodeSignalRefs) {
      if (!ref.path) continue;
      const key = `${ref.repository}::${normalizePath(ref.path)}`;
      if (index.has(key) && !seeds.includes(key)) seeds.push(key);
    }
    if (nodePathsList.length > 0) {
      for (const repo of scope.repos) {
        for (const p of nodePathsList) {
          const key = `${repo}::${normalizePath(p)}`;
          if (index.has(key) && !seeds.includes(key)) seeds.push(key);
        }
      }
    }
    if (!seeds.length) {
      for (const contract of relevantContracts) {
        if (!contract.path) continue;
        const key = `${contract.owner}::${normalizePath(contract.path)}`;
        if (index.has(key) && !seeds.includes(key)) seeds.push(key);
      }
    }
    return { paths, edges: edges.slice(0, 20_000), seeds: seeds.slice(0, 200) };
  }, [snapshots, boundaryContracts, relevantContracts, nodePathsList, scope.repos, nodeSignalRefs]);

  useEffect(() => {
    if (!open || !rustGraph.seeds.length || !rustGraph.paths.length) {
      setRustImpact(null);
      return;
    }
    let active = true;
    setRustLoading(true);
    impactPathsWithRust(rustGraph.paths, rustGraph.edges, rustGraph.seeds, 8, false)
      .then((result) => {
        if (!active) return;
        const seedRepos = new Set(rustGraph.seeds.map((s) => s.split("::")[0]));
        const byRepoMap = new Map<string, string[]>();
        for (const impacted of result.paths) {
          const repo = impacted.split("::")[0] ?? "";
          const bucket = byRepoMap.get(repo) ?? [];
          bucket.push(impacted.split("::").slice(1).join("::"));
          byRepoMap.set(repo, bucket);
        }
        setRustImpact({
          engine: result.engine,
          ok: result.ok,
          limitations: result.limitations,
          byRepo: [...byRepoMap.entries()]
            .map(([repository, files]) => ({
              repository,
              count: files.length,
              examples: files.slice(0, 3),
              crossRepo: !seedRepos.has(repository),
            }))
            .sort((a, b) => b.count - a.count),
          total: result.paths.length,
        });
      })
      .catch(() => active && setRustImpact(null))
      .finally(() => active && setRustLoading(false));
    return () => {
      active = false;
    };
  }, [open, rustGraph]);

  /* ---------------- combined history (telemetry collapsed) ---------------- */

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    const seen = new Set<string>();
    const push = (item: TimelineItem) => {
      if (seen.has(item.key) || !item.at) return;
      seen.add(item.key);
      items.push(item);
    };
    const fromSnapshot = (repoName: string, history: RepositorySnapshot["history"]) => {
      if (!history) return;
      for (const c of history.commits ?? []) {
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
      for (const p of history.pullRequests ?? []) {
        const at = p.mergedAt ?? "";
        push({
          key: `${repoName}:pr:${p.number}`,
          at,
          repository: repoName,
          kind: "pull",
          title: `#${p.number} ${p.title} (${p.state})`,
          actor: "",
          url: p.url,
        });
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (!repoName || !scope.repos.has(repoName)) continue;
      fromSnapshot(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) fromSnapshot(repoName, focusedSnapshot.history);
    }

    // Telemetry: collapse identical (repo · title · severity · day) signals
    // into one counted row — check-run spam becomes "×14 today", not 14 rows.
    const collapsed = new Map<string, TimelineItem>();
    for (const signal of signals) {
      if (signal.repository_full_name && !scope.repos.has(signal.repository_full_name)) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      const key = `signal:${signal.repository_full_name ?? "workspace"}:${signal.title}:${signal.severity}:${day}`;
      const existing = collapsed.get(key);
      if (existing) {
        existing.count = (existing.count ?? 1) + 1;
        if (signal.occurred_at > existing.at) existing.at = signal.occurred_at;
        continue;
      }
      collapsed.set(key, {
        key,
        at: signal.occurred_at,
        repository: signal.repository_full_name ?? "workspace",
        kind: "signal",
        title: signal.title,
        actor: signal.actor ?? signal.source,
        severity: signal.severity,
        count: 1,
      });
    }
    for (const item of collapsed.values()) push(item);

    return items.sort((a, b) => b.at.localeCompare(a.at));
  }, [snapshots, signals, scope.repos, focusedSnapshot]);

  const historyStats = useMemo(() => {
    const commits = timeline.filter((i) => i.kind === "commit").length;
    const pulls = timeline.filter((i) => i.kind === "pull").length;
    const telemetry = timeline
      .filter((i) => i.kind === "signal")
      .reduce((sum, i) => sum + (i.count ?? 1), 0);
    const telemetryErrors = timeline
      .filter((i) => i.kind === "signal" && (i.severity === "error" || i.severity === "critical" || i.severity === "warning"))
      .reduce((sum, i) => sum + (i.count ?? 1), 0);
    return { commits, pulls, telemetry, telemetryErrors, totalRaw: commits + pulls + telemetry };
  }, [timeline]);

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
      .slice(0, 4)
      .map(([day, repos]) => ({ day, repos: [...repos].sort() }));
  }, [timeline]);

  /* Cross-repo telemetry patterns: same title firing in >=2 repos. */
  const crossRepoTelemetry = useMemo(() => {
    const byTitle = new Map<string, { title: string; repos: Set<string>; count: number; lastAt: string }>();
    for (const signal of signals) {
      if (!signal.repository_full_name) continue;
      const entry = byTitle.get(signal.title) ?? { title: signal.title, repos: new Set<string>(), count: 0, lastAt: "" };
      entry.repos.add(signal.repository_full_name);
      entry.count += 1;
      if (signal.occurred_at > entry.lastAt) entry.lastAt = signal.occurred_at;
      byTitle.set(signal.title, entry);
    }
    return [...byTitle.values()]
      .filter((e) => e.repos.size >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [signals]);

  /* ---------------- legacy files across scoped repos ---------------- */

  type LegacyFile = {
    key: string;
    repository: string;
    path: string;
    firstAt: string;
    lastAt: string;
    changes: number;
    fixes: number;
    reverts: number;
    authors: string[];
    lastMessage: string;
  };

  const legacyFiles = useMemo(() => {
    const map = new Map<string, LegacyFile & { authorSet: Set<string> }>();
    const consider = (repository: string, history: RepositorySnapshot["history"]) => {
      if (!history || !scope.repos.has(repository)) return;
      for (const commit of history.commits ?? []) {
        const isFix = /fix|bug|patch/i.test(commit.message);
        const isRevert = /revert/i.test(commit.message);
        for (const file of commit.files ?? []) {
          if (nodePathsList.length > 0 && !pathInScope(file, nodePathsList)) continue;
          const key = `${repository}::${file}`;
          const entry =
            map.get(key) ??
            ({
              key,
              repository,
              path: file,
              firstAt: commit.date,
              lastAt: commit.date,
              changes: 0,
              fixes: 0,
              reverts: 0,
              authors: [],
              authorSet: new Set<string>(),
              lastMessage: commit.message,
            } as LegacyFile & { authorSet: Set<string> });
          entry.changes += 1;
          if (isFix) entry.fixes += 1;
          if (isRevert) entry.reverts += 1;
          if (commit.date && (!entry.firstAt || commit.date < entry.firstAt)) entry.firstAt = commit.date;
          if (commit.date && commit.date > entry.lastAt) {
            entry.lastAt = commit.date;
            entry.lastMessage = commit.message;
          }
          if (commit.author) entry.authorSet.add(commit.author);
          map.set(key, entry);
        }
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (repoName) consider(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) consider(repoName, focusedSnapshot.history);
    }
    const files = [...map.values()]
      .map(({ authorSet, ...rest }) => ({ ...rest, authors: [...authorSet].slice(0, 6) }))
      .sort(
        (a, b) =>
          b.fixes + b.reverts * 2 + b.changes - (a.fixes + a.reverts * 2 + a.changes) ||
          a.firstAt.localeCompare(b.firstAt),
      );
    return {
      files,
      totals: {
        snapshots: files.reduce((sum, f) => sum + f.changes, 0),
        fixes: files.reduce((sum, f) => sum + f.fixes, 0),
        reverts: files.reduce((sum, f) => sum + f.reverts, 0),
      },
    };
  }, [snapshots, focusedSnapshot, scope.repos, nodePathsList]);

  /* ---------------- memory: cross-repo rules only ---------------- */

  const allLessons = useMemo(() => {
    const map = new Map<string, ConsequenceLesson>();
    for (const lesson of [...lessons, ...(phase2?.consequence?.lessons ?? [])]) map.set(lesson.id, lesson);
    return [...map.values()];
  }, [lessons, phase2]);

  const crossRepoLessons = useMemo(() => {
    if (!node) return [];
    const contractPaths = new Set(relevantContracts.map((c) => normalizePath(c.path ?? "")).filter(Boolean));
    const contractOwners = new Set(relevantContracts.map((c) => c.owner));
    const consumerRepos = new Set(relevantContracts.flatMap((c) => c.externalConsumers.map((x) => x.repository)));
    // Path patterns present in more than one analyzed repo.
    const basenameRepos = new Map<string, Set<string>>();
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      for (const file of snapshot.analysis?.files ?? []) {
        const base = file.path.split("/").pop() ?? file.path;
        const repos = basenameRepos.get(base) ?? new Set<string>();
        repos.add(repo);
        basenameRepos.set(base, repos);
      }
    }
    return allLessons.filter((lesson) => {
      if (!scope.repos.has(lesson.repository) && !contractOwners.has(lesson.repository) && !consumerRepos.has(lesson.repository)) return false;
      if (lesson.path && contractPaths.has(normalizePath(lesson.path))) return true;
      if (contractOwners.has(lesson.repository) || consumerRepos.has(lesson.repository)) {
        // Linked repos' lessons count as shared rules only when the lesson
        // is proven (has outcomes) — watching rows stay in Consequence Memory.
        if (lesson.resolved > 0) return true;
      }
      if (lesson.path) {
        const base = lesson.path.split("/").pop() ?? lesson.path;
        if ((basenameRepos.get(base)?.size ?? 0) >= 2 && lesson.resolved > 0) return true;
      }
      return false;
    });
  }, [allLessons, node, relevantContracts, scope.repos, snapshots]);

  /* What has actually been DONE in this node's area — real commits, PRs,
     fixes/reverts, telemetry and lessons touching its exact paths (or,
     for repo/group nodes without paths, its scoped repos). Every row
     carries where (repo · path) and which (sha/PR/lesson) it came from. */
  type AreaEvent = {
    key: string;
    kind: "fix" | "revert" | "change" | "pull" | "broke" | "stable" | "signal";
    at: string;
    repository: string;
    where: string;
    title: string;
    actor: string;
    url?: string | undefined;
    note?: string | undefined;
  };

  const areaEvents = useMemo(() => {
    const events: AreaEvent[] = [];
    const seen = new Set<string>();
    const push = (event: AreaEvent) => {
      if (seen.has(event.key) || !event.at) return;
      seen.add(event.key);
      events.push(event);
    };
    const inArea = (repository: string, files: string[]) => {
      if (nodePathsList.length > 0) {
        return files.some((f) => pathInScope(f, nodePathsList));
      }
      return scope.repos.has(repository);
    };
    const classifyCommit = (message: string): AreaEvent["kind"] =>
      /revert/i.test(message) ? "revert" : /fix|bug|patch/i.test(message) ? "fix" : "change";

    const fromHistory = (repoName: string, history: RepositorySnapshot["history"]) => {
      if (!history) return;
      for (const c of history.commits ?? []) {
        if (!inArea(repoName, c.files ?? [])) continue;
        const matched = (c.files ?? []).filter((f) => pathInScope(f, nodePathsList));
        push({
          key: `area:commit:${repoName}:${c.sha}`,
          kind: classifyCommit(c.message),
          at: c.date,
          repository: repoName,
          where: matched.length ? matched.slice(0, 2).join(", ") : `${(c.files ?? []).length} file(s) in scope`,
          title: c.message,
          actor: c.author,
          url: c.url,
        });
      }
      for (const p of history.pullRequests ?? []) {
        if (!inArea(repoName, p.files ?? [])) continue;
        const matched = (p.files ?? []).filter((f) => pathInScope(f, nodePathsList));
        push({
          key: `area:pr:${repoName}:${p.number}`,
          kind: "pull",
          at: p.mergedAt ?? "",
          repository: repoName,
          where: matched.length ? matched.slice(0, 2).join(", ") : `${(p.files ?? []).length} file(s) in scope`,
          title: `#${p.number} ${p.title} (${p.state})`,
          actor: "",
          url: p.url,
        });
      }
    };
    for (const snapshot of snapshots) {
      const repoName = snapshot.repository?.full_name ?? "";
      if (!repoName) continue;
      fromHistory(repoName, snapshot.history);
    }
    if (focusedSnapshot?.history) {
      const repoName = focusedSnapshot.repository?.full_name ?? [...scope.repos][0] ?? "";
      if (repoName) fromHistory(repoName, focusedSnapshot.history);
    }

    // Telemetry that landed on this area's paths (or scoped repos).
    const collapsedSignals = new Map<string, AreaEvent & { count: number }>();
    for (const signal of signals) {
      const repoName = signal.repository_full_name ?? "";
      if (!repoName) continue;
      const signalPaths = signal.path ? [signal.path] : [];
      if (!inArea(repoName, signalPaths)) continue;
      if (nodePathsList.length > 0 && !signal.path) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      const key = `area:signal:${repoName}:${signal.title}:${signal.severity}:${day}`;
      const existing = collapsedSignals.get(key);
      if (existing) {
        existing.count += 1;
        continue;
      }
      collapsedSignals.set(key, {
        key,
        kind: "signal",
        at: signal.occurred_at,
        repository: repoName,
        where: signal.path ?? repoName,
        title: signal.title,
        actor: signal.actor ?? signal.source,
        count: 1,
        note: signal.severity,
      });
    }
    for (const event of collapsedSignals.values()) {
      push({ ...event, title: event.count > 1 ? `${event.title} ×${event.count}` : event.title });
    }

    // Lessons recorded on this exact area, with their measured outcome.
    for (const lesson of allLessons) {
      const lessonPaths = lesson.path ? [lesson.path] : [];
      if (!inArea(lesson.repository, lessonPaths)) continue;
      if (nodePathsList.length > 0 && !lesson.path) continue;
      const explain = explainLesson(lesson);
      push({
        key: `area:lesson:${lesson.id}`,
        kind: lesson.breaks > 0 && lesson.misses > 0 ? "broke" : lesson.breaks === 0 && lesson.resolved >= 2 ? "stable" : "change",
        at: lesson.lastAt,
        repository: lesson.repository,
        where: lesson.path ?? lesson.repository,
        title: explain.what,
        actor: "",
        note: `${lesson.breaks}/${lesson.resolved} broke · caught ${lesson.caught} · missed ${lesson.misses} · confidence ${Math.round(lesson.confidence * 100)}% · first ${shortDate(lesson.firstAt)}`,
      });
    }

    events.sort((a, b) => b.at.localeCompare(a.at));
    return events;
  }, [snapshots, focusedSnapshot, signals, allLessons, nodePathsList, scope.repos]);

  const areaStats = useMemo(() => {
    const byKind = (k: AreaEvent["kind"]) => areaEvents.filter((e) => e.kind === k).length;
    const people = new Map<string, number>();
    for (const event of areaEvents) {
      if (event.actor) people.set(event.actor, (people.get(event.actor) ?? 0) + 1);
    }
    return {
      changes: areaEvents.filter((e) => e.kind === "change" || e.kind === "pull" || e.kind === "fix" || e.kind === "revert").length,
      fixes: byKind("fix"),
      reverts: byKind("revert"),
      lessons: areaEvents.filter((e) => e.kind === "broke" || e.kind === "stable").length,
      signals: byKind("signal"),
      people: [...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    };
  }, [areaEvents]);

  /* Broken-before / mismatch evidence derived locally (no /org):
     lessons that broke on a public contract path, and the same resource
     id carrying different kinds in different repos. */
  const brokenContractEvidence = useMemo(() => {
    const brokenLessons = allLessons.filter(
      (lesson) =>
        lesson.breaks > 0 &&
        lesson.path &&
        relevantContracts.some(
          (c) => c.path && (pathInScope(lesson.path!, [c.path]) || pathInScope(c.path, [lesson.path!])),
        ),
    );
    const kindsByResource = new Map<string, { kinds: Set<string>; repos: Set<string> }>();
    for (const fact of repoFacts) {
      if (!fact.hasAnalysis) continue;
      for (const resource of fact.resources) {
        const entry = kindsByResource.get(resource.id) ?? { kinds: new Set<string>(), repos: new Set<string>() };
        entry.kinds.add(resource.kind || "resource");
        entry.repos.add(fact.fullName);
        kindsByResource.set(resource.id, entry);
      }
    }
    const kindMismatches = [...kindsByResource.entries()]
      .filter(([, v]) => v.kinds.size > 1 && v.repos.size > 1)
      .map(([id, v]) => ({ id, kinds: [...v.kinds], repos: [...v.repos] }));
    return { brokenLessons, kindMismatches };
  }, [allLessons, relevantContracts, repoFacts]);

  /* Same internal module path present in multiple repos — derived
     coupling worth verifying (vendored copy vs intentional sharing). */
  const duplicatedInternalPaths = useMemo(() => {
    const byPath = new Map<string, Set<string>>();
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo || !scope.repos.has(repo)) continue;
      for (const file of snapshot.analysis?.files ?? []) {
        const repos = byPath.get(file.path) ?? new Set<string>();
        repos.add(repo);
        byPath.set(file.path, repos);
      }
    }
    return [...byPath.entries()]
      .filter(([, repos]) => repos.size >= 2)
      .map(([path, repos]) => ({ path, repos: [...repos].sort() }))
      .sort((a, b) => b.repos.length - a.repos.length || a.path.localeCompare(b.path))
      .slice(0, 20);
  }, [snapshots, scope.repos]);

  /* Days where warning/error telemetry fired in >=2 repos at once. */
  const breakTogetherDays = useMemo(() => {
    const byDay = new Map<string, { repos: Set<string>; count: number }>();
    for (const signal of signals) {
      if (signal.severity !== "warning" && signal.severity !== "error" && signal.severity !== "critical") continue;
      if (!signal.repository_full_name) continue;
      const day = (signal.occurred_at ?? "").slice(0, 10);
      if (!day) continue;
      const entry = byDay.get(day) ?? { repos: new Set<string>(), count: 0 };
      entry.repos.add(signal.repository_full_name);
      entry.count += 1;
      byDay.set(day, entry);
    }
    return [...byDay.entries()]
      .filter(([, v]) => v.repos.size >= 2)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 4)
      .map(([day, v]) => ({ day, repos: [...v.repos].sort(), count: v.count }));
  }, [signals]);

  /* Shared decisions relevant to this scope (payload repo/path when the
     ledger recorded them; workspace decisions always apply). */
  const relevantDecisions = useMemo(() => {
    return decisions
      .filter((d) => {
        const payload = record(d.payload);
        const repo = text(payload["repository"]) || text(payload["repositoryFullName"]);
        const path = text(payload["path"]);
        if (repo && !scope.repos.has(repo)) return false;
        if (path && nodePathsList.length > 0 && !pathInScope(path, nodePathsList)) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 8);
  }, [decisions, scope.repos, nodePathsList]);

  const agentBrief = useMemo(() => {
    if (!node) return "";
    const lines = [
      `Napier cross-repo brief — ${workspaceName}`,
      `Scope: ${scope.label} (${[...scope.repos].join(", ")})`,
      `Node: ${node.label} (${node.kind})`,
      analyzedFacts.length
        ? `Analyzed repos: ${analyzedFacts.map((f) => f.fullName).join(", ")}`
        : "Analyzed repos: none yet",
      "",
      "Repo links (contracts — verify consumers before changing shape):",
      ...(contractPairs.length
        ? contractPairs.slice(0, 8).map(
            (pair) =>
              `- ${pair.owner} → ${pair.consumer}: ${pair.contracts.map((c) => `${c.kind} “${c.name}”`).join(", ")}`,
          )
        : ["- No proven cross-repo contracts in current analyses."]),
      "",
      "Rust-engine cross-repo blast radius:",
      ...(rustImpact
        ? rustImpact.byRepo
            .filter((r) => r.crossRepo)
            .slice(0, 8)
            .map((r) => `- ${r.repository}: ${r.count} impacted file(s)`)
        : ["- Not computed (needs analyzed repos with imports)."]),
      "",
      "Shared rules (from cross-repo lessons — do not repeat these breaks):",
      ...(crossRepoLessons.length
        ? crossRepoLessons.slice(0, 6).map((l) => `- [${l.kind}] ${explainLesson(l).what} ${explainLesson(l).handled}`)
        : ["- No proven cross-repo lessons yet. The per-path lesson list lives in Consequence Memory."]),
    ];
    return lines.join("\n");
  }, [node, workspaceName, scope, analyzedFacts, contractPairs, rustImpact, crossRepoLessons]);

  if (!node) return null;

  const filteredTimeline = timeline.filter((item) =>
    historyFilter === "all"
      ? true
      : historyFilter === "commits"
        ? item.kind !== "signal"
        : item.kind === "signal",
  );

  /* ---- Shared presentation primitives: screenshot pattern, dark theme ---- */

  const Pill = ({ label, active }: { label: string; active?: boolean | undefined }) => (
    <span
      className={cn(
        "inline-flex shrink-0 items-center text-[11px]",
        active ? "text-foreground font-medium" : "text-muted-foreground",
      )}
    >
      {label}
    </span>
  );

  const Group = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <section className="py-5 first:pt-1 last:pb-0">
      <p className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">{label}</p>
      <div className="mt-3.5 space-y-3.5">{children}</div>
    </section>
  );

  const Row = ({
    title,
    subtitle,
    bar,
    href,
  }: {
    title: string;
    subtitle: string;
    bar?: number | undefined;
    href?: string | undefined;
  }) => {
    const body = (
      <>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="text-sm font-medium">{title}</span>
          {bar !== undefined && (
            <span className="text-muted-foreground font-mono text-xs">{bar}%</span>
          )}
        </div>
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{subtitle}</p>
        {bar !== undefined && (
          <div className="bg-surface-2 mt-2.5 h-[3px] overflow-hidden rounded-full">
            <div className="bg-primary/80 h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, bar))}%` }} />
          </div>
        )}
      </>
    );
    return href ? (
      <a href={href} target="_blank" rel="noreferrer" className="block hover:text-primary">
        {body}
      </a>
    ) : (
      body
    );
  };

  const Chip = ({ label, href }: { label: string; href?: string | undefined }) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex px-1 py-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
      >
        {label}
      </a>
    ) : (
      <span className="inline-flex px-1 py-1 font-mono text-[11px] text-muted-foreground">
        {label}
      </span>
    );

  const Callout = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="border-border/60 mt-6 border-t pt-5">
      <p className="text-[13px] leading-relaxed">
        <span className="font-semibold text-foreground">{label}</span>{" "}
        <span className="text-muted-foreground">{children}</span>
      </p>
    </div>
  );

  const Empty = ({ children }: { children: React.ReactNode }) => (
    <p className="text-muted-foreground text-xs leading-relaxed">{children}</p>
  );

  const CodePillar = () => {
    if (symbolTarget) {
      const fact = analyzedFacts.find((f) => f.fullName === symbolTarget.repo) ?? analyzedFacts[0];
      const scoped = fact?.scopedFiles.find((f) => f.path === symbolTarget.path) ?? null;
      const info: SymbolFileInfo | null = scoped
        ? {
            path: scoped.path,
            exports: [],
            functions: scoped.functions,
            classes: scoped.classes,
            importsCount: 0,
            dependentsCount: 0,
            dependents: [],
            dependencies: [],
            role: undefined,
          }
        : null;
      return (
        <SymbolDetail
          target={symbolTarget}
          file={info}
          repositoryFullName={symbolTarget.repo}
          onBack={() => setSymbolTarget(null)}
          onOpenFile={() => {
            setSymbolTarget(null);
            setTab("code");
          }}
        />
      );
    }
    // Use endpoint data when available, otherwise fall back to local computation
    const ca = pillarCodeAnalysis;
    const hasEndpointData = ca && (ca.repos || ca.sharedSurfaces);
    
    // Transform endpoint data to match local structures, or use local computation
    const sharedSurfacesData = ca?.sharedSurfaces ? ca.sharedSurfaces : sharedSurfaces;
    const reposData = ca?.repos ? ca.repos : repoFacts.map((f: RepoFact) => ({
      repository: f.fullName,
      owner: f.contributor,
      analyzed: f.hasAnalysis,
      files: f.fileCount,
      internalEdges: f.internalEdges,
      exports: 0, // not available in RepoFact
      services: f.services.map((s) => s.name),
      resources: f.resources.map((r) => r.name),
      envVars: f.envVars,
    }));
    
    // Build contract pairs from shared surfaces. Every entry needs a real
    // key / contract ids: undefined keys broke expand state and React keys.
    const contractPairsData = (Array.isArray(sharedSurfacesData) ? sharedSurfacesData : [])
      .map((s: any) => {
        const usage = Array.isArray(s?.usage) ? s.usage : [];
        const owner = usage[0]?.repository || "";
        const consumer = usage[1]?.repository || "";
        return {
          key: `${s?.kind}:${s?.id}:${owner}→${consumer}`,
          owner,
          consumer,
          contracts: usage.map((u: any) => ({
            id: `${s.kind}:${s.id}:${u.repository}`,
            kind: s.kind,
            name: s.name,
            owner: u.repository,
            path: Array.isArray(u.files) ? u.files[0] : undefined,
          })),
          files: usage.flatMap((u: any) => (Array.isArray(u.files) ? u.files : [])),
        };
      })
      .filter((p: any) => p.owner && p.consumer);
    
    const maxContracts = Math.max(1, ...contractPairsData.map((p: any) => p.contracts?.length || 0));
    const maxSurfaces = Math.max(1, ...pairSurfaces.map(p => p.total));
    
    return (
      <div>
        {pillarLoading && <div className="text-muted-foreground text-xs mb-3">Loading code analysis from API…</div>}
        {pillarError && <div className="text-rose-400 text-xs mb-3">Failed to load: {pillarError}</div>}
        <Group label="Repo links — who consumes whom">
          {contractPairsData.length ? (
            contractPairsData.slice(0, 10).map((pair: any) => {
              const expanded = expandedPairs.has(pair.key);
              const kinds = [...new Set(pair.contracts?.map((c: any) => c.kind) || [])];
              return (
                <div key={pair.key}>
                  <Row
                    title={`${repoShort(pair.owner)} → ${repoShort(pair.consumer)}`}
                    subtitle={`${pair.contracts.length} contract${pair.contracts.length === 1 ? "" : "s"} · ${kinds.join(" · ")} · ${pair.owner} → ${pair.consumer}`}
                    bar={Math.round((pair.contracts.length / maxContracts) * 100)}
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(expanded ? pair.contracts : pair.contracts.slice(0, 3)).map((c: any) => (
                      <Chip
                        key={c.id}
                        label={`${c.kind}: ${c.name}`}
                        href={c.path ? githubUrl(c.owner, c.path) : undefined}
                      />
                    ))}
                    {pair.contracts.length > 3 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPairs((prev) => {
                            const next = new Set(prev);
                            if (next.has(pair.key)) next.delete(pair.key);
                            else next.add(pair.key);
                            return next;
                          })
                        }
                        className="text-primary text-[11px] hover:underline"
                      >
                        {expanded ? "Show less" : `+${pair.contracts.length - 3} more`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <Empty>
              No proven cross-repo contracts in this scope yet. {unanalyzedFacts.length > 0
                ? `${unanalyzedFacts.length} of ${repositories.length} repos are still unanalyzed — their links are unknown, not empty.`
                : "All scoped repos are analyzed; no external consumers were proven."}
            </Empty>
          )}
        </Group>

        {Array.isArray(sharedSurfacesData) && sharedSurfacesData.length > 0 && (
          <Group label="Shared surfaces">
            {sharedSurfacesData.slice(0, 6).map((surface: any) => {
              const usage = Array.isArray(surface?.usage) ? surface.usage : [];
              const repos = usage.map((u: any) => u.repository).filter(Boolean);
              const fileCount = usage.reduce(
                (n: number, u: any) => n + (Array.isArray(u.files) ? u.files.length : 0),
                0,
              );
              const maxRepos = Math.max(
                1,
                ...sharedSurfacesData.map((s: any) =>
                  Array.isArray(s?.usage) ? s.usage.length : 0,
                ),
              );
              return (
                <Row
                  key={`${surface.kind}:${surface.id}`}
                  title={`${surface.kind}: ${surface.name}`}
                  subtitle={`${repos.length} repo${repos.length === 1 ? "" : "s"} (${repos.map(repoShort).join(", ")}) · ${fileCount} file${fileCount === 1 ? "" : "s"}`}
                  bar={Math.round((repos.length / maxRepos) * 100)}
                />
              );
            })}
          </Group>
        )}

        {surfaceLinks.length > 0 && (
          <Group label="Shared contracts — exact files on each side">
            {surfaceLinks.slice(0, 8).map((link) => {
              const kinds = [...new Set(link.surfaces.map((s) => s.kind))];
              return (
                <div key={`${link.owner}→${link.consumer}`}>
                  <Row
                    title={`${repoShort(link.owner)} → ${repoShort(link.consumer)}`}
                    subtitle={`${link.surfaces.length} shared surface${link.surfaces.length === 1 ? "" : "s"} (${kinds.join(" · ")}) · ${link.files.length} affected file${link.files.length === 1 ? "" : "s"} in the consuming repo`}
                    bar={Math.min(100, link.surfaces.length * 12)}
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {link.surfaces.slice(0, 5).map((s) => (
                      <Chip key={s.id} label={`${s.kind}: ${s.name}`} />
                    ))}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {link.files.slice(0, 6).map((file) => (
                      <Chip key={file} label={file} href={githubUrl(link.consumer, file)} />
                    ))}
                  </div>
                </div>
              );
            })}
          </Group>
        )}

        <Group label="Mismatch / broken before">
          {brokenContractEvidence.brokenLessons.length || brokenContractEvidence.kindMismatches.length ? (
            <>
              {brokenContractEvidence.brokenLessons.slice(0, 4).map((lesson) => (
                <Row
                  key={lesson.id}
                  title={`Broke before · ${lesson.repository}`}
                  subtitle={`${lesson.path ?? "whole repo"} — ${lesson.breaks} of ${lesson.resolved} checked changes broke (caught ${lesson.caught}, missed ${lesson.misses}).`}
                  bar={lesson.breakRatePercent}
                />
              ))}
              {brokenContractEvidence.kindMismatches.slice(0, 3).map((mismatch) => (
                <Row
                  key={mismatch.id}
                  title={`Shape mismatch · ${mismatch.id}`}
                  subtitle={`Different kinds (${mismatch.kinds.join(", ")}) across ${mismatch.repos.map(repoShort).join(", ")}.`}
                />
              ))}
            </>
          ) : (
            <Empty>No broken-contract lesson and no resource shape mismatch recorded for this scope.</Empty>
          )}
        </Group>

        <Group label={`Function (${domainSymbols.functions.length})`}>
          {domainSymbols.functions.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {domainSymbols.functions.slice(0, 18).map((fn) => (
                <Chip
                  key={`${fn.name}|${fn.repo}|${fn.path}`}
                  label={`${fn.name} · ${repoShort(fn.repo)}/${fn.path}`}
                  onClick={() => setSymbolTarget({ kind: "function", name: fn.name, path: fn.path, repo: fn.repo })}
                />
              ))}
              {domainSymbols.functions.length > 18 && (
                <span className="text-muted-foreground text-[11px]">
                  +{domainSymbols.functions.length - 18} more functions in this domain
                </span>
              )}
            </div>
          ) : (
            <Empty>No functions extracted from the analyzed files in this domain.</Empty>
          )}
        </Group>

        <Group label={`Class (${domainSymbols.classes.length})`}>
          {domainSymbols.classes.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {domainSymbols.classes.slice(0, 18).map((cls) => (
                <Chip
                  key={`${cls.name}|${cls.repo}|${cls.path}`}
                  label={`${cls.name} · ${repoShort(cls.repo)}/${cls.path}`}
                  onClick={() => setSymbolTarget({ kind: "class", name: cls.name, path: cls.path, repo: cls.repo })}
                />
              ))}
              {domainSymbols.classes.length > 18 && (
                <span className="text-muted-foreground text-[11px]">
                  +{domainSymbols.classes.length - 18} more classes in this domain
                </span>
              )}
            </div>
          ) : (
            <Empty>No classes extracted from the analyzed files in this domain.</Empty>
          )}
        </Group>

        <Callout label={contractPairsData.length ? "Rule." : "Watch out."}>
          {contractPairsData.length
            ? `${contractPairsData.length} contract link${contractPairsData.length === 1 ? "" : "s"} cross repository boundaries here — verify every consumer before changing a contract's shape.`
            : "Nothing connects these repos in the current analyses, so a change here has no proven cross-repo contract path yet."}
        </Callout>
      </div>
    );
  };
  const ArchitecturePillar = () => {
    // Build nodes and edges from real data
    const serviceNodes: GraphNode[] = [];
    const resourceNodes: GraphNode[] = [];
    const repoNodes: GraphNode[] = [];
    const edges: Array<{ from: string; to: string; kind?: string }> = [];

    // Add repo nodes
    for (const fact of analyzedFacts) {
      repoNodes.push({
        id: `repo:${fact.fullName}`,
        label: repoShort(fact.fullName),
        kind: "domain",
        summary: `${fact.fileCount} files · ${fact.internalEdges} internal edges`,
        owners: [fact.contributor],
        dependencies: [],
        dependents: [],
        blast: { services: fact.services.length, modules: 0, files: fact.fileCount, teams: 0, level: "Low" },
        expandable: true,
        repo: fact.fullName,
      });
    }

    // Add service nodes from shared surfaces
    const serviceSurfaceMap = new Map<string, { surface: SharedSurface; repos: Set<string> }>();
    for (const surface of sharedSurfaces.filter(s => s.kind === "service")) {
      const repos = new Set(surface.usage.map(u => u.repository));
      if (repos.size >= 2) {
        serviceSurfaceMap.set(surface.id, { surface, repos });
      }
    }

    for (const [id, { surface, repos }] of serviceSurfaceMap) {
      serviceNodes.push({
        id: `service:${id}`,
        label: surface.name,
        kind: "service",
        summary: `Shared by ${repos.size} repos: ${Array.from(repos).map(repoShort).join(", ")}`,
        owners: [],
        dependencies: [],
        dependents: [],
        blast: { services: repos.size, modules: 0, files: 0, teams: 0, level: "Low" },
        expandable: true,
      });

      // Add edges from repos to service
      for (const repo of repos) {
        edges.push({
          from: `repo:${repo}`,
          to: `service:${surface.id}`,
          kind: "provides",
        });
      }
    }

    // Add resource nodes from shared surfaces
    const resourceSurfaceMap = new Map<string, { surface: SharedSurface; repos: Set<string> }>();
    for (const surface of sharedSurfaces.filter(s => s.kind === "resource")) {
      const repos = new Set(surface.usage.map(u => u.repository));
      if (repos.size >= 2) {
        resourceSurfaceMap.set(surface.id, { surface, repos });
      }
    }

    for (const [id, { surface, repos }] of resourceSurfaceMap) {
      resourceNodes.push({
        id: `resource:${id}`,
        label: `${surface.kind}: ${surface.name}`,
        kind: "resource",
        summary: `Shared by ${repos.size} repos: ${Array.from(repos).map(repoShort).join(", ")}`,
        owners: [],
        dependencies: [],
        dependents: [],
        blast: { services: repos.size, modules: 0, files: 0, teams: 0, level: "Low" },
        expandable: true,
      });

      for (const repo of repos) {
        edges.push({
          from: `repo:${repo}`,
          to: `resource:${surface.id}`,
          kind: "uses",
        });
      }
    }

    // Add edges from contract pairs
    for (const pair of contractPairs) {
      edges.push({
        from: `repo:${pair.owner}`,
        to: `repo:${pair.consumer}`,
        kind: pair.contracts.map(c => c.kind).join(", "),
      });
    }

    // All nodes for the graph
    const allGraphNodes = [...repoNodes, ...serviceNodes, ...resourceNodes];

    // Build nodes for the service/data map graph (services + resources + their repos)
    const serviceDataNodes = [
      ...serviceNodes,
      ...resourceNodes,
      ...repoNodes.filter(r => 
        sharedSurfaces.some(s => 
          s.usage.some(u => u.repository === r.id.replace("repo:", ""))
        )
      ),
    ];

    // Build edges for service/data map
    const serviceDataEdges = edges.filter(e => 
      e.from.startsWith("repo:") && (e.to.startsWith("service:") || e.to.startsWith("resource:"))
    );

    // Boundaries and contracts graph - repo to repo edges from contracts
    const boundaryNodes = [...repoNodes];
    const boundaryEdges = edges.filter(e => 
      e.from.startsWith("repo:") && e.to.startsWith("repo:")
    );

    // Scoped analyzed snapshots for the single-repo-style architecture facts.
    const archSnaps: ArchSnap[] = [];
    const seenArchRepos = new Set<string>();
    for (const snapshot of snapshots) {
      const repo = snapshot.repository?.full_name ?? "";
      if (!repo || !scope.repos.has(repo) || !snapshot.analysis?.files?.length) continue;
      if (seenArchRepos.has(repo)) continue;
      seenArchRepos.add(repo);
      archSnaps.push({ repo, analysis: snapshot.analysis });
    }
    if (focusedSnapshot?.analysis?.files?.length) {
      const repo = focusedSnapshot.repository?.full_name ?? "";
      if (repo && scope.repos.has(repo) && !seenArchRepos.has(repo)) {
        archSnaps.push({ repo, analysis: focusedSnapshot.analysis });
      }
    }
    const archSignalCount = signals.filter(
      (s) => !s.repository_full_name || scope.repos.has(s.repository_full_name),
    ).length;

    return (
      <div className="space-y-8">
        {/* Single-repo architecture facts, aggregated across scoped repos */}
        <TeamArchitectureFacts
          snaps={archSnaps}
          rustImpact={rustImpact}
          nodeSignal={nodeSignal}
          repoTotal={scope.repos.size}
          scopeLabel={scope.label}
          signalCount={archSignalCount}
        />

        {/* Service and Data Map - Clickable Graph */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <p className="text-[11px] font-mono font-semibold text-primary">01 · Service and Data Map</p>
              <h3 className="mt-1 text-lg font-semibold">What services and data flow between repositories?</h3>
              <p className="mt-1 text-muted-foreground text-sm">
                {serviceNodes.length} shared services, {resourceNodes.length} shared data resources across {analyzedFacts.length} repos
              </p>
            </div>
          </div>
          
          <div>
            <ArchitectureGraph
              nodes={serviceDataNodes}
              edges={serviceDataEdges}
              radial={false}
              title="Service and Data Map"
              subtitle={`${serviceNodes.length} services · ${resourceNodes.length} resources · ${repoNodes.length} repos`}
              onNodeClick={(node) => {
                // Navigate to that repo/service/resource
                console.log("Navigate to:", node);
              }}
              height={400}
              showLegend
            />
          </div>
        </section>

        {/* Boundaries and Contracts - Clickable Graph */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <p className="text-[11px] font-mono font-semibold text-primary">02 · Boundaries and Contracts</p>
              <h3 className="mt-1 text-lg font-semibold">Cross-repository contracts and dependencies</h3>
              <p className="mt-1 text-muted-foreground text-sm">
                {contractPairs.length} contract links · {contractPairs.filter(p => p.contracts.some(c => c.kind === "export")).length} exports · {contractPairs.filter(p => p.contracts.some(c => c.kind === "service")).length} services
              </p>
            </div>
          </div>

          <div>
            <ArchitectureGraph
              nodes={boundaryNodes}
              edges={boundaryEdges}
              radial={false}
              title="Cross-repo Contracts"
              subtitle={`${contractPairs.length} contract links across ${analyzedFacts.length} repos`}
              onNodeClick={(node) => {
                console.log("Navigate to repo:", node);
              }}
              height={400}
              showLegend
            />
          </div>
        </section>

        {/* Dependencies In and Out */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <p className="text-[11px] font-mono font-semibold text-primary">03 · Dependencies In and Out</p>
              <h3 className="mt-1 text-lg font-semibold">What this repo depends on and what depends on it</h3>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h4 className="text-sm font-semibold mb-3 text-primary">Depends on (Upstream)</h4>
              {analyzedFacts.length ? (
                <div className="space-y-2">
                  {analyzedFacts.slice(0, 8).map((fact) => {
                    const provides = contractPairs.filter(p => p.owner === fact.fullName);
                    const consumes = contractPairs.filter(p => p.consumer === fact.fullName);
                    const depsIn = fact.internalEdges;
                    return (
                      <div key={fact.fullName} className="border-b border-border/60 pb-3 last:border-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-medium text-foreground">{repoShort(fact.fullName)}</span>
                          <span className="text-muted-foreground text-xs">{depsIn} internal edges</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {consumes.slice(0, 4).map((p) => (
                            <Chip
                              key={`${p.owner}→${p.consumer}`}
                              label={`${p.contracts.map(c => c.kind).join(" · ")} from ${repoShort(p.owner)}`}
                              href={p.contracts[0]?.path ? githubUrl(p.owner, p.contracts[0].path!) : undefined}
                            />
                          ))}
                          {consumes.length > 4 && <Chip label={`+${consumes.length - 4} more`} />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <Empty>No dependency data available — analyze repos to see imports.</Empty>
              )}
            </div>

            <div>
              <h4 className="text-sm font-semibold mb-3 text-primary">Depended on by (Downstream)</h4>
              {analyzedFacts.length ? (
                <div className="space-y-2">
                  {analyzedFacts.slice(0, 8).map((fact) => {
                    const provides = contractPairs.filter(p => p.owner === fact.fullName);
                    return (
                      <div key={fact.fullName} className="border-b border-border/60 pb-3 last:border-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-medium text-foreground">{repoShort(fact.fullName)}</span>
                          <span className="text-muted-foreground text-xs">{provides.length} consumers</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {provides.slice(0, 4).map((p) => (
                            <Chip
                              key={`${p.owner}→${p.consumer}`}
                              label={`to ${repoShort(p.consumer)} · ${p.contracts.map(c => c.kind).join(" · ")}`}
                              href={p.contracts[0]?.path ? githubUrl(p.consumer, p.contracts[0].path!) : undefined}
                            />
                          ))}
                          {provides.length > 4 && <Chip label={`+${provides.length - 4} more`} />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <Empty>No downstream dependencies recorded.</Empty>
              )}
            </div>
          </div>
        </section>

        {/* Cross-repo Coupling */}
        {pairSurfaces.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary mb-3">04 · Coupling to Watch</p>
            <div className="space-y-2">
              {pairSurfaces.slice(0, 5).map((pair) => (
                <Row
                  key={`${pair.a}↔${pair.b}`}
                  title={`${repoShort(pair.a)} ↔ ${repoShort(pair.b)}`}
                  subtitle={`${pair.total} shared surface${pair.total === 1 ? "" : "s"} — a change on one side has that many ways to reach the other.`}
                  bar={Math.round((pair.total / Math.max(1, ...pairSurfaces.map(p => p.total))) * 100)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Duplicated Internal Modules */}
        {duplicatedInternalPaths.length > 0 && (
          <section>
            <p className="text-[11px] font-mono font-semibold text-primary mb-3">05 · Same Internal Module in Multiple Repos</p>
            <div className="space-y-2">
              {duplicatedInternalPaths.slice(0, 6).map((entry) => (
                <Row
                  key={entry.path}
                  title={entry.path}
                  subtitle={`Present in ${entry.repos.map(repoShort).join(", ")} — verify this is intentional sharing, not a copy drifting apart.`}
                />
              ))}
            </div>
          </section>
        )}

        <Callout label={duplicatedInternalPaths.length ? "Rule broken." : "Rule."}>
          {duplicatedInternalPaths.length
            ? `${duplicatedInternalPaths.length} internal module path${duplicatedInternalPaths.length === 1 ? "" : "s"} appear in more than one analyzed repo — review each before assuming they move together.`
            : `${sharedSurfaces.length} real shared surface${sharedSurfaces.length === 1 ? "" : "s"} connect the analyzed repos.`}
        </Callout>
      </div>
    );
  };
  const ImpactPillar = () => {
    const totalImpacted = crossRepoImpact.reduce((sum, r) => sum + r.report.impacted.length, 0);
    const totalRuntime = crossRepoImpact.reduce((sum, r) => sum + r.report.runtimeCount, 0);
    const entrypoints = crossRepoImpact.flatMap((r) =>
      r.report.entrypoints.map((item) => ({ ...item, repository: r.repository, report: r.report })),
    );
    const tests = crossRepoImpact.flatMap((r) =>
      r.report.tests.map((item) => ({ ...item, repository: r.repository })),
    );
    const directImports = crossRepoImpact.flatMap((r) =>
      r.report.direct.map((item) => ({ ...item, repository: r.repository })),
    );
    const allServices = [...new Set(crossRepoImpact.flatMap((r) => r.services))];
    const allPackages = [...new Set(crossRepoImpact.flatMap((r) => r.packages))];
    const areas = new Map<string, number>();
    for (const entry of crossRepoImpact)
      for (const area of entry.report.areas)
        areas.set(area.area, (areas.get(area.area) ?? 0) + area.files);
    const cycles = crossRepoImpact.flatMap((r) => r.cycles.map((c) => ({ repository: r.repository, cycle: c })));
    const totalAnalyzedFiles = snapshots
      .filter((s) => s.analysis?.files?.length && s.repository?.full_name && scope.repos.has(s.repository.full_name))
      .reduce((sum, s) => sum + (s.analysis?.files?.length ?? 0), 0);
    const overallLevel = levelFor(totalRuntime, entrypoints.length, totalAnalyzedFiles || 1);
    const signalRisk = nodeSignalRefs.length
      ? Math.min(
          100,
          Math.max(
            ...nodeSignalRefs.map((ref) =>
              ref.severity === "critical" ? 100 : ref.severity === "error" ? 85 : ref.severity === "warning" ? 55 : 20,
            ),
          ),
          nodeSignalRefs.filter((ref) => ["critical", "error"].includes(ref.severity)).length * 4,
        )
      : null;

    const FileLine = ({
      repository,
      path,
      line,
      tag,
    }: {
      repository: string;
      path: string;
      line: number;
      tag?: string | undefined;
    }) => (
      <a
        href={
          line > 0
            ? `https://github.com/${repository}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}#L${line}`
            : githubUrl(repository, path)
        }
        target="_blank"
        rel="noreferrer"
        className="flex flex-wrap items-baseline gap-x-2 hover:text-primary"
      >
        <span className="font-mono text-xs">{path}</span>
        {line > 0 && <span className="text-muted-foreground font-mono text-[10px]">:{line}</span>}
        {tag && <span className="text-muted-foreground ml-auto text-[10px]">{tag}</span>}
      </a>
    );

    return (
      <div className="space-y-5">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              className={cn(
                "font-mono text-[11px] font-semibold",
                overallLevel === "Critical"
                  ? "text-rose-400"
                  : overallLevel === "High"
                    ? "text-amber-400"
                    : undefined,
              )}
            >
              {overallLevel} impact
            </span>
            <span className="text-muted-foreground font-mono text-[10px]">
              {crossRepoImpact.length} repo(s) · {signalRisk !== null ? `${signalRisk}/100 signal risk` : "from real import graph"}
            </span>
          </div>
          <p className="mt-2 text-sm leading-relaxed">
            Changing this node reaches <strong>{totalRuntime}</strong> runtime file
            {totalRuntime === 1 ? "" : "s"} across {crossRepoImpact.length} analyzed repo
            {crossRepoImpact.length === 1 ? "" : "s"}, including <strong>{entrypoints.length}</strong>{" "}
            page/API entry point{entrypoints.length === 1 ? "" : "s"}.{" "}
            {tests.length ? `${tests.length} test file${tests.length === 1 ? "" : "s"} import it.` : "No test file imports it."}{" "}
            {totalImpacted > totalRuntime
              ? `Plus ${totalImpacted - totalRuntime} type-only dependents.`
              : ""}
          </p>
          {signalRisk !== null && (
            <p className="text-muted-foreground mt-1 text-[11px]">
              Risk from {nodeSignalRefs.length} real signal(s):{" "}
              {nodeSignalRefs.filter((r) => ["critical", "error"].includes(r.severity)).length} error/critical ·{" "}
              {nodeSignalRefs.filter((r) => r.severity === "warning").length} warning ·{" "}
              {nodeSignalRefs.filter((r) => r.severity === "info").length} info.
            </p>
          )}
        </div>

        <Group label="Directly imported by — file:line">
          {directImports.length ? (
            directImports.slice(0, 14).map((item) => (
              <div key={`${item.repository}::${item.path}`}>
                <FileLine
                  repository={item.repository}
                  path={item.path}
                  line={item.line}
                  tag={`${repoShort(item.repository)} · ${item.typeOnly ? "type only" : item.role}`}
                />
              </div>
            ))
          ) : (
            <Empty>Nothing imports these files in the analyzed graph — entry point, convention-loaded, or unused.</Empty>
          )}
          {directImports.length > 14 && (
            <Empty>+{directImports.length - 14} more directly importing files</Empty>
          )}
        </Group>

        <Group label="Entry points affected — shortest import chain">
          {entrypoints.length ? (
            entrypoints.slice(0, 10).map((item) => (
              <div key={`${item.repository}::${item.path}`}>
                <FileLine repository={item.repository} path={item.path} line={0} tag={repoShort(item.repository)} />
                <p className="text-muted-foreground mt-0.5 truncate font-mono text-[10px]">
                  {chainFor(item.report, item.path)
                    .map((p) => p.split("/").pop())
                    .join(" → ")}
                </p>
              </div>
            ))
          ) : (
            <Empty>No page or API route depends on this through runtime imports.</Empty>
          )}
        </Group>

        <Group label="Tests to run">
          {tests.length ? (
            <div className="flex flex-wrap gap-1.5">
              {tests.slice(0, 16).map((item) => (
                <Chip
                  key={`${item.repository}::${item.path}`}
                  label={`${repoShort(item.repository)} · ${item.path}`}
                  href={githubUrl(item.repository, item.path)}
                />
              ))}
            </div>
          ) : (
            <Empty>No tests reach this code — verify manually.</Empty>
          )}
        </Group>

        <Group label="Areas affected">
          {areas.size ? (
            <div className="flex flex-wrap gap-1.5">
              {[...areas.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 16)
                .map(([area, files]) => (
                  <Chip key={area} label={`${area} · ${files}`} />
                ))}
            </div>
          ) : (
            <Empty>Contained to this node.</Empty>
          )}
        </Group>

        <Group label="Cross-repo reach — exact files affected">
          {surfaceImpact.impacted.length ? (
            surfaceImpact.impacted.map((entry) => (
              <div key={entry.repository}>
                <Row
                  title={entry.repository}
                  subtitle={`${entry.files.length} file${entry.files.length === 1 ? "" : "s"} use the same shared tables/services · ${entry.surfaces.slice(0, 5).join(", ")}`}
                  bar={Math.min(100, entry.files.length * 10)}
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {entry.files.slice(0, 10).map((file) => (
                    <Chip key={file} label={file} href={githubUrl(entry.repository, file)} />
                  ))}
                </div>
              </div>
            ))
          ) : (
            <Empty>
              {sharedSurfaces.length === 0
                ? "No shared service or data resource found across the analyzed repos in this scope."
                : "No seeded file uses a surface that another repo also uses."}
            </Empty>
          )}
        </Group>

        <Group label="Depends on — internal imports and packages">
          {allPackages.length ? (
            <div className="flex flex-wrap gap-1.5">
              {allPackages.slice(0, 30).map((pkg) => (
                <Chip key={pkg} label={pkg} />
              ))}
            </div>
          ) : (
            <Empty>No external packages imported by the seeded files.</Empty>
          )}
          {crossRepoImpact.length > 0 && (
            <Empty>
              Internal imports traced per repo:{" "}
              {crossRepoImpact
                .map((entry) => `${repoShort(entry.repository)} ${entry.report.impacted.length} reached`)
                .join(" · ")}
            </Empty>
          )}
        </Group>

        <Group label="External systems touched">
          {allServices.length ? (
            <div className="flex flex-wrap gap-1.5">
              {allServices.map((id) => (
                <Chip key={id} label={id} />
              ))}
            </div>
          ) : (
            <Empty>No external service used by the seeded files in the analyzed repos.</Empty>
          )}
        </Group>

        {cycles.length > 0 && (
          <Group label="Structural warnings">
            {cycles.slice(0, 5).map((entry) => (
              <Row
                key={`${entry.repository}:${entry.cycle.join(",")}`}
                title={`Circular import across ${entry.cycle.length} files`}
                subtitle={`${repoShort(entry.repository)} · ${entry.cycle.join(" ↔ ")}`}
              />
            ))}
          </Group>
        )}

        <Callout label="Why this score.">
          {nodeSignalRefs.length
            ? `${nodeSignalRefs.length} real signal(s), ${directImports.length} direct importing file(s), ${entrypoints.length} entry point(s), ${tests.length} test(s) — computed from the same compiler-backed import graph the single-repo dossier uses.`
            : `${crossRepoImpact.length} analyzed repo(s), ${totalImpacted} impacted file(s), ${entrypoints.length} entry point(s) — from the same compiler-backed import graph the single-repo dossier uses.`}
        </Callout>
      </div>
    );
  };

  const HistoryPillar = () => {
    const fallbackFiles: Array<{ key: string; repository: string; path: string }> = [];
    if (!legacyFiles.files.length) {
      const seen = new Set<string>();
      for (const snapshot of snapshots) {
        const repoName = snapshot.repository?.full_name ?? "";
        if (!repoName || !scope.repos.has(repoName)) continue;
        for (const file of snapshot.analysis?.files ?? []) {
          if (nodePathsList.length > 0 && !pathInScope(file.path, nodePathsList)) continue;
          const key = `${repoName}::${file.path}`;
          if (seen.has(key)) continue;
          seen.add(key);
          fallbackFiles.push({ key, repository: repoName, path: file.path });
          if (fallbackFiles.length >= 24) break;
        }
        if (fallbackFiles.length >= 24) break;
      }
    }
    const fileOptions = legacyFiles.files.length
      ? legacyFiles.files.map((f) => ({ key: f.key, label: `${f.repository} · ${f.path}` }))
      : fallbackFiles.map((f) => ({ key: f.key, label: `${f.repository} · ${f.path}` }));
    const selectedLegacy =
      legacyFiles.files.find((f) => f.key === selectedLegacyKey) ??
      (() => {
        const fb = fallbackFiles.find((f) => f.key === selectedLegacyKey);
        return fb
          ? { key: fb.key, repository: fb.repository, path: fb.path, firstAt: "", lastAt: "", changes: 0, fixes: 0, reverts: 0, authors: [] as string[], lastMessage: "" }
          : null;
      })();
    const legacyVersions = legacyEvidence?.legacyVersions ?? [];
    const selectedVersion = legacyVersions.find((v) => v.sha === legacySha) ?? legacyVersions[0];
    const legacyContent = selectedVersion?.content ?? legacyEvidence?.content ?? "";
    const legacyLineCount = legacyContent ? legacyContent.split("\n").length : 0;
    return (
      <div>
        <Group label="Legacy file">
          {fileOptions.length ? (
            <select
              value={selectedLegacyKey ?? ""}
              onChange={(e) => {
                setSelectedLegacyKey(e.target.value || null);
                setLegacySha(null);
              }}
              className="border-b border-border bg-transparent w-full py-2.5 text-sm outline-none"
            >
              <option value="">Choose a legacy file…</option>
              {fileOptions.slice(0, 60).map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <Empty>No analyzed files in this scope yet — analyze a repo to list its legacy files.</Empty>
          )}

          {selectedLegacy && (
            <div className="mt-4 border-l-2 border-primary/60 pl-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <a
                  href={githubUrl(selectedLegacy.repository, selectedLegacy.path)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-medium hover:underline"
                >
                  {selectedLegacy.path}
                </a>
                <span className="text-muted-foreground font-mono text-[11px]">
                  {selectedLegacy.firstAt ? selectedLegacy.firstAt.slice(0, 4) : "—"}
                  {legacyLineCount > 0 ? ` · ${legacyLineCount} lines` : ""}
                </span>
              </div>
              {legacyLoading ? (
                <Empty>Loading real snapshots from GitHub…</Empty>
              ) : legacyError ? (
                <Empty>{legacyError}</Empty>
              ) : legacyVersions.length ? (
                <div className="mt-3 space-y-4">
                  {legacyVersions.slice(0, 8).map((version) => (
                    <div key={version.sha}>
                      <div className="flex items-center gap-2">
                        <span className="bg-primary size-1.5 rounded-full" />
                        <button
                          type="button"
                          onClick={() => setLegacySha(version.sha)}
                          className="text-sm font-semibold hover:underline"
                        >
                          {shortDate(version.date)} · {version.message.slice(0, 80)}
                        </button>
                      </div>
                      <p className="text-muted-foreground mt-1 font-mono text-[11px]">
                        {version.sha.slice(0, 8)} · {version.author ?? "unknown"}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>
                  {selectedLegacy.changes} recorded change{selectedLegacy.changes === 1 ? "" : "s"} ·{" "}
                  {selectedLegacy.authors.length ? `by ${selectedLegacy.authors.join(", ")}` : "author unknown"} ·{" "}
                  {selectedLegacy.lastMessage}
                </Empty>
              )}
              {legacyContent && (
                <pre className="mt-3 max-h-56 overflow-auto font-mono text-[11px] leading-relaxed text-muted-foreground">
                  {legacyContent.split("\n").slice(0, 50).join("\n")}
                </pre>
              )}
              {(legacyEvidence?.coChange?.length ?? 0) > 0 && (
                <p className="text-muted-foreground mt-2 text-[11px]">
                  Changed together with: {legacyEvidence!.coChange.slice(0, 5).map((c) => `${c.path} ×${c.count}`).join(" · ")}
                </p>
              )}
            </div>
          )}
        </Group>

        <Group label="Timeline of changes">
          {filteredTimeline.length ? (
            filteredTimeline.slice(0, 24).map((item) => (
              <div key={item.key}>
                <Row
                  title={item.title}
                  subtitle={`${item.kind === "signal" ? "telemetry" : item.kind} · ${repoShort(item.repository)}${item.severity ? ` · ${item.severity}` : ""}${(item.count ?? 1) > 1 ? ` · ×${item.count}` : ""} · ${shortDate(item.at)}`}
                  href={item.url}
                />
              </div>
            ))
          ) : (
            <Empty>Nothing recorded for this filter in scope.</Empty>
          )}
        </Group>

        {sameDayChanges.length > 0 && (
          <Group label="Repos changing together">
            {sameDayChanges.map((entry) => (
              <Row key={entry.day} title={entry.day} subtitle={`${entry.repos.map(repoShort).join(", ")} changed on the same day.`} />
            ))}
          </Group>
        )}

        {breakTogetherDays.length > 0 && (
          <Group label="Breaking together">
            {breakTogetherDays.map((entry) => (
              <Row key={entry.day} title={entry.day} subtitle={`${entry.count} warning/error signals across ${entry.repos.map(repoShort).join(", ")}.`} />
            ))}
          </Group>
        )}

        <div className="mt-4 flex flex-wrap gap-1.5">
          {(["all", "commits", "telemetry"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setHistoryFilter(value)}
              aria-pressed={historyFilter === value}
              className={cn(
                "px-1 py-1 text-[11px]",
                historyFilter === value
                  ? "text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {value === "all" ? "All" : value === "commits" ? "Commits · PRs" : "Telemetry"}
            </button>
          ))}
          {crossRepoTelemetry.length > 0 && (
            <span className="text-muted-foreground self-center text-[11px]">
              · {crossRepoTelemetry.length} shared telemetry pattern(s)
            </span>
          )}
        </div>

        <Callout label="Rule.">
          {legacyFiles.totals.fixes + legacyFiles.totals.reverts > 0
            ? `${legacyFiles.totals.fixes} fix and ${legacyFiles.totals.reverts} revert signal(s) in this area — read those commits before removing anything that still looks unused.`
            : `Identical telemetry on the same day is collapsed into one counted row; ${scope.repos.size} repo(s) are in this scope.`}
        </Callout>
      </div>
    );
  };

  const MemoryPillar = () => (
    <div>
      <Group label="What was done here">
        {areaEvents.length ? (
          areaEvents.slice(0, 24).map((event) => (
            <Row
              key={event.key}
              title={event.title}
              subtitle={`${event.kind} · ${event.repository} · ${event.where} · ${shortDate(event.at)}${event.actor ? ` · ${event.actor}` : ""}`}
              href={event.url}
            />
          ))
        ) : (
          <Empty>
            Nothing recorded for this exact area yet — once a commit, PR or outcome touches these paths it appears here.
          </Empty>
        )}
      </Group>

      {relevantDecisions.length > 0 && (
        <Group label="Shared team decisions">
          {relevantDecisions.map((decision) => {
            const payload = record(decision.payload);
            const repo = text(payload["repository"]) || text(payload["repositoryFullName"]);
            const path = text(payload["path"]);
            return (
              <Row
                key={decision.id}
                title={decision.subject}
                subtitle={`${decision.event_type} · @${decision.actor_github_login}${repo ? ` · ${repo}` : ""}${path ? ` · ${path}` : ""} · ${shortDate(decision.created_at)}`}
              />
            );
          })}
        </Group>
      )}

      {crossRepoLessons.length > 0 && (
        <Group label="Past failures & rules">
          {crossRepoLessons.slice(0, 8).map((lesson) => (
            <Row
              key={lesson.id}
              title={explainLesson(lesson).what}
              subtitle={`${explainLesson(lesson).handled} · ${lesson.repository}${lesson.path ? ` · ${lesson.path}` : ""} — ${lesson.breaks}/${lesson.resolved} broke, confidence ${Math.round(lesson.confidence * 100)}%`}
            />
          ))}
        </Group>
      )}

      {areaStats.people.length > 0 && (
        <Group label="Who did the work here">
          <div className="flex flex-wrap gap-1.5">
            {areaStats.people.map(([actor, count]) => (
              <Chip key={actor} label={`${actor.startsWith("@") ? actor : `@${actor.replace(/^@/, "")}`} ×${count}`} />
            ))}
          </div>
        </Group>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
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
          className="text-primary inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy for Cursor / Claude Code"}
        </button>
        <span className="text-muted-foreground text-[11px]">
          {areaStats.changes} changes · {areaStats.fixes} fixes · {areaStats.reverts} reverts · {areaStats.lessons} lessons
        </span>
      </div>

      {crossRepoLessons.length > 0 && (
        <Callout label="Rule.">
          {explainLesson(crossRepoLessons[0]!).handled}
        </Callout>
      )}
    </div>
  );

  const content =
    tab === "code"
      ? <CodePillar />
      : tab === "architecture"
        ? <ArchitecturePillar />
        : tab === "impact"
          ? <ImpactPillar />
          : tab === "history"
            ? <HistoryPillar />
            : <MemoryPillar />;

  const activeTab = TABS.find((t) => t.id === tab)!;

  return (
    <Dialog open={open} onOpenChange={(value: boolean) => !value && onClose()}>
      <DialogContent className="border-border/70 bg-background animate-page-in h-[100dvh] w-full max-w-none gap-0 overflow-hidden rounded-none border-0 p-0 shadow-none focus:outline-none sm:h-[100dvh] sm:w-[100dvw] sm:max-w-none [&>button:last-child]:hidden [&>button:last-child]:focus:ring-0 data-[state=open]:slide-in-from-bottom-4 data-[state=open]:fade-in-0 data-[state=closed]:slide-out-to-bottom-2 data-[state=closed]:fade-out-0">
        <DialogTitle className="sr-only">
          {node.label} · {activeTab.label.replace(/^\d\. /, "")} (cross-repo)
        </DialogTitle>
        <DialogDescription className="sr-only">
          Cross-repository {activeTab.label} for {node.label} in {workspaceName}, from real GitHub analyses and telemetry.
        </DialogDescription>
        <div className="relative flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
          <aside className="border-border/60 min-h-0 w-full shrink-0 overflow-y-auto border-b bg-transparent p-4 sm:w-60 sm:border-b-0 sm:border-r sm:p-5">
            <div className="border-b border-border/60 pb-4">
              <span className="text-primary font-mono text-[10px] tracking-normal">Team dossier · cross-repo</span>
              <h3 className="mt-1.5 truncate text-base font-semibold">{node.label}</h3>
              <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed">{node.summary}</p>
              <p className="text-muted-foreground mt-2 text-[11px]">
                {scope.label} · {analyzedFacts.length}/{repositories.length} analyzed
                {rustImpact ? (rustImpact.ok ? " · Rust ready" : " · Rust unavailable") : ""}
              </p>
            </div>
            <nav className="flex gap-1 overflow-x-auto pt-3 sm:block sm:space-y-1">
              {TABS.map((entry) => (
                <motion.button
                  key={entry.id}
                  whileTap={{ scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 500, damping: 30 }}
                  onClick={() => setTab(entry.id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] sm:w-full",
                    tab === entry.id
                      ? "bg-surface-2 font-medium text-foreground"
                      : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
                  )}
                >
                  <entry.icon className="size-3.5" />
                  {entry.label.replace(/^\d+\.\s*/, "")}
                </motion.button>
              ))}
            </nav>
            <p className="text-muted-foreground mt-4 hidden text-[10px] leading-relaxed sm:block">
              Only cross-repo evidence. Issues and Consequence Memory keep their own single-repo data.
            </p>
          </aside>

          <main className="min-h-0 min-w-0 max-w-full flex-1 overflow-x-hidden overflow-y-auto px-5 py-6 sm:px-8 sm:py-8">
            <div className="mx-auto max-w-3xl">
              <p className="text-primary font-mono text-[11px]">{activeTab.eyebrow}</p>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  {activeTab.headline ? (
                    <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{activeTab.headline}</h2>
                  ) : null}
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{activeTab.subtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close dossier"
                  className="text-muted-foreground hover:text-foreground hover:bg-surface-2 rounded-full p-2 transition-colors"
                >
                  <X className="size-4" />
                </button>
              </div>
              {nodePathsList.length > 0 && (
                <div className="mt-5">
                  <PreWritePanel
                    {...(node.repo ? { repository: node.repo } : {})}
                    targets={nodePathsList}
                    workspaceId={workspaceId}
                  />
                </div>
              )}
              <div className="mt-5 flex flex-wrap gap-1.5">
                {activeTab.pills.map((pill) => (
                  <Pill key={pill} label={pill} />
                ))}
              </div>
              <motion.div
                key={`${tab}-${symbolTarget?.path ?? ""}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 0.9, 0.28, 1] }}
                className="mt-6"
              >
                <SafeBoundary key={tab} label={`${activeTab.label.replace(/^\d+\.\s*/, "")} pillar`}>
                  {content}
                </SafeBoundary>
              </motion.div>
            </div>
          </main>
        </div>
      </DialogContent>
    </Dialog>
  );
}

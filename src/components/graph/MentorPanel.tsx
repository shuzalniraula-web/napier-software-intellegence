import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  FileCode2,
  GitCommit,
  GitPullRequest,
  History,
  Loader2,
  LoaderCircle,
  MapPin,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion, type Variants } from "motion/react";
import { SPRING_BOUNCY, SPRING_SHEET, SPRING_TACTILE } from "@/lib/motion";
import { childKindLabel, childrenOf, kindLabel, type GraphNode } from "@/lib/graph-data";
import type { RoleDef } from "@/lib/access";
import { knownRemedy, useRemediation, type IssueLike } from "@/lib/remediation";
import { groupIssuesBySystem, type IssueGroupInput } from "@/lib/issue-groups";
import { useChatMemory } from "@/lib/chat-memory";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { DependencyRibbon } from "@/components/graph/DependencyRibbon";
import { buildIssueDependencyModel, type DependencyModel } from "@/lib/dependency-model";
import type { ProblemTrace, RepositorySnapshot } from "@/lib/repository-graph";
import { CoworkAgents } from "./CoworkAgents";
import { VirtualCodeLab } from "./VirtualCodeLab";
import { BuildspaceSimple, type AnalyzedFileLike } from "./BuildspaceSimple";
import { OPENCODE_FREE_MODELS, OPENCODE_FREE_SHORTLIST } from "@/lib/model-catalog";
import { SafeBoundary } from "@/components/SafeBoundary";
import { openApiSettings } from "@/lib/ai-client";
import { NativeWorkspace } from "@/components/claude-connect/NativeWorkspace";
import { NativeCursorWorkspace } from "@/components/cursor-connect/NativeCursorWorkspace";
import { IssueDeepDive } from "@/components/team/IssueDeepDive";
import { enrichLiveIssueFiles } from "@/lib/issue-depth";
import {
  buildClassifyRequest,
  buildClosedRequest,
  buildDepthRequest,
  classifyIssues,
  classifySeedPaths,
  fetchClosed,
  fetchDepth,
  ISSUE_TABS,
  type CandidateForClassify,
  type ClassifyResponse,
  type ClosedIssueWire,
  type ClosedResponseWire,
  type IntelligenceIssue,
  type IssueDepthWire,
  type IssueTabId,
  type SourceForClassify,
  type VerificationProof,
} from "@/lib/issue-intelligence";
import { cn } from "@/lib/utils";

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

/* deterministic scoring, identical approach to the dossier */
function score(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const ISSUE_KINDS = [
  ["Cyclic dependency detected", "Architecture", "High"],
  ["Missing test coverage on error paths", "Quality", "Medium"],
  ["Deprecated API still referenced", "Maintenance", "Medium"],
  ["Unbounded retry loop", "Reliability", "Critical"],
  ["Secrets read at module scope", "Security", "High"],
  ["Hot path allocates per request", "Performance", "Medium"],
  ["Ownership unclear — no CODEOWNERS entry", "Governance", "Low"],
] as const;

/** Plain-language consequence of each issue class, for non-technical roles. */
const BUSINESS_MEANING: Record<string, string> = {
  "Cyclic dependency detected": "Teams block each other — shipping here is slower than it looks.",
  "Missing test coverage on error paths": "Failures reach customers before anyone notices.",
  "Deprecated API still referenced": "Carrying old work that will force an unplanned migration.",
  "Unbounded retry loop": "One slow partner can take this area down entirely.",
  "Secrets read at module scope":
    "Credential exposure risk — a compliance finding waiting to happen.",
  "Hot path allocates per request": "Higher infrastructure spend and slower response for users.",
  "Ownership unclear — no CODEOWNERS entry": "No accountable team — incidents here have no owner.",
};

/**
 * Demo-mode issues. The demo org has no connected repository, so it cannot read
 * one — but a demo click must still land somewhere real. These reference
 * Napier's own public repository, whose analysis is already stored, so the
 * detail page shows real paths, real dependencies, real recorded history and
 * real recorded errors rather than a mock.
 */
const DEMO_ISSUES: Array<{
  id: string;
  title: string;
  number: string;
  severity: string;
  url: string;
}> = [
  {
    id: "demo-1",
    title: "The pre-commit guard approved every commit it never checked",
    number: "1",
    severity: "High",
    url: "",
  },
  {
    id: "demo-2",
    title: "Self-analysis reported numbers it never measured",
    number: "2",
    severity: "High",
    url: "",
  },
  {
    id: "demo-3",
    title: "Detection rules read comments before code",
    number: "3",
    severity: "Medium",
    url: "",
  },
];

function issuesOf(
  _n: GraphNode,
): (IssueLike & { severity: string; url: string; evidence: string; likelyFiles: string[] })[] {
  // Synthetic issue classes were removed. Without a connected repository the
  // tracker is simply empty — Napier does not invent problems.
  return [];
}

const sevTone: Record<string, string> = {
  Low: "var(--node-file)",
  Medium: "var(--node-module)",
  High: "var(--node-capability)",
  Critical: "var(--primary)",
};

/* ---------------- evidence ---------------- */

export interface Evidence {
  kind: "node" | "file" | "incident" | "metric";
  label: string;
  /** graph node this evidence points at, when it is navigable */
  node?: GraphNode;
}

const EV_TONE: Record<Evidence["kind"], string> = {
  node: "var(--node-capability)",
  file: "var(--node-file)",
  incident: "var(--primary)",
  metric: "var(--node-module)",
};

/** Sample descendant nodes / file paths this insight was derived from. */
function evidenceSources(node: GraphNode, kids: GraphNode[]) {
  const nodes = kids.slice(0, 3);
  const files: string[] = [];
  const walk = (n: GraphNode, depth: number) => {
    if (files.length >= 4 || depth > 2) return;
    for (const c of childrenOf(n)) {
      if (files.length >= 4) return;
      if (!c.expandable) files.push(c.detail?.path ?? c.label);
      else walk(c, depth + 1);
    }
  };
  if (!node.expandable) files.push(node.detail?.path ?? node.label);
  else walk(node, 0);
  return { nodes, files };
}

const INCIDENT_PATTERNS = [
  "Retry storm during partner degradation",
  "Auth token expiry cascade",
  "Cache stampede after deploy",
  "Schema drift on a shared contract",
  "Config rollout with no kill switch",
];

function incidentsOf(node: GraphNode, snapshot?: RepositorySnapshot) {
  if (snapshot) {
    const nodePath = node.detail?.path;
    return (snapshot.issues ?? [])
      .filter((issue) => {
        const state = typeof issue["state"] === "string" ? issue["state"] : "";
        if (state.toLowerCase() !== "closed") return false;
        if (!nodePath) return true;
        const body = typeof issue["body"] === "string" ? issue["body"] : "";
        const title = typeof issue["title"] === "string" ? issue["title"] : "";
        return `${title} ${body}`.toLowerCase().includes(nodePath.toLowerCase());
      })
      .slice(0, 8)
      .map((issue, index) => ({
        id: String(issue["id"] ?? issue["number"] ?? `github-issue-${index}`),
        pattern: String(issue["title"] ?? "Closed GitHub issue"),
        when: String(issue["closed_at"] ?? issue["updated_at"] ?? "date unavailable"),
        minutes: undefined,
      }));
  }
  // No snapshot means no real incidents. Never invent them.
  return [];
}

/* ---------------- role voice ---------------- */

type Voice = "technical" | "executive" | "guided";

function voiceOf(role: RoleDef): Voice {
  const id = role.id as string;
  if (id === "owner") return "executive";
  if (id === "viewer") return "guided";
  return "technical";
}

const VOICE_LABEL: Record<Voice, string> = {
  technical: "Engineering mentor",
  executive: "Business mentor",
  guided: "Guided tour",
};

/* ---------------- issues ---------------- */

interface Tracker {
  id: string;
  title: string;
  count: string;
  tone: string;
  headline: string;
  detail: string[];
  evidence: Evidence[];
}

function trackersFor(
  voice: Voice,
  node: GraphNode,
  kids: GraphNode[],
  issues: (IssueLike & { severity: string })[],
  resolvedIds: string[],
  repositorySnapshot?: RepositorySnapshot,
): Tracker[] {
  const b = node.blast;
  const { nodes, files } = evidenceSources(node, kids);
  const incidents = incidentsOf(node, repositorySnapshot);
  const open = issues.filter((i) => !resolvedIds.includes(i.id));
  const nodeEv: Evidence[] = nodes.map((n) => ({ kind: "node", label: n.label, node: n }));
  const fileEv: Evidence[] = files.map((f) => ({ kind: "file", label: f }));

  return [
    {
      id: "problems",
      title: "Open issues",
      count: `${open.length}`,
      tone: open.length ? "var(--primary)" : "var(--node-file)",
      // The card used to repeat the first issue in the headline, again in
      // the detail list, and again in the clickable list below — three
      // copies of one row. Only the clickable list renders it now.
      headline: open.length ? `${open.length} open issue(s)` : "Nothing open in this area.",
      detail: [],
      evidence: [...nodeEv, ...fileEv.slice(0, 2)],
    },
    {
      id: "blast",
      title: "What this touches",
      count: b.level,
      tone: sevTone[b.level === "Moderate" ? "Medium" : b.level] ?? "var(--node-module)",
      headline:
        voice === "executive"
          ? `A change here reaches ${b.services.toLocaleString()} services across ${b.teams} team${b.teams > 1 ? "s" : ""}.`
          : `${b.services} services · ${b.modules} modules · ${b.files} files · ${b.teams} teams.`,
      detail: [
        `Upstream: ${node.dependencies.slice(0, 4).join(", ") || "none tracked"}`,
        `Downstream: ${node.dependents.slice(0, 4).join(", ") || "none tracked"}`,
      ],
      evidence: [
        { kind: "metric", label: `${b.services} services` },
        { kind: "metric", label: `${b.teams} teams` },
        ...nodeEv.slice(0, 2),
      ],
    },
    {
      id: "incidents",
      title: "Closed issues here",
      count: `${incidents.length}`,
      tone: "var(--node-service)",
      headline: incidents.length
        ? `${incidents.length} closed issue${incidents.length === 1 ? "" : "s"} recorded on this path.`
        : "No closed issues recorded here.",
      detail: incidents.map((i) => `${i.pattern} · ${i.when}`),
      evidence: [
        ...incidents.map((i) => ({ kind: "incident" as const, label: `${i.pattern} (${i.when})` })),
        ...nodeEv.slice(0, 1),
      ],
    },
    {
      id: "ownership",
      title: "People involved",
      count: `${node.owners.length}`,
      tone: "var(--node-domain)",
      // Ownership only. A security count belongs to the issue list, not to a
      // card that claims to be about people.
      headline: node.owners.length
        ? `Accountable: ${node.owners.join(" and ")}.`
        : "No owner recorded for this area.",
      detail: [`Owners: ${node.owners.join(", ") || "none recorded"}`],
      evidence: [
        ...node.owners.map((o) => ({ kind: "metric" as const, label: o })),
        ...nodeEv.slice(0, 2),
      ],
    },
  ];
}

/* ---------------- evidence strip ---------------- */

function EvidenceStrip({
  items,
  onOpen,
  label = "Source evidence",
}: {
  items: Evidence[];
  onOpen: (n: GraphNode) => void;
  label?: string;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2.5">
      <div className="text-muted-foreground text-[9px] tracking-normal">{label}</div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {items.map((e, i) => {
          const inner = (
            <>
              <span
                className="size-1 shrink-0 rounded-full"
                style={{ background: EV_TONE[e.kind] }}
              />
              <span className="truncate">{e.label}</span>
            </>
          );
          return e.node ? (
            <button
              key={`${e.label}-${i}`}
              onClick={() => onOpen(e.node!)}
              title={`${e.kind} · click to open in graph`}
              className="border-border bg-surface-2 hover:bg-secondary flex max-w-[150px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] transition-colors"
            >
              {inner}
            </button>
          ) : (
            <span
              key={`${e.label}-${i}`}
              title={e.kind}
              className="border-border bg-surface flex max-w-[150px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]"
            >
              {inner}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- panel ---------------- */

/**
 * The depth block shared by the "Open issues" card and the Fix queue.
 * One rendering, so the top card and the list below can never disagree.
 */
function IssueDepthBlock({
  issue,
  depth,
  expanded,
  onToggle,
  onOpenDeep,
  onJumpToPath,
  action,
}: {
  issue: { id: string; title: string };
  depth: IssueDepthWire;
  expanded: boolean;
  onToggle: () => void;
  onOpenDeep: () => void;
  /** Jump the graph to a file path (click-to-code). Absent where no graph
   *  navigation exists — paths then render as plain text, never fake links. */
  onJumpToPath?: (path: string) => void;
  /** Real stored actions only — never generic advice. */
  action?: React.ReactNode;
}) {
  const PathLink = ({ path }: { path: string }) =>
    onJumpToPath ? (
      <button
        type="button"
        onClick={() => onJumpToPath(path)}
        title={`Open ${path} in the graph`}
        className="text-primary font-mono text-[10px] break-all hover:underline"
      >
        {path}
      </button>
    ) : (
      <span className="font-mono text-[10px] break-all">{path}</span>
    );
  const pathList = (paths: string[]) =>
    paths.map((path, index) => (
      <span key={path}>
        {index > 0 ? ", " : ""}
        <PathLink path={path} />
      </span>
    ));
  const chips: string[] = [];
  for (const layer of new Set(
    depth.architecture.map((a) => a.layer).filter((l): l is string => Boolean(l)),
  ))
    chips.push(`layer: ${layer}`);
  if (depth.legacy.firstSeen)
    chips.push(`since ${new Date(depth.legacy.firstSeen).toLocaleDateString()}`);
  if (depth.legacy.commitsTouching > 0)
    chips.push(`${depth.legacy.commitsTouching} commit(s) touching`);
  if (depth.failure.recurrences > 0) chips.push(`failed before ×${depth.failure.recurrences}`);
  if (depth.dependencies.cycles.length)
    chips.push(`${depth.dependencies.cycles.length} import cycle(s)`);
  if (depth.dependencies.transitive.length)
    chips.push(`${depth.dependencies.transitive.length} hop-2 importer(s)`);
  return (
    <div className="border-border/70 mt-2 overflow-hidden rounded-lg border">
      <motion.button
        type="button"
        data-motion-tactile=""
        whileTap={{ scale: 0.99 }}
        transition={SPRING_TACTILE}
        onClick={onToggle}
        className="bg-background/40 flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[10px] font-semibold outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
        aria-expanded={expanded}
      >
        <span className="text-primary">Where · why · dependencies · impact</span>
        <span className="text-muted-foreground ml-auto font-normal">
          {depth.areas.length} area(s) · {depth.dependencies.count} importer(s)
        </span>
        <ChevronDown
          className={cn(
            "text-muted-foreground size-3 transition-transform",
            expanded && "rotate-180",
          )}
        />
      </motion.button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="depth-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING_SHEET}
            className="overflow-hidden"
          >
            <div className="space-y-2.5 border-t border-border/70 px-2.5 py-2.5">
              {chips.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {chips.map((chip) => (
                    <span
                      key={chip}
                      className="border-border bg-surface-2 text-muted-foreground rounded-full border px-2 py-0.5 font-mono text-[9px]"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  Where the problem is — click a file to open it in the graph
                </p>
                {depth.areas.length ? (
                  depth.areas.map((area) => (
                    <p key={area.area} className="mt-0.5 text-[10px]">
                      <span className="text-muted-foreground font-mono">{area.area}</span> ·{" "}
                      {pathList(area.files)}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground mt-0.5 text-[10px]">{issue.title}</p>
                )}
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  What the issue is · where it fails
                </p>
                <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                  {depth.failure.evidence}
                </p>
                {depth.failure.paths.length > 0 && (
                  <p className="mt-1 text-[10px]">
                    <span className="text-muted-foreground">Failing paths: </span>
                    {pathList(depth.failure.paths)}
                  </p>
                )}
                {depth.failure.incidents.length > 0 && (
                  <p className="text-primary mt-0.5 text-[10px]">
                    Failed before ×{depth.failure.recurrences}:{" "}
                    {depth.failure.incidents.slice(0, 3).join(" · ")}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  How it became an issue · recent changes to these files
                </p>
                {depth.history.length ? (
                  <ul className="mt-0.5 space-y-0.5">
                    {depth.history.map((commit) => (
                      <li key={commit.sha} className="text-[10px] leading-relaxed">
                        {commit.url ? (
                          <a
                            href={commit.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary font-mono hover:underline"
                          >
                            {commit.sha.slice(0, 7)}
                          </a>
                        ) : (
                          <span className="font-mono">{commit.sha.slice(0, 7)}</span>
                        )}{" "}
                        <span>{commit.message}</span>{" "}
                        <span className="text-muted-foreground">
                          · {new Date(commit.date).toLocaleDateString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    No commits touching these files in the stored history.
                  </p>
                )}
                {depth.pullRequests.length > 0 && (
                  <div className="mt-1.5">
                    <p className="text-muted-foreground text-[10px]">
                      Pull requests that touched these files:
                    </p>
                    <ul className="mt-0.5 space-y-0.5">
                      {depth.pullRequests.map((pr) => (
                        <li key={pr.number} className="text-[10px] leading-relaxed">
                          {pr.url ? (
                            <a
                              href={pr.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary font-mono hover:underline"
                            >
                              #{pr.number}
                            </a>
                          ) : (
                            <span className="font-mono">#{pr.number}</span>
                          )}{" "}
                          <span>{pr.title}</span>{" "}
                          <span className="text-muted-foreground">
                            · {pr.state}
                            {pr.mergedAt
                              ? ` · merged ${new Date(pr.mergedAt).toLocaleDateString()}`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  Legacy · age, churn, co-change
                </p>
                {depth.legacy.commitsTouching > 0 || depth.legacy.firstSeen ? (
                  <div className="mt-0.5 space-y-0.5 text-[10px]">
                    {depth.legacy.firstSeen && (
                      <p>
                        <span className="text-muted-foreground">
                          First seen in stored history:{" "}
                        </span>
                        {new Date(depth.legacy.firstSeen).toLocaleDateString()}
                      </p>
                    )}
                    <p>
                      <span className="text-muted-foreground">Commits touching these files: </span>
                      {depth.legacy.commitsTouching}
                    </p>
                    {depth.legacy.coChanged.length > 0 && (
                      <p>
                        <span className="text-muted-foreground">
                          Always changes with (≥2 shared commits):{" "}
                        </span>
                        {depth.legacy.coChanged.map((entry, index) => (
                          <span key={entry.path}>
                            {index > 0 ? ", " : ""}
                            <PathLink path={entry.path} />{" "}
                            <span className="text-muted-foreground">×{entry.count}</span>
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    No stored history for these files.
                  </p>
                )}
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  Architecture · dependencies
                </p>
                {depth.architecture.some((a) => a.layer) && (
                  <div className="mt-0.5 space-y-0.5">
                    {depth.architecture.map((entry) => (
                      <p key={entry.path} className="text-[10px]">
                        <PathLink path={entry.path} />{" "}
                        <span className="text-muted-foreground">
                          · layer {entry.layer ?? "unknown"}
                        </span>
                      </p>
                    ))}
                  </div>
                )}
                {depth.dependencies.direct.length ? (
                  depth.dependencies.direct.map((edge, index) => (
                    <p key={index} className="mt-0.5 text-[10px]">
                      <PathLink path={edge.path} />
                      <span className="text-muted-foreground font-mono">
                        {edge.line ? `:${edge.line}` : ""} · {edge.role}
                      </span>
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    No stored importers for this file.
                  </p>
                )}
                {depth.dependencies.transitive.length > 0 && (
                  <p className="mt-1 text-[10px] leading-relaxed">
                    <span className="text-muted-foreground">One more hop out: </span>
                    {depth.dependencies.transitive.map((entry, index) => (
                      <span key={entry.path}>
                        {index > 0 ? ", " : ""}
                        <PathLink path={entry.path} />{" "}
                        <span className="text-muted-foreground">
                          (via <PathLink path={entry.via} />)
                        </span>
                      </span>
                    ))}
                  </p>
                )}
                {depth.dependencies.cycles.length > 0 && (
                  <div className="mt-1 space-y-0.5">
                    {depth.dependencies.cycles.slice(0, 3).map((cycle, cycleIndex) => (
                      <p key={cycleIndex} className="text-[10px] leading-relaxed">
                        <span className="text-muted-foreground">Import cycle: </span>
                        {cycle.map((path, pathIndex) => (
                          <span key={path}>
                            {pathIndex > 0 ? " → " : ""}
                            <PathLink path={path} />
                          </span>
                        ))}
                      </p>
                    ))}
                  </div>
                )}
                {(depth.dependencies.tests.length > 0 ||
                  depth.dependencies.services.length > 0 ||
                  depth.dependencies.entrypoints.length > 0) && (
                  <div className="mt-1 space-y-0.5 text-[10px]">
                    {depth.dependencies.entrypoints.length > 0 && (
                      <p>
                        <span className="text-muted-foreground">Entrypoints: </span>
                        {pathList(depth.dependencies.entrypoints)}
                      </p>
                    )}
                    {depth.dependencies.tests.length > 0 && (
                      <p>
                        <span className="text-muted-foreground">Tests: </span>
                        {pathList(depth.dependencies.tests)}
                      </p>
                    )}
                    {depth.dependencies.services.length > 0 && (
                      <p className="text-muted-foreground">
                        {depth.dependencies.services.length} service(s):{" "}
                        {depth.dependencies.services.join(", ")}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  The logic of the impact
                </p>
                <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                  {depth.logic}
                </p>
              </div>
              <div>
                <p className="text-[9px] font-semibold tracking-wide uppercase">
                  Impact on the codebase · the organization
                </p>
                <p className="text-muted-foreground mt-0.5 text-[10px]">
                  {depth.status.level} blast · {depth.status.services} service(s) ·{" "}
                  {depth.status.teams} team(s)
                </p>
                {depth.organization.repositories.length ? (
                  depth.organization.repositories.slice(0, 4).map((repo) => (
                    <p key={repo.repository} className="text-muted-foreground mt-0.5 text-[10px]">
                      {repo.repository} · {repo.importers.length} importer(s)
                      {repo.services.length ? ` · ${repo.services.join(", ")}` : ""}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    No other team repository imports this code in the stored analyses.
                  </p>
                )}
              </div>
              {action && <div className="border-t border-border/70 pt-2">{action}</div>}
              <motion.button
                type="button"
                data-motion-tactile=""
                whileTap={{ scale: 0.97 }}
                transition={SPRING_TACTILE}
                onClick={onOpenDeep}
                className="text-primary inline-flex cursor-pointer items-center gap-1 text-[10px] hover:underline"
              >
                Open full detail page <ChevronRight className="size-3" />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------------- Rust issue-engine tab lists ---------------- */

/* One motion vocabulary for the whole panel: cards land with SPRING_BOUNCY,
   rows follow in a tight stagger, tab panels travel on SPRING_SHEET.
   MotionConfig reducedMotion="user" (brief tab root) collapses transforms
   for people who ask their OS for less motion. */
const listStagger: Variants = {
  hidden: {},
  // No stagger: these lists run to ~190 findings, and an unbounded
  // per-child delay made the last cards appear ~10s after switching
  // tabs ("taking too long to go from one type to another"). Cards now
  // arrive together; per-row animations below cap their own delays.
  show: { transition: { staggerChildren: 0, delayChildren: 0 } },
};

const cardIn: Variants = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: SPRING_BOUNCY },
  exit: { opacity: 0, y: -6, transition: { ...SPRING_TACTILE, duration: 0.14 } },
};

const rowIn: Variants = {
  hidden: { opacity: 0, x: -8 },
  show: { opacity: 1, x: 0, transition: SPRING_BOUNCY },
};

const tabPanelVariants: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: 26 * dir, scale: 0.995 }),
  center: { opacity: 1, x: 0, scale: 1, transition: SPRING_SHEET },
  exit: (dir: number) => ({
    opacity: 0,
    x: -18 * dir,
    transition: { ...SPRING_TACTILE, duration: 0.15 },
  }),
};

function TabEmpty({ children }: { children: React.ReactNode }) {
  return (
    <motion.p
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING_BOUNCY}
      className="text-muted-foreground border-border bg-surface rounded-lg border border-dashed px-3 py-3 text-[11px] leading-relaxed"
    >
      {children}
    </motion.p>
  );
}

function SeverityBadge({ severity }: { severity: string }) {
  const color =
    severity === "Critical"
      ? "var(--break)"
      : severity === "High"
        ? "var(--node-capability)"
        : severity === "Medium"
          ? "var(--attention)"
          : "var(--node-file)";
  return (
    <motion.span
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={SPRING_BOUNCY}
      className="border-border bg-surface-2 shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold"
      style={{ color }}
    >
      {severity}
    </motion.span>
  );
}

/** A file path that opens that code in the graph when a jump callback exists. */
function IssuePathButton({
  path,
  onJumpToPath,
  title,
}: {
  path: string;
  onJumpToPath?: ((path: string) => void) | undefined;
  title?: string;
}) {
  if (!onJumpToPath)
    return (
      <span className="min-w-0 flex-1 truncate font-mono text-[10px]" title={title ?? path}>
        {path}
      </span>
    );
  return (
    <button
      type="button"
      onClick={() => onJumpToPath(path)}
      className="text-primary min-w-0 flex-1 cursor-pointer truncate text-left font-mono text-[10px] hover:underline"
      title={title ?? `Open ${path} in the graph`}
    >
      {path}
    </button>
  );
}

const SYSTEM_GROUP_HEADER_CLASS =
  "text-muted-foreground pt-1 font-mono text-[9px] font-semibold tracking-wider uppercase";

/** Unified inline detail view for a clicked issue — same for every tab. */
type SelectedIssueView = {
  tab: "open" | "blast" | "drift" | "ready" | "blocked";
  title: string;
  number?: string | undefined;
  severity?: string | undefined;
  evidence?: string | undefined;
  url?: string | undefined;
  files: string[];
  facts: string[];
  /** The classify id, so the Rust-computed depth for this issue can be shown. */
  issueId?: string | undefined;
  /** Blast risk only: the file that changed, and the files that could break. */
  blastOrigin?: string | undefined;
  blastAffected?: Array<{ filePath: string; hopDistance: number; breakageReason: string }> | undefined;
};

/** One plain card in the inline issue detail (same shape as the workspace page). */
function IssueCard({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof ShieldAlert;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border bg-card/50 rounded-xl border p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4" /> {title}
      </h3>
      <div className="text-muted-foreground mt-2 space-y-2 text-[11px] leading-relaxed">
        {children}
      </div>
    </section>
  );
}

function issueNumberOf(id: string, url?: string): string | undefined {
  const fromUrl = (url ?? "").match(/\/(?:issues|pull)\/(\d+)/)?.[1];
  if (fromUrl) return fromUrl;
  // Only a purely numeric id is a GitHub number — classify ids like
  // "blast-1" must never be mistaken for issue #1.
  return /^\d+$/.test(id ?? "") ? id : undefined;
}

function blastIssueView(issue: IntelligenceIssue): SelectedIssueView {
  const blast = issue.blast;
  const direct = blast ? blast.affectedNodes.filter((n) => n.hopDistance === 1).length : 0;
  return {
    tab: "blast",
    title: blast ? `${blast.originSymbol} — blast risk` : issue.title,
    number: issueNumberOf(issue.id),
    severity: issue.severity,
    evidence: issue.evidence,
    issueId: issue.id,
    blastOrigin: blast?.originFile,
    blastAffected: blast
      ? blast.affectedNodes.map((n) => ({
          filePath: n.filePath,
          hopDistance: n.hopDistance,
          breakageReason: n.breakageReason,
        }))
      : undefined,
    files: blast ? [blast.originFile, ...blast.affectedNodes.map((n) => n.filePath)] : [],
    facts: blast
      ? [
          `Changed symbol ${blast.originSymbol} in ${blast.originFile} (${blast.changeType.replace(/_/g, " ")})${blast.originCommit ? ` · commit ${blast.originCommit.slice(0, 7)}` : ""}`,
          `${blast.totalImpactedFiles} file(s) use it and could break when it changes${direct ? ` — ${direct} of them use it directly` : ""}.`,
          ...blast.affectedNodes
            .slice(0, 8)
            .map(
              (n) =>
                `${n.filePath} — ${n.hopDistance === 1 ? "uses it directly" : `connected through ${n.hopDistance} steps`} · ${n.breakageReason}`,
            ),
        ]
      : [],
  };
}

function driftIssueView(issue: IntelligenceIssue): SelectedIssueView {
  const drift = issue.drift;
  return {
    tab: "drift",
    title: drift ? humanDriftType(drift.driftType) : issue.title,
    number: issueNumberOf(issue.id),
    severity: issue.severity,
    evidence: drift?.detail ?? issue.evidence,
    issueId: issue.id,
    files: drift ? [drift.file] : [],
    facts: drift
      ? [
          drift.baselineValue !== undefined
            ? `Was ${drift.baselineValue}, now ${drift.currentValue} — rule ${drift.violatedRuleId}.`
            : `Rule broken: ${drift.violatedRuleId}.`,
          drift.detail,
          ...(drift.bisectFirstBadCommit
            ? [`First went wrong in commit ${drift.bisectFirstBadCommit.slice(0, 7)}`]
            : []),
        ]
      : [],
  };
}

function readyIssueView(issue: IntelligenceIssue, blocked: boolean): SelectedIssueView {
  const proof = issue.resolution?.verificationProof;
  const blocker = issue.resolution?.blocker;
  const gate = (label: string, passed?: boolean) => `${passed ? "✓" : "✗"} ${label}`;
  return {
    tab: blocked ? "blocked" : "ready",
    title: issue.title,
    number: issueNumberOf(issue.id),
    severity: issue.severity,
    evidence: issue.evidence,
    issueId: issue.id,
    files: issue.file ? [issue.file] : [],
    facts: blocked
      ? blocker
        ? [
            `Blocked: ${blocker.blockerType.replace(/_/g, " ")} — ${blocker.summary}`,
            ...blocker.options.map((o) => `${o.label} — ${o.impactSummary}`),
            ...(blocker.downstreamImpactedFiles > 0
              ? [`${blocker.downstreamImpactedFiles} file(s) downstream could be affected`]
              : []),
          ]
        : []
      : proof
        ? [
            "Why it's ready: a fix passed all four checks, so it can be merged after review.",
            gate("Build passes", proof.typecheckOrBuildPassed),
            gate("Tests pass", proof.testsPassed),
            gate("Nothing downstream breaks", proof.downstreamBlastClear),
            gate("No new problems", proof.zeroNewDrift),
          ]
        : [],
  };
}

function systemGroupedRows<T>(
  issues: T[],
  grouped: boolean,
  toInput: (issue: T) => IssueGroupInput,
): Array<{ kind: "header"; label: string; count: number } | { kind: "issue"; issue: T }> {
  if (!grouped) return issues.map((issue) => ({ kind: "issue" as const, issue }));
  return groupIssuesBySystem(issues, toInput).flatMap((g) => [
    { kind: "header" as const, label: g.label, count: g.issues.length },
    ...g.issues.map((issue) => ({ kind: "issue" as const, issue })),
  ]);
}

function BlastRiskList({
  data,
  onOpenIssue,
  grouped = false,
}: {
  data: ClassifyResponse;
  onOpenIssue?: ((issue: IntelligenceIssue) => void) | undefined;
  grouped?: boolean;
}) {
  const rows = systemGroupedRows(data.blastRisk, grouped, (issue) => ({
    title: issue.title,
    touchedPaths: issue.blast
      ? [issue.blast.originFile, ...issue.blast.affectedNodes.map((n) => n.filePath)]
      : issue.file
        ? [issue.file]
        : [],
    haystack: [issue.category ?? "", issue.evidence ?? "", issue.blast?.changeType ?? ""],
  }));
  if (!data.blastRisk.length)
    return (
      <TabEmpty>
        Nothing at risk here — no other file depends on the changed code in this area.
      </TabEmpty>
    );
  return (
    <motion.div variants={listStagger} initial="hidden" animate="show" className="space-y-2">
      <p className="text-muted-foreground font-mono text-[9px]">
        {data.blastRisk.length} finding(s) — click one to open it here · every file that could
        break is listed
      </p>
      {rows.map((row) => {
        if (row.kind === "header")
          return (
            <div key={`gh-${row.label}`} className={SYSTEM_GROUP_HEADER_CLASS}>
              {row.label} · {row.count}
            </div>
          );
        const issue = row.issue;
        const report = issue.blast;
        if (!report) return null;
        const directCount = report.affectedNodes.filter((n) => n.hopDistance === 1).length;
        return (
          <motion.div
            key={issue.id}
            variants={cardIn}
            whileHover={{ y: -1 }}
            transition={SPRING_TACTILE}
            onClick={() => onOpenIssue?.(issue)}
            className="border-border bg-surface hover:border-primary/30 cursor-pointer rounded-lg border px-3 py-2.5 transition-colors"
            title="Open this finding here, with its dependencies"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenIssue?.(issue);
                }}
                className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:underline"
                title="Open this finding here, with its dependencies"
              >
                {report.originSymbol}
              </button>
              <SeverityBadge severity={issue.severity} />
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1">
              <IssuePathButton path={report.originFile} title={report.originFile} />
              <span className="text-muted-foreground shrink-0 font-mono text-[10px]">
                · {report.changeType.replace(/_/g, " ")}
                {report.originCommit ? ` · ${report.originCommit.slice(0, 7)}` : ""}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed">{issue.title}</p>
            <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
              <span className="font-semibold text-foreground">Why we flagged it: </span>
              {issue.evidence}
            </p>
            <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
              <span className="font-semibold text-foreground">What could break: </span>
              {report.totalImpactedFiles} file(s) use this code
              {directCount > 0 ? ` — ${directCount} of them use it directly` : ""} and could break
              when it changes. Click to see it with its dependencies:
            </p>
            <ul className="mt-1 space-y-1">
              {report.affectedNodes.map((node) => (
                <li
                  key={`${node.filePath}-${node.hopDistance}`}
                  className="flex items-center gap-1.5"
                >
                  <span
                    className={cn(
                      "shrink-0 rounded px-1 py-px font-mono text-[9px] font-semibold",
                      node.hopDistance === 1
                        ? "bg-primary/15 text-primary"
                        : "bg-surface-2 text-muted-foreground",
                    )}
                  >
                    {node.hopDistance === 1 ? "direct" : `${node.hopDistance} steps`}
                  </span>
                  <IssuePathButton path={node.filePath} title={node.breakageReason} />
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-muted-foreground font-mono text-[9px]">
                      {Math.round(node.confidence * 100)}%
                    </span>
                    <span className="bg-surface-2 block h-1 w-10 overflow-hidden rounded-full">
                      <span
                        style={{ width: `${Math.round(node.confidence * 100)}%` }}
                        className={cn(
                          "block h-full rounded-full",
                          node.hopDistance === 1 ? "bg-primary" : "bg-primary/50",
                        )}
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </motion.div>
        );
      })}
    </motion.div>
  );
}

function humanDriftType(driftType: string) {
  return driftType
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

function SilentDriftList({
  data,
  onOpenIssue,
  grouped = false,
}: {
  data: ClassifyResponse;
  onOpenIssue?: ((issue: IntelligenceIssue) => void) | undefined;
  grouped?: boolean;
}) {
  const rows = systemGroupedRows(data.silentDrift, grouped, (issue) => ({
    title: issue.title,
    touchedPaths: issue.drift?.file ? [issue.drift.file] : issue.file ? [issue.file] : [],
    haystack: [
      issue.category ?? "",
      issue.evidence ?? "",
      issue.drift?.driftType ?? "",
      issue.drift?.violatedRuleId ?? "",
    ],
  }));
  if (!data.silentDrift.length)
    return (
      <TabEmpty>No silent drift found — nothing is quietly getting worse in this area.</TabEmpty>
    );
  return (
    <motion.div variants={listStagger} initial="hidden" animate="show" className="space-y-2">
      <p className="text-muted-foreground font-mono text-[9px]">
        {data.silentDrift.length} finding(s) — click one to open it here
      </p>
      {rows.map((row) => {
        if (row.kind === "header")
          return (
            <div key={`gh-${row.label}`} className={SYSTEM_GROUP_HEADER_CLASS}>
              {row.label} · {row.count}
            </div>
          );
        const issue = row.issue;
        const drift = issue.drift;
        if (!drift) return null;
        return (
          <motion.div
            key={issue.id}
            variants={cardIn}
            whileHover={{ y: -1 }}
            transition={SPRING_TACTILE}
            onClick={() => onOpenIssue?.(issue)}
            className="border-border bg-surface hover:border-[var(--attention)]/40 cursor-pointer rounded-lg border px-3 py-2.5 transition-colors"
            title="Open this finding here, with its dependencies"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenIssue?.(issue);
                }}
                className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:underline"
                title="Open this finding here, with its dependencies"
              >
                {humanDriftType(drift.driftType)}
              </button>
              <SeverityBadge severity={issue.severity} />
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1">
              <IssuePathButton path={drift.file} />
              <span className="text-muted-foreground shrink-0 font-mono text-[10px]">
                · rule {drift.violatedRuleId}
                {drift.baselineValue !== undefined
                  ? ` · was ${drift.baselineValue}, now ${drift.currentValue}`
                  : ""}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed">{drift.detail}</p>
            <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
              <span className="font-semibold text-foreground">What we measured: </span>
              {drift.baselineValue !== undefined
                ? `Was ${drift.baselineValue}, now ${drift.currentValue} — measured against what we stored before, not guessed. Nothing has crashed yet, but this is where future problems grow. Click to see it with its dependencies.`
                : `Nothing has crashed yet, but this is slowly getting worse underneath working code. Click to see it with its dependencies.`}
            </p>
          </motion.div>
        );
      })}
    </motion.div>
  );
}

function ReadyBlockedList({
  data,
  onOpenIssue,
  grouped = false,
}: {
  data: ClassifyResponse;
  onOpenIssue?: ((issue: IntelligenceIssue, blocked: boolean) => void) | undefined;
  grouped?: boolean;
}) {
  const toInput = (issue: ClassifyResponse["ready"][number]): IssueGroupInput => ({
    title: issue.title,
    touchedPaths: issue.file ? [issue.file] : [],
    haystack: [
      issue.category ?? "",
      issue.evidence ?? "",
      issue.resolution?.blocker?.blockerType ?? "",
    ],
  });
  const readyRows = systemGroupedRows(data.ready, grouped, toInput);
  const blockedRows = systemGroupedRows(data.blocked, grouped, toInput);
  const gateRows = (proof: VerificationProof | undefined) => {
    if (!proof) return [];
    return [
      ["Build passes", proof.typecheckOrBuildPassed],
      ["Tests pass", proof.testsPassed],
      ["Nothing downstream breaks", proof.downstreamBlastClear],
      ["No new problems", proof.zeroNewDrift],
    ] as const;
  };
  return (
    <motion.div variants={listStagger} initial="hidden" animate="show" className="space-y-4">
      <section className="space-y-2">
        <h3 className="text-[10px] font-semibold tracking-normal text-emerald-500">
          Ready · {data.ready.length}
        </h3>
        {data.ready.length ? (
          readyRows.map((row) => {
            if (row.kind === "header")
              return (
                <div key={`gh-ready-${row.label}`} className={SYSTEM_GROUP_HEADER_CLASS}>
                  {row.label} · {row.count}
                </div>
              );
            const issue = row.issue;
            return (
            <motion.div
              key={issue.id}
              variants={cardIn}
              whileHover={{ y: -1 }}
              transition={SPRING_TACTILE}
              onClick={() => onOpenIssue?.(issue, false)}
              className="border-emerald-500/30 bg-surface hover:border-emerald-500/50 cursor-pointer rounded-lg border px-3 py-2.5 transition-colors"
              title="Open this issue here, with its dependencies"
            >
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenIssue?.(issue, false);
                }}
                className="text-left text-[12px] font-medium hover:underline"
                title="Open this issue here, with its dependencies"
              >
                {issue.title}
              </button>
              <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
                <span className="font-semibold text-foreground">Why it's ready: </span>
                a fix passed all four checks below, so it can be merged after review.
              </p>
              {issue.file && (
                <div className="mt-1 flex min-w-0 items-center gap-1">
                  <span className="text-muted-foreground shrink-0 text-[10px]">Code:</span>
                  <IssuePathButton path={issue.file} />
                </div>
              )}
              <ul className="mt-1.5 space-y-0.5">
                {gateRows(issue.resolution?.verificationProof).map(([label, passed], gateIndex) => (
                  <motion.li
                    key={label}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ ...SPRING_BOUNCY, delay: 0.15 + 0.09 * gateIndex }}
                    className="flex items-center gap-1.5 text-[10px]"
                  >
                    <motion.span
                      initial={{ scale: 0, rotate: -30 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ ...SPRING_BOUNCY, delay: 0.15 + 0.09 * gateIndex }}
                      className="inline-flex shrink-0"
                    >
                      {passed ? (
                        <CheckCircle2 className="size-3 text-emerald-500" />
                      ) : (
                        <CircleAlert className="size-3 text-rose-400" />
                      )}
                    </motion.span>
                    <span className={passed ? "" : "text-muted-foreground"}>{label}</span>
                  </motion.li>
                ))}
              </ul>
              {issue.resolution?.verifiedPatchDiff && (
                <details className="mt-2" onClick={(event) => event.stopPropagation()}>
                  <summary className="text-primary cursor-pointer text-[10px] hover:underline">
                    Verified patch (1-click merge)
                  </summary>
                  <pre className="bg-background/60 mt-1 max-h-48 overflow-auto rounded border border-border p-2 font-mono text-[9px] leading-relaxed">
                    {issue.resolution.verifiedPatchDiff}
                  </pre>
                </details>
              )}
            </motion.div>
            );
          })
        ) : (
          <TabEmpty>Nothing ready yet — no fix has passed all four checks.</TabEmpty>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-[10px] font-semibold tracking-normal text-rose-400">
          Blocked · {data.blocked.length}
        </h3>
        {data.blocked.length ? (
          blockedRows.map((row) => {
            if (row.kind === "header")
              return (
                <div key={`gh-blocked-${row.label}`} className={SYSTEM_GROUP_HEADER_CLASS}>
                  {row.label} · {row.count}
                </div>
              );
            const issue = row.issue;
            const blocker = issue.resolution?.blocker;
            return (
              <motion.div
                key={issue.id}
                variants={cardIn}
                whileHover={{ y: -1 }}
                transition={SPRING_TACTILE}
                onClick={() => onOpenIssue?.(issue, true)}
                className="border-border bg-surface hover:border-rose-400/40 cursor-pointer rounded-lg border px-3 py-2.5 transition-colors"
                title="Open this issue here, with its dependencies"
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenIssue?.(issue, true);
                    }}
                    className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:underline"
                    title="Open this issue here, with its dependencies"
                  >
                    {issue.title}
                  </button>
                  {blocker && (
                    <span className="border-rose-400/30 bg-rose-400/10 text-rose-300 rounded-full border px-2 py-0.5 font-mono text-[9px]">
                      {blocker.blockerType}
                    </span>
                  )}
                </div>
                {blocker && (
                  <>
                    <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                      {blocker.summary}
                    </p>
                    <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
                      <span className="font-semibold text-foreground">Why blocked: </span>
                      {blocker.blockerType.replace(/_/g, " ")} — we can't verify a fix for this
                      yet, so a person needs to decide. Options below.
                    </p>
                    {issue.file && (
                      <div className="mt-1 flex min-w-0 items-center gap-1">
                        <span className="text-muted-foreground shrink-0 text-[10px]">Code:</span>
                        <IssuePathButton path={issue.file} />
                      </div>
                    )}
                    <ul className="mt-1.5 space-y-1">
                      {blocker.options.map((option, optionIndex) => (
                        <motion.li
                          key={option.id}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ ...SPRING_BOUNCY, delay: 0.1 + 0.07 * optionIndex }}
                          className="text-[10px] leading-relaxed"
                        >
                          <span className="font-medium">{option.label}</span>
                          <span className="text-muted-foreground"> — {option.impactSummary}</span>
                        </motion.li>
                      ))}
                    </ul>
                    {blocker.downstreamImpactedFiles > 0 && (
                      <p className="text-muted-foreground mt-1 font-mono text-[9px]">
                        downstream impact: {blocker.downstreamImpactedFiles} file(s)
                      </p>
                    )}
                  </>
                )}
                {!blocker && issue.file && (
                  <div className="mt-1 flex min-w-0 items-center gap-1">
                    <span className="text-muted-foreground shrink-0 text-[10px]">Code:</span>
                    <IssuePathButton path={issue.file} />
                  </div>
                )}
              </motion.div>
            );
          })
        ) : (
          <TabEmpty>Nothing blocked — no decision needed here.</TabEmpty>
        )}
      </section>
    </motion.div>
  );
}

/* ---------------- closed-issue intelligence list ---------------- */

function ClosedList({
  data,
  onJumpToPath,
}: {
  data: ClosedResponseWire;
  onJumpToPath?: ((path: string) => void) | undefined;
}) {
  const chip: Record<ClosedIssueWire["classification"], string> = {
    recurred: "border-rose-400/40 bg-rose-400/10 text-rose-300",
    fix_linked: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    commit_only: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    unlinked: "border-border bg-surface-2 text-muted-foreground",
  };
  const label: Record<ClosedIssueWire["classification"], string> = {
    recurred: "RECURRED",
    fix_linked: "FIX-LINKED",
    commit_only: "COMMIT-ONLY",
    unlinked: "UNLINKED",
  };
  const Path = ({ path }: { path: string }) =>
    onJumpToPath ? (
      <button
        type="button"
        onClick={() => onJumpToPath(path)}
        className="text-primary font-mono text-[10px] break-all hover:underline"
        title={`Open ${path} in the graph`}
      >
        {path}
      </button>
    ) : (
      <span className="font-mono text-[10px] break-all">{path}</span>
    );
  if (!data.dossiers.length)
    return (
      <TabEmpty>
        No closed issues are stored in this repository&apos;s analysis. Nothing is inferred.
      </TabEmpty>
    );
  return (
    <motion.div variants={listStagger} initial="hidden" animate="show" className="space-y-2">
      <p className="text-muted-foreground font-mono text-[9px]">
        {data.dossiers.length} closed issue(s) — click one to see if it ever came back
      </p>
      {data.dossiers.map((dossier) => (
        <motion.div
          key={dossier.id}
          variants={cardIn}
          whileHover={{ y: -1 }}
          transition={SPRING_TACTILE}
          className="border-border bg-surface hover:border-primary/30 space-y-2 rounded-lg border px-3 py-2.5 transition-colors"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
              #{dossier.number} {dossier.title}
            </span>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold",
                chip[dossier.classification],
              )}
            >
              {label[dossier.classification]}
            </span>
          </div>
          <p className="text-muted-foreground text-[10px] leading-relaxed">
            {dossier.classificationReason}
          </p>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              What broke · recorded evidence
            </p>
            <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
              {dossier.failure.evidence || "No body text stored on the issue."}
            </p>
            {dossier.failure.labels.length > 0 && (
              <p className="text-muted-foreground mt-0.5 text-[9px]">
                labels: {dossier.failure.labels.join(", ")}
              </p>
            )}
            {dossier.failure.createdAt && (
              <p className="text-muted-foreground mt-0.5 font-mono text-[9px]">
                opened {new Date(dossier.failure.createdAt).toLocaleDateString()}
                {dossier.failure.closedAt
                  ? ` · closed ${new Date(dossier.failure.closedAt).toLocaleDateString()}`
                  : ""}
              </p>
            )}
            {dossier.failure.rootCauseCandidates.length > 0 && (
              <div className="mt-1">
                <p className="text-muted-foreground text-[9px]">
                  Stored change context (candidate, not proven root cause):
                </p>
                {dossier.failure.rootCauseCandidates.map((candidate) => (
                  <p key={candidate} className="text-muted-foreground font-mono text-[9px]">
                    {candidate}
                  </p>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Fix linkage · commits and PRs
            </p>
            {dossier.fix.linkedPrs.length > 0 ? (
              dossier.fix.linkedPrs.map((pr) => (
                <p key={pr.number} className="mt-0.5 text-[10px]">
                  <a
                    href={pr.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary font-mono hover:underline"
                  >
                    #{pr.number}
                  </a>{" "}
                  <span>{pr.title}</span>{" "}
                  <span className="text-muted-foreground">
                    · {pr.state}
                    {pr.explicitlyCloses
                      ? " · explicitly closes this issue"
                      : " · touched these paths"}
                  </span>
                </p>
              ))
            ) : (
              <p className="text-muted-foreground mt-0.5 text-[10px]">
                No PR references this issue or its paths in the stored history.
              </p>
            )}
            {dossier.fix.touchingCommits.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {dossier.fix.touchingCommits.map((commit) => (
                  <li key={commit.sha} className="text-[10px] leading-relaxed">
                    <span className="font-mono">{commit.sha.slice(0, 7)}</span> {commit.message}{" "}
                    <span className="text-muted-foreground">
                      · {new Date(commit.date).toLocaleDateString()}
                      {commit.afterIssueCreated ? " · after issue opened" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Recurrence · the close did not end the pattern
            </p>
            {dossier.recurrence.total > 0 ? (
              <ul className="mt-0.5 space-y-0.5">
                {[...dossier.recurrence.laterClosed, ...dossier.recurrence.stillOpen].map(
                  (entry) => (
                    <li key={`${entry.kind}-${entry.id}`} className="text-[10px] leading-relaxed">
                      <span className="text-muted-foreground">{entry.kind}: </span>
                      {entry.title}
                      {entry.at ? ` · ${new Date(entry.at).toLocaleDateString()}` : ""}
                    </li>
                  ),
                )}
              </ul>
            ) : (
              <p className="text-muted-foreground mt-0.5 text-[10px]">
                No later closed or currently open issue touches these paths in the stored data.
              </p>
            )}
          </div>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Architecture · affected paths
            </p>
            {dossier.paths.length ? (
              dossier.paths.map((path) => (
                <p key={path} className="mt-0.5 text-[10px]">
                  <Path path={path} />{" "}
                  <span className="text-muted-foreground">
                    · layer {dossier.architecture.find((a) => a.path === path)?.layer ?? "unknown"}
                  </span>
                </p>
              ))
            ) : (
              <p className="text-muted-foreground mt-0.5 text-[10px]">
                No affected file can be matched from the stored issue text.
              </p>
            )}
          </div>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Dependencies · where the next failure reaches
            </p>
            {dossier.dependencies.directImporters.length > 0 && (
              <p className="mt-0.5 text-[10px] leading-relaxed">
                <span className="text-muted-foreground">Direct importers: </span>
                {dossier.dependencies.directImporters.map((path, i) => (
                  <span key={path}>
                    {i > 0 ? ", " : ""}
                    <Path path={path} />
                  </span>
                ))}
              </p>
            )}
            {dossier.dependencies.transitive.length > 0 && (
              <p className="mt-0.5 text-[10px] leading-relaxed">
                <span className="text-muted-foreground">One hop out: </span>
                {dossier.dependencies.transitive.map((edge, i) => (
                  <span key={edge.path}>
                    {i > 0 ? ", " : ""}
                    <Path path={edge.path} />{" "}
                    <span className="text-muted-foreground">
                      via <Path path={edge.via} />
                    </span>
                  </span>
                ))}
              </p>
            )}
            {dossier.dependencies.entrypoints.length > 0 && (
              <p className="mt-0.5 text-[10px] leading-relaxed">
                <span className="text-muted-foreground">Entrypoints: </span>
                {dossier.dependencies.entrypoints.map((path, i) => (
                  <span key={path}>
                    {i > 0 ? ", " : ""}
                    <Path path={path} />
                  </span>
                ))}
              </p>
            )}
            {dossier.dependencies.cycles.length > 0 && (
              <p className="text-muted-foreground mt-0.5 font-mono text-[9px]">
                {dossier.dependencies.cycles.length} import cycle(s) include this code
              </p>
            )}
          </div>

          <div>
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Legacy · age, churn, co-change
            </p>
            <p className="text-muted-foreground mt-0.5 text-[10px]">
              {dossier.legacy.firstSeen
                ? `first seen ${new Date(dossier.legacy.firstSeen).toLocaleDateString()}`
                : "first seen not recorded"}{" "}
              · {dossier.legacy.commitsTouching} commit(s) touching these paths
            </p>
            {dossier.legacy.coChanged.length > 0 && (
              <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                always changes with:{" "}
                {dossier.legacy.coChanged.map((entry, i) => (
                  <span key={entry.path}>
                    {i > 0 ? ", " : ""}
                    <Path path={entry.path} /> ×{entry.count}
                  </span>
                ))}
              </p>
            )}
          </div>

          <div className="border-border bg-background/40 rounded-lg border px-2.5 py-2">
            <p className="text-[9px] font-semibold tracking-wide uppercase">
              Outcome · honest verification
            </p>
            <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
              {dossier.outcome.guardLesson}
            </p>
            <p className="text-muted-foreground mt-0.5 font-mono text-[9px]">
              CI verified: {dossier.outcome.ciVerified ? "yes" : "no"} ·{" "}
              {dossier.outcome.verificationNote}
            </p>
            {dossier.organization.repositories.length > 0 && (
              <p className="text-muted-foreground mt-0.5 text-[10px]">
                {dossier.organization.totalImporters} importer(s) in other team repositories
              </p>
            )}
          </div>
        </motion.div>
      ))}
    </motion.div>
  );
}

/* ---------------- coding-agent runner (Buildspace) ---------------- */

type AgentRunWire = {
  agent: string;
  credentialSource?: string;
  issueId?: string;
  appliedPatch: boolean;
  patchDiff: string;
  outputTail: string;
  proof: VerificationProof;
  gates: Array<{ label: string; passed: boolean; outputTail: string }>;
  blastClear?: boolean;
  driftClear?: boolean;
};

const AGENT_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  qwen: "Qwen Code",
  opencode: "OpenCode",
};

export type AgentId = "claude" | "codex" | "cursor" | "gemini" | "qwen" | "opencode";

const AGENT_IDS: AgentId[] = ["claude", "codex", "cursor", "gemini", "qwen", "opencode"];

/** OpenCode providers Napier offers (env names per models.dev catalog). */
const OPENCODE_PROVIDER_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "opencode-free", label: "OpenCode Free (no key)" },
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI" },
  { id: "google", label: "Google (Gemini)" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "xai", label: "xAI (Grok)" },
  { id: "mistral", label: "Mistral" },
  { id: "moonshotai", label: "Moonshot (Kimi)" },
  { id: "alibaba", label: "Alibaba (Qwen)" },
  { id: "zai", label: "Z.AI (GLM)" },
  { id: "nvidia", label: "NVIDIA (NIM)" },
  { id: "opencode", label: "OpenCode Zen" },
];

/** How a user connects their own paid agent credential, per agent + kind. */
const AGENT_CONNECT_HELP: Record<
  string,
  Record<string, { steps: string; placeholder: string; link: string; linkLabel: string }>
> = {
  claude: {
    subscription: {
      steps:
        "On your own computer run `claude setup-token`, sign in to your Claude subscription (Pro, Max, Ultra, Team or Enterprise) in the browser, then paste the token it prints. Buildspace runs then spend your subscription, not per-token API billing.",
      placeholder: "Paste the token from `claude setup-token`",
      link: "https://code.claude.com/docs/en/authentication",
      linkLabel: "Anthropic auth docs",
    },
    api_key: {
      steps: "Create an API key in the Claude Console. Billed per token to your Anthropic account.",
      placeholder: "sk-ant-…",
      link: "https://console.anthropic.com/settings/keys",
      linkLabel: "Claude Console API keys",
    },
    custom_endpoint: {
      steps:
        "Point Claude Code at your own Anthropic-compatible endpoint with your token — for example a free-tier gateway key (OpenRouter free models and similar). Napier sends only the URL + token to your sandbox; the gateway must speak the Anthropic Messages API.",
      placeholder: "Endpoint token",
      link: "https://openrouter.ai",
      linkLabel: "OpenRouter (free models)",
    },
  },
  codex: {
    subscription: {
      steps:
        "Paste a ChatGPT/Codex access token for trusted automation — or run `codex login` on your own machine and paste the full contents of ~/.codex/auth.json. That sign-in uses your ChatGPT plan inside Buildspace.",
      placeholder: "Codex access token, or the contents of ~/.codex/auth.json",
      link: "https://developers.openai.com/codex/auth",
      linkLabel: "OpenAI Codex auth docs",
    },
    api_key: {
      steps: "Create an API key in the OpenAI Platform. Billed per token to your OpenAI account.",
      placeholder: "sk-…",
      link: "https://platform.openai.com/api-keys",
      linkLabel: "OpenAI API keys",
    },
    free_local: {
      steps:
        "Runs Codex on a local Ollama model on the sandbox machine — no OpenAI key, no payment. The sandbox needs Ollama running with a 128k-context model (Codex requests are ~85k tokens; e.g. create llama3.1:8b-128k with PARAMETER num_ctx 131072). Slower than cloud, fully private.",
      placeholder: "llama3.1:8b",
      link: "https://ollama.com",
      linkLabel: "Get Ollama",
    },
  },
  cursor: {
    api_key: {
      steps:
        "Create a user API key in the Cursor Dashboard. Cursor CLI runs draw on your Cursor plan. (Cursor offers no subscription-token option for headless runs, so Napier does not fake one.)",
      placeholder: "Paste your Cursor API key",
      link: "https://cursor.com/dashboard/api",
      linkLabel: "Cursor Dashboard API keys",
    },
  },
  opencode: {
    api_key: {
      steps:
        "Choose a provider and paste its API key — or pick OpenCode Free: the $0 models (big-pickle, muse-ember-1.1-free, hy4-flash-free, iceman-free and friends) need no key at all and are rate-limited by OpenCode. Subscription tokens cannot be used through OpenCode (Anthropic disallows Claude subscription use via third-party tools).",
      placeholder: "Paste the chosen provider's API key",
      link: "https://opencode.ai/docs/providers/",
      linkLabel: "OpenCode providers",
    },
  },
  gemini: {
    api_key: {
      steps:
        "Create an API key in Google AI Studio (free tier available). Gemini CLI runs headless on this key; a Google-account subscription login is interactive, so Napier does not ask you to paste that.",
      placeholder: "Paste your Gemini API key (AIza…)",
      link: "https://aistudio.google.com/apikey",
      linkLabel: "Google AI Studio API keys",
    },
  },
  qwen: {
    api_key: {
      steps:
        "Create an API key in Alibaba Cloud Model Studio (DashScope). Qwen Code runs headless on this key via its OpenAI-compatible mode; Qwen OAuth/subscription login is interactive, so Napier does not ask you to paste that.",
      placeholder: "Paste your DashScope API key (sk-…)",
      link: "https://dashscope.console.aliyun.com/",
      linkLabel: "Alibaba DashScope console",
    },
  },
};

type AgentConnectionWire = {
  agent: string;
  credentialKind: string;
  last4: string;
  updatedAt: string | null;
};

/**
 * Runs an external coding agent (Claude Code / Codex / Cursor / Gemini / Qwen / OpenCode) inside
 * Napier's native sandbox server against a disposable clone, with this
 * issue's evidence and blast context in the prompt. The returned diff is
 * handed to the orchestrator as a candidate — it becomes Ready only if
 * Napier's four gates actually pass. Nothing here runs in the browser.
 *
 * Users connect their OWN paid credential (Claude subscription token, Codex
 * access token / auth.json, Cursor API key, or an API key) — stored
 * encrypted server-side and forwarded only for their own runs. Without a
 * connection the operator key is used when configured; otherwise the run
 * fails closed naming what is missing.
 */
export type AgentRunHistoryEntry = {
  agent: string;
  issueId?: string;
  appliedPatch: boolean;
  credentialSource?: string;
  gates: Array<{ label: string; passed: boolean }>;
  at: string;
};

function AgentRunnerCard({
  repositoryFullName,
  issues,
  blastSummary,
  onCandidate,
  embedded = false,
  simple = false,
  focusSignal = 0,
  onRunComplete,
  onRunningChange,
  agentValue,
  onAgentChange,
  onOpenNativeClaude,
  onOpenNativeCursor,
}: {
  repositoryFullName: string;
  issues: Array<{ id: string; title: string; file?: string; evidence: string }>;
  blastSummary: string;
  onCandidate: (candidate: CandidateForClassify) => void;
  /** Inside the Buildspace agent panel: no outer card chrome/heading. */
  embedded?: boolean;
  /**
   * Simplicity-first mode (the default Buildspace): calm headline, agent
   * pills instead of a dropdown, provider details collapsed behind one
   * "Connect" click, larger prompt. Everything else stays one click away.
   */
  simple?: boolean;
  /** Increment to move keyboard focus to the prompt (Planner → Agent). */
  focusSignal?: number;
  onRunComplete?: (entry: AgentRunHistoryEntry) => void;
  onRunningChange?: (running: boolean) => void;
  /** Controlled agent selection (parent owns it, e.g. simple Buildspace). */
  agentValue?: AgentId | undefined;
  onAgentChange?: (agent: AgentId) => void;
  /** Opens the native PTY-backed Claude Code workspace (simple mode, Claude pill). */
  onOpenNativeClaude?: (() => void) | undefined;
  /** Opens the native PTY-backed Cursor workspace (simple mode, Cursor pill). */
  onOpenNativeCursor?: (() => void) | undefined;
}) {
  const [internalAgent, setInternalAgent] = useState<AgentId>("claude");
  const agent: AgentId = agentValue ?? internalAgent;
  const setAgent = (next: AgentId) => {
    setInternalAgent(next);
    onAgentChange?.(next);
  };
  const [showConnect, setShowConnect] = useState(false);
  const [issueId, setIssueId] = useState(issues[0]?.id ?? "");
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentRunWire | null>(null);
  const pollRef = useRef<number | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const setRunningBoth = (value: boolean) => {
    setRunning(value);
    onRunningChange?.(value);
  };

  useEffect(() => {
    if (focusSignal > 0) promptRef.current?.focus();
  }, [focusSignal]);

  // The user's own connected agent credentials (status only — Napier never
  // sends a stored credential back to the browser).
  const [connections, setConnections] = useState<AgentConnectionWire[] | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [credentialKind, setCredentialKind] = useState<
    "subscription" | "api_key" | "free_local" | "custom_endpoint"
  >("subscription");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [localModel, setLocalModel] = useState("llama3.1:8b-128k");
  // Free first: clicking the OpenCode pill must just work with no
  // configuration at all. Paid providers are one dropdown away.
  const [opencodeProvider, setOpencodeProvider] = useState("opencode-free");
  const [freeModel, setFreeModel] = useState("opencode/big-pickle");
  const [credentialInput, setCredentialInput] = useState("");
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const connectionBannerRef = useRef<HTMLParagraphElement | null>(null);

  // Errors must be impossible to miss: bring the banner into view on change.
  useEffect(() => {
    if (connectionMessage?.tone === "error") {
      connectionBannerRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [connectionMessage]);

  const refreshConnections = async () => {
    try {
      const res = await fetch("/api/issues/agent-connection");
      const data = (await res.json().catch(() => null)) as {
        connections?: AgentConnectionWire[];
        error?: string;
      } | null;
      if (!res.ok) {
        setConnectionError(
          data?.error ?? `Could not read your agent connections (HTTP ${res.status}).`,
        );
        setConnections(null);
        return;
      }
      setConnections(data?.connections ?? []);
      setConnectionError(null);
    } catch {
      setConnectionError("Could not reach Napier to read your agent connections.");
      setConnections(null);
    }
  };

  useEffect(() => {
    void refreshConnections();
  }, []);

  useEffect(() => {
    if (agent === "codex") setCredentialKind("free_local");
    else if (agent === "claude") setCredentialKind("subscription");
    else if (agent === "cursor" || agent === "opencode" || agent === "gemini" || agent === "qwen")
      setCredentialKind("api_key");
    setCredentialInput("");
    setConnectionMessage(null);
  }, [agent]);

  // Model-library intent (dashboard/workspace picker): preselect agent,
  // provider and free model once, then clear it. A hint only — never fatal.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("napier.model-intent");
      if (!raw) return;
      localStorage.removeItem("napier.model-intent");
      const intent = JSON.parse(raw) as { agent?: unknown; provider?: unknown; model?: unknown };
      if (intent.agent === "opencode") {
        setAgent("opencode");
        setShowConnect(true);
      }
      if (intent.provider === "opencode-free") setOpencodeProvider("opencode-free");
      if (
        typeof intent.model === "string" &&
        /^opencode\/[a-z0-9][a-z0-9._-]*$/.test(intent.model)
      ) {
        setFreeModel(intent.model);
      }
    } catch {
      // Storage/JSON failures just mean "no intent" — defaults apply.
    }
    // Mount-only by design (intent is consumed once).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isFreeOpenCode = agent === "opencode" && opencodeProvider === "opencode-free";
  const isFreeLocal = agent === "codex" && credentialKind === "free_local";
  const isCustomEndpoint = agent === "claude" && credentialKind === "custom_endpoint";
  const canConnect =
    isFreeOpenCode ||
    isFreeLocal ||
    (isCustomEndpoint ? endpointUrl.trim() && credentialInput.trim() : credentialInput.trim());
  const kindLabel = (kind: string) =>
    kind === "subscription"
      ? "subscription"
      : kind === "free_local"
        ? "free local model"
        : kind === "custom_endpoint"
          ? "custom endpoint"
          : "API key";
  const kindOptions =
    agent === "codex"
      ? ([
          { id: "free_local", label: "Free local (Ollama)" },
          { id: "subscription", label: "My subscription" },
          { id: "api_key", label: "API key" },
        ] as const)
      : ([
          { id: "subscription", label: "My subscription" },
          { id: "api_key", label: "API key" },
          { id: "custom_endpoint", label: "Custom endpoint" },
        ] as const);
  const selectedConnection = connections?.find((c) => c.agent === agent) ?? null;
  const connectHelp =
    AGENT_CONNECT_HELP[agent]?.[
      agent === "cursor" || agent === "opencode" || agent === "gemini" || agent === "qwen"
        ? "api_key"
        : credentialKind
    ] ?? null;

  const connectAgent = async () => {
    if (connectionBusy || !canConnect) return;
    setConnectionBusy(true);
    setConnectionMessage(null);
    try {
      const res = await fetch("/api/issues/agent-connection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent,
          credentialKind,
          // OpenCode stores which provider the key belongs to; the runner
          // sets exactly that provider's env var for the process.
          credential:
            agent === "opencode"
              ? JSON.stringify({
                  provider: opencodeProvider,
                  key: isFreeOpenCode ? "" : credentialInput.trim(),
                  ...(isFreeOpenCode ? { model: freeModel } : {}),
                })
              : isCustomEndpoint
                ? JSON.stringify({
                    baseUrl: endpointUrl.trim(),
                    token: credentialInput.trim(),
                  })
                : isFreeLocal
                  ? localModel.trim() || "llama3.1:8b-128k"
                  : credentialInput.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        last4?: string;
      } | null;
      if (!res.ok) throw new Error(data?.error ?? `Connect failed (HTTP ${res.status}).`);
      setCredentialInput("");
      setConnectionMessage({
        tone: "ok",
        text: `${AGENT_LABELS[agent]} connected (${kindLabel(credentialKind)} · ends ••${data?.last4 ?? "····"}). It is stored encrypted and sent only to run your Buildspace jobs.`,
      });
      await refreshConnections();
    } catch (cause) {
      setConnectionMessage({
        tone: "error",
        text: cause instanceof Error ? cause.message : "Connect failed.",
      });
    } finally {
      setConnectionBusy(false);
    }
  };

  const disconnectAgent = async () => {
    if (connectionBusy) return;
    setConnectionBusy(true);
    setConnectionMessage(null);
    try {
      const res = await fetch("/api/issues/agent-connection", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? `Disconnect failed (HTTP ${res.status}).`);
      setConnectionMessage({
        tone: "ok",
        text: `${AGENT_LABELS[agent]} disconnected. Its stored credential was deleted.`,
      });
      await refreshConnections();
    } catch (cause) {
      setConnectionMessage({
        tone: "error",
        text: cause instanceof Error ? cause.message : "Disconnect failed.",
      });
    } finally {
      setConnectionBusy(false);
    }
  };

  const testConnection = async () => {
    if (testingConnection) return;
    setTestingConnection(true);
    setConnectionMessage(null);
    try {
      const res = await fetch("/api/issues/agent-connection", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent, action: "test" }),
      });
      const data = (await res.json().catch(() => null)) as {
        supported?: boolean;
        ok?: boolean;
        detail?: string;
        error?: string;
      } | null;
      if (!res.ok && data?.error) throw new Error(data.error);
      if (!res.ok) throw new Error(`Test failed (HTTP ${res.status}).`);
      setConnectionMessage({
        tone: data?.ok ? "ok" : "error",
        text:
          data?.detail ??
          (data?.supported === false
            ? "This credential type is verified when you run the agent."
            : "Test completed."),
      });
    } catch (cause) {
      setConnectionMessage({
        tone: "error",
        text: cause instanceof Error ? cause.message : "Connection test failed.",
      });
    } finally {
      setTestingConnection(false);
    }
  };

  useEffect(
    () => () => {
      if (pollRef.current) window.clearTimeout(pollRef.current);
    },
    [],
  );
  useEffect(() => {
    if (!issues.some((i) => i.id === issueId)) setIssueId(issues[0]?.id ?? "");
  }, [issues, issueId]);

  const selected = issues.find((i) => i.id === issueId);
  const effectivePrompt =
    prompt.trim() || (selected ? `Fix: ${selected.title}` : "Improve the selected code");

  // A missing-credential 503 must never read as a cryptic server error:
  // name the agent, open its connect form, and tell the user the next step.
  const humanizeRunError = (message: string): string => {
    if (/No credential for/i.test(message)) {
      // Simple Buildspace has no connect form by design — keys live in API
      // Settings (one place), Claude subscription lives in its workspace.
      if (agent === "claude" && onOpenNativeClaude) onOpenNativeClaude();
      else if (agent === "cursor" && onOpenNativeCursor) onOpenNativeCursor();
      else openApiSettings();
      return `${message} — connect ${AGENT_LABELS[agent]} in API Settings${
        agent === "claude"
          ? " or open the Claude workspace"
          : agent === "cursor"
            ? " or Connect Cursor to use your subscription natively"
            : ""
      }, then run again.`;
    }
    return message;
  };

  const run = async () => {
    if (running) return;
    if (!repositoryFullName) {
      setError(
        "No repository connected yet — open Overview, connect a GitHub repository, then press Run free here and the agent codes against its clone.",
      );
      return;
    }
    setRunningBoth(true);
    setError(null);
    setResult(null);
    setStatusText("Starting agent in the Napier sandbox…");
    try {
      const res = await fetch("/api/issues/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repository: repositoryFullName,
          cloneUrl: `https://github.com/${repositoryFullName}`,
          agent,
          ...(issueId ? { issueId } : {}),
          // OpenCode Free selected: tell the proxy which $0 model to run —
          // it synthesizes the keyless credential server-side when no
          // saved connection exists yet, so Run works immediately.
          ...(isFreeOpenCode ? { freeModel } : {}),
          ...(agent === "opencode" ? { opencodeProvider } : {}),
          prompt: effectivePrompt,
          context: {
            title: selected?.title ?? "",
            evidence: selected?.evidence ?? "",
            files: selected?.file ? [selected.file] : [],
            blastSummary,
          },
        }),
      });
      const started = (await res.json().catch(() => null)) as {
        runId?: string;
        error?: string;
      } | null;
      if (!res.ok || !started?.runId)
        throw new Error(started?.error ?? `Agent start failed (HTTP ${res.status})`);
      const runId = started.runId;
      let polls = 0;
      const poll = async (): Promise<void> => {
        polls += 1;
        if (polls > 300) {
          setRunningBoth(false);
          setStatusText(null);
          setError("Agent run timed out waiting (over 15 minutes).");
          return;
        }
        try {
          const sres = await fetch(`/api/issues/agent?runId=${encodeURIComponent(runId)}`);
          const job = (await sres.json().catch(() => null)) as {
            status?: string;
            result?: AgentRunWire;
            error?: string;
          } | null;
          if (!sres.ok) throw new Error(job?.error ?? `Status check failed (HTTP ${sres.status})`);
          if (job?.status === "done" && job.result) {
            setResult(job.result);
            onRunComplete?.({
              agent: job.result.agent ?? agent,
              ...(job.result.issueId ? { issueId: job.result.issueId } : {}),
              appliedPatch: job.result.appliedPatch,
              ...(job.result.credentialSource
                ? { credentialSource: job.result.credentialSource }
                : {}),
              gates: job.result.gates.map((g) => ({ label: g.label, passed: g.passed })),
              at: new Date().toISOString(),
            });
            setRunningBoth(false);
            setStatusText(null);
            if (job.result.appliedPatch && job.result.patchDiff) {
              onCandidate({
                issueId: job.result.issueId ?? issueId,
                verifiedPatchDiff: job.result.patchDiff,
                verificationProof: job.result.proof,
              });
            }
            return;
          }
          if (job?.status === "failed")
            throw new Error(job.error ?? "Agent run failed on the sandbox server.");
          setStatusText(`Agent is working in the sandbox… (${polls * 3}s)`);
          pollRef.current = window.setTimeout(() => {
            void poll();
          }, 3000);
        } catch (cause) {
          setRunningBoth(false);
          setStatusText(null);
          setError(humanizeRunError(cause instanceof Error ? cause.message : "Agent run failed."));
        }
      };
      pollRef.current = window.setTimeout(() => {
        void poll();
      }, 1500);
    } catch (cause) {
      setRunningBoth(false);
      setStatusText(null);
      setError(
        humanizeRunError(cause instanceof Error ? cause.message : "Agent run failed to start."),
      );
    }
  };

  const body = (
    <>
      {!embedded && (
        <div className="flex items-center gap-2">
          <Bot className="text-primary size-4 shrink-0" />
          <h3 className="text-[13px] font-semibold">
            Coding agent · Claude Code / Codex / Cursor / Gemini / Qwen / OpenCode
          </h3>
        </div>
      )}
      {!embedded && (
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          Connect your own paid Claude, Codex, Cursor, Gemini, Qwen or OpenCode credential and the
          agent codes in Napier&apos;s sandbox clone on YOUR plan, with this issue&apos;s evidence
          and blast context — not in your browser. Its diff becomes Ready only after Napier&apos;s
          four gates pass; the agent gets no shortcut.
        </p>
      )}
      <>
        {simple && repositoryFullName && (
          <div className="space-y-1.5 pt-4 text-center">
            <p className="text-muted-foreground font-mono text-[9px] tracking-[0.22em] uppercase">
              Buildspace
            </p>
            <h3 className="text-[24px] leading-tight font-semibold tracking-tight">
              What should we build?
            </h3>
            {selected && (
              <p className="text-muted-foreground mx-auto max-w-md truncate text-[11px]">
                For: {selected.title}
              </p>
            )}
          </div>
        )}
        {simple ? (
          <div className="space-y-1.5">
            {connectionError && (
              <p role="alert" className="text-[10px] leading-relaxed text-amber-300/80">
                {connectionError}
              </p>
            )}
            <div className="flex items-center justify-center gap-2 text-[11px]">
              {selectedConnection ? (
                <>
                  <p className="text-primary">
                    Connected · {kindLabel(selectedConnection.credentialKind)} · ends ••
                    {selectedConnection.last4}
                  </p>
                  <button
                    type="button"
                    onClick={() => void disconnectAgent()}
                    disabled={connectionBusy}
                    className="text-muted-foreground hover:text-foreground shrink-0 font-medium disabled:opacity-60"
                  >
                    Disconnect
                  </button>
                </>
              ) : isFreeOpenCode ? (
                <p className="text-muted-foreground">
                  Free models — no key, no connect step. Type below and press Run free.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  {agent === "opencode"
                    ? "Pick a provider below — free models need no key."
                    : `Uses your ${AGENT_LABELS[agent]} key from API Settings${
                        agent === "claude" ? " or the Claude workspace" : ""
                      }.`}
                </p>
              )}
            </div>
            {connectionMessage && (
              <p
                ref={connectionBannerRef}
                role={connectionMessage.tone === "error" ? "alert" : "status"}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-center text-[11px] leading-relaxed",
                  connectionMessage.tone === "error"
                    ? "border-rose-400/40 bg-rose-400/10 text-rose-200"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
                )}
              >
                {connectionMessage.text}
              </p>
            )}
          </div>
        ) : (
          <div className="border-border bg-background/40 space-y-2 rounded-lg border px-3 py-2.5">
            <div className="flex items-center gap-2">
              <p className="flex-1 text-[11px] font-semibold">
                Your {AGENT_LABELS[agent]} connection
              </p>
              {simple && (
                <button
                  type="button"
                  onClick={() => setShowConnect(false)}
                  className="text-muted-foreground hover:text-foreground text-[10px] font-medium"
                >
                  Less
                </button>
              )}
            </div>
            {connectionError && (
              <p role="alert" className="text-[10px] leading-relaxed text-amber-300/80">
                {connectionError}
              </p>
            )}
            {selectedConnection ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-primary flex-1 text-[11px]">
                  Connected · {kindLabel(selectedConnection.credentialKind)} · ends ••
                  {selectedConnection.last4}
                </p>
                <button
                  type="button"
                  onClick={() => void testConnection()}
                  disabled={connectionBusy || testingConnection}
                  className="border-border hover:border-primary/40 rounded-lg border px-2.5 py-1 text-[10px] font-medium disabled:opacity-60"
                >
                  {testingConnection ? "Testing…" : "Test connection"}
                </button>
                {agent === "claude" && onOpenNativeClaude && (
                  <button
                    type="button"
                    onClick={onOpenNativeClaude}
                    className="border-primary/40 text-primary hover:bg-primary/10 rounded-lg border px-2.5 py-1 text-[10px] font-semibold"
                  >
                    Native workspace
                  </button>
                )}
                {agent === "cursor" && onOpenNativeCursor && (
                  <button
                    type="button"
                    onClick={onOpenNativeCursor}
                    className="border-primary/40 text-primary hover:bg-primary/10 rounded-lg border px-2.5 py-1 text-[10px] font-semibold"
                  >
                    Native workspace
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void disconnectAgent()}
                  disabled={connectionBusy}
                  className="border-border hover:border-primary/40 rounded-lg border px-2.5 py-1 text-[10px] font-medium disabled:opacity-60"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <>
                <p className="text-muted-foreground text-[10px] leading-relaxed">
                  Not connected — runs will use Napier&apos;s operator key for this agent if one is
                  configured, otherwise they fail closed. Connect yours to code on your own plan:
                </p>
                {connectHelp && (
                  <>
                    {agent !== "cursor" &&
                      agent !== "opencode" &&
                      agent !== "gemini" &&
                      agent !== "qwen" && (
                        <div
                          className="flex flex-wrap gap-2"
                          role="radiogroup"
                          aria-label="Credential type"
                        >
                          {kindOptions.map((kind) => (
                            <button
                              key={kind.id}
                              type="button"
                              role="radio"
                              aria-checked={credentialKind === kind.id}
                              onClick={() => setCredentialKind(kind.id)}
                              className={cn(
                                "rounded-lg border px-2.5 py-1 text-[10px] font-semibold",
                                credentialKind === kind.id
                                  ? "border-primary/60 bg-primary/10 text-foreground"
                                  : "border-border text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {kind.label}
                            </button>
                          ))}
                        </div>
                      )}
                    <p className="text-muted-foreground text-[10px] leading-relaxed">
                      {connectHelp.steps}{" "}
                      <a
                        href={connectHelp.link}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline"
                      >
                        {connectHelp.linkLabel}
                      </a>
                    </p>
                    {agent === "opencode" && (
                      <select
                        value={opencodeProvider}
                        onChange={(e) => setOpencodeProvider(e.target.value)}
                        aria-label="OpenCode provider"
                        className="border-border bg-surface-2 rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                      >
                        {OPENCODE_PROVIDER_OPTIONS.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.id === "opencode-free"
                              ? provider.label
                              : `${provider.label} API key`}
                          </option>
                        ))}
                      </select>
                    )}
                    {isFreeOpenCode ? (
                      <div className="space-y-2">
                        <select
                          value={freeModel}
                          onChange={(e) => setFreeModel(e.target.value)}
                          aria-label="Free OpenCode model"
                          className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                        >
                          {OPENCODE_FREE_SHORTLIST.map((id) => (
                            <option key={id} value={id}>
                              {OPENCODE_FREE_MODELS.find((m) => m.id === id)?.name ?? id}
                            </option>
                          ))}
                          {!OPENCODE_FREE_SHORTLIST.includes(freeModel) && (
                            <option value={freeModel}>{freeModel}</option>
                          )}
                        </select>
                        <p className="text-muted-foreground text-[11px] leading-relaxed">
                          No key needed — this free model runs as-is, rate-limited by OpenCode.
                        </p>
                      </div>
                    ) : isFreeLocal ? (
                      <div className="space-y-2">
                        <input
                          value={localModel}
                          onChange={(e) => setLocalModel(e.target.value)}
                          spellCheck={false}
                          autoComplete="off"
                          placeholder="llama3.1:8b-128k"
                          aria-label="Local Ollama model"
                          className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 font-mono text-[10px] outline-none"
                        />
                        <p className="text-muted-foreground text-[11px] leading-relaxed">
                          No key, no payment — runs on this machine&apos;s Ollama. Needs a
                          large-context model pulled there (Codex requests are ~85k tokens).
                        </p>
                      </div>
                    ) : isCustomEndpoint ? (
                      <div className="space-y-2">
                        <input
                          value={endpointUrl}
                          onChange={(e) => setEndpointUrl(e.target.value)}
                          spellCheck={false}
                          autoComplete="off"
                          placeholder="https://your-gateway.example.com"
                          aria-label="Custom endpoint URL"
                          className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 font-mono text-[10px] outline-none"
                        />
                        <input
                          value={credentialInput}
                          onChange={(e) => setCredentialInput(e.target.value)}
                          type="password"
                          spellCheck={false}
                          autoComplete="off"
                          placeholder={connectHelp.placeholder}
                          aria-label="Custom endpoint token"
                          className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 font-mono text-[10px] outline-none"
                        />
                      </div>
                    ) : agent === "codex" && credentialKind === "subscription" ? (
                      <textarea
                        value={credentialInput}
                        onChange={(e) => setCredentialInput(e.target.value)}
                        rows={3}
                        spellCheck={false}
                        autoComplete="off"
                        placeholder={connectHelp.placeholder}
                        aria-label={`${AGENT_LABELS[agent]} subscription credential`}
                        className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 font-mono text-[10px] outline-none"
                      />
                    ) : (
                      <input
                        value={credentialInput}
                        onChange={(e) => setCredentialInput(e.target.value)}
                        type="password"
                        spellCheck={false}
                        autoComplete="off"
                        placeholder={connectHelp.placeholder}
                        aria-label={`${AGENT_LABELS[agent]} credential`}
                        className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 font-mono text-[10px] outline-none"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => void connectAgent()}
                      disabled={connectionBusy || !canConnect}
                      className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-60"
                    >
                      {connectionBusy && <Loader2 className="size-3.5 animate-spin" />}
                      Connect {AGENT_LABELS[agent]}
                    </button>
                    <p className="text-muted-foreground text-[9px] leading-relaxed">
                      Stored encrypted on Napier&apos;s server, shown back only as its last 4
                      characters, and sent only to Napier&apos;s sandbox to run your jobs. You can
                      disconnect (deletes it) any time.
                    </p>
                  </>
                )}
              </>
            )}
            {selectedConnection && (
              <p className="text-muted-foreground text-[9px]">
                Runs below will use your connected {AGENT_LABELS[agent]}{" "}
                {kindLabel(selectedConnection.credentialKind)}.
              </p>
            )}
            {connectionMessage && (
              <p
                ref={connectionBannerRef}
                role={connectionMessage.tone === "error" ? "alert" : "status"}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed",
                  connectionMessage.tone === "error"
                    ? "border-rose-400/40 bg-rose-400/10 text-rose-200"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
                )}
              >
                {connectionMessage.text}
              </p>
            )}
          </div>
        )}
        {simple && (
          <div className="space-y-2">
            <div
              className="flex flex-wrap justify-center gap-1.5"
              role="radiogroup"
              aria-label="Coding agent"
            >
              {AGENT_IDS.map((id) => (
                <motion.button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={agent === id}
                  data-motion-tactile=""
                  whileTap={{ scale: 0.96 }}
                  transition={SPRING_TACTILE}
                  onClick={() => {
                    setAgent(id);
                    // Clicking a provider you use opens its connection
                    // form straight away — no second hunt for "Connect".
                    if (!connections?.some((c) => c.agent === id)) setShowConnect(true);
                  }}
                  className={cn(
                    "relative rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-colors",
                    agent === id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {agent === id && (
                    <motion.span
                      layoutId="agent-pill-active"
                      transition={SPRING_BOUNCY}
                      className="border-primary/60 bg-primary/10 absolute inset-0 rounded-full border"
                    />
                  )}
                  <span className="relative z-10 flex items-center">
                    {AGENT_LABELS[id]}
                    {connections?.some((c) => c.agent === id) && (
                      <span
                        className="bg-primary glow-ring ml-1.5 inline-block size-1.5 rounded-full"
                        aria-label="connected"
                      />
                    )}
                  </span>
                </motion.button>
              ))}
            </div>
            {agent === "opencode" && (
              <div className="mx-auto flex w-full max-w-md flex-wrap items-center justify-center gap-2">
                <select
                  value={opencodeProvider}
                  onChange={(e) => setOpencodeProvider(e.target.value)}
                  aria-label="OpenCode provider"
                  className="border-border bg-surface-2 rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                >
                  {OPENCODE_PROVIDER_OPTIONS.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.id === "opencode-free"
                        ? provider.label
                        : `${provider.label} API key`}
                    </option>
                  ))}
                </select>
                {isFreeOpenCode && (
                  <select
                    value={freeModel}
                    onChange={(e) => setFreeModel(e.target.value)}
                    aria-label="Free OpenCode model"
                    className="border-border bg-surface-2 rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                  >
                    {OPENCODE_FREE_SHORTLIST.map((id) => (
                      <option key={id} value={id}>
                        {OPENCODE_FREE_MODELS.find((m) => m.id === id)?.name ?? id}
                      </option>
                    ))}
                    {!OPENCODE_FREE_SHORTLIST.includes(freeModel) && (
                      <option value={freeModel}>{freeModel}</option>
                    )}
                  </select>
                )}
              </div>
            )}
            {agent === "cursor" && onOpenNativeCursor && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={onOpenNativeCursor}
                  className="border-primary/40 text-primary hover:bg-primary/10 rounded-full border px-3.5 py-1.5 text-[11px] font-semibold"
                >
                  Connect Cursor — use your subscription
                </button>
              </div>
            )}
            {repositoryFullName && issues.length > 1 && (
              <select
                value={issueId}
                onChange={(e) => setIssueId(e.target.value)}
                aria-label="Issue for the agent to fix"
                className="border-border bg-surface-2 mx-auto block w-full max-w-md rounded-lg border px-2 py-1.5 text-[11px] outline-none"
              >
                {issues.map((issue) => (
                  <option key={issue.id} value={issue.id}>
                    {issue.title}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {!repositoryFullName && !simple ? (
          <p className="text-muted-foreground text-center text-[11px] leading-relaxed">
            Connect a GitHub repository to run an agent against its code. You can connect your
            provider above first.
          </p>
        ) : (
          <>
            {!simple && (
              <div className="flex flex-wrap gap-2">
                <select
                  value={agent}
                  onChange={(e) => setAgent(e.target.value as AgentId)}
                  aria-label="Coding agent"
                  className="border-border bg-surface-2 rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                >
                  {AGENT_IDS.map((id) => (
                    <option key={id} value={id}>
                      {AGENT_LABELS[id]}
                    </option>
                  ))}
                </select>
                {issues.length > 0 && (
                  <select
                    value={issueId}
                    onChange={(e) => setIssueId(e.target.value)}
                    aria-label="Issue for the agent to fix"
                    className="border-border bg-surface-2 min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                  >
                    {issues.map((issue) => (
                      <option key={issue.id} value={issue.id}>
                        {issue.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {simple ? (
              <div className="border-border bg-surface-2 focus-within:border-primary/50 rounded-2xl border p-2 transition-colors">
                <textarea
                  ref={promptRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void run();
                    }
                  }}
                  rows={3}
                  placeholder={selected ? `Fix: ${selected.title}` : "What should the agent do?"}
                  aria-label="Agent instructions"
                  className="w-full resize-none bg-transparent px-2 pt-1.5 text-[13px] leading-relaxed outline-none"
                />
                <div className="flex items-center gap-2 px-1 pb-1">
                  <p className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]">
                    {selected
                      ? `For: ${selected.title}`
                      : repositoryFullName
                        ? isFreeOpenCode
                          ? "Free OpenCode · Enter to send · four gates decide"
                          : "Sandbox clone · four gates decide"
                        : "No repo connected yet — connect one in Overview, then Run works here"}
                  </p>
                  <motion.button
                    type="button"
                    data-motion-tactile=""
                    whileTap={{ scale: 0.97 }}
                    transition={SPRING_TACTILE}
                    onClick={() => void run()}
                    disabled={running}
                    className="bg-primary text-primary-foreground inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-semibold disabled:opacity-60"
                  >
                    {running ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Bot className="size-3.5" />
                    )}
                    {running
                      ? "Agent running…"
                      : isFreeOpenCode
                        ? "Run free"
                        : `Run ${AGENT_LABELS[agent]}`}
                  </motion.button>
                </div>
              </div>
            ) : (
              <>
                <textarea
                  ref={promptRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={2}
                  placeholder={selected ? `Fix: ${selected.title}` : "What should the agent do?"}
                  aria-label="Agent instructions"
                  className="border-border bg-surface-2 w-full rounded-lg border px-2 py-1.5 text-[11px] outline-none"
                />
                <motion.button
                  type="button"
                  data-motion-tactile=""
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_TACTILE}
                  onClick={() => void run()}
                  disabled={running}
                  className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-60"
                >
                  {running ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Bot className="size-3.5" />
                  )}
                  {running ? "Agent running…" : `Run ${AGENT_LABELS[agent]}`}
                </motion.button>
              </>
            )}
            {statusText && (
              <p role="status" className="text-muted-foreground text-[11px]">
                {statusText}
              </p>
            )}
            {error && (
              <div
                role="alert"
                className="border-rose-400/30 bg-rose-400/5 rounded-lg border px-3 py-2 text-[11px] leading-relaxed text-rose-300"
              >
                {error}
              </div>
            )}
            {result && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={SPRING_TACTILE}
                className="space-y-1.5"
              >
                <p className="text-[11px] font-medium">
                  {result.appliedPatch
                    ? "Agent produced a change — sent to the orchestrator as a candidate."
                    : "Agent finished without changing any files."}
                </p>
                {result.credentialSource && (
                  <p className="text-muted-foreground text-[10px]">
                    Credential used:{" "}
                    {result.credentialSource === "free"
                      ? "OpenCode free models (no key)"
                      : result.credentialSource === "user-subscription"
                        ? "your connected subscription"
                        : result.credentialSource === "user-api-key"
                          ? "your connected API key"
                          : "Napier operator key"}
                  </p>
                )}
                {result.gates.length > 0 && (
                  <ul className="space-y-0.5">
                    {result.gates.map((gate) => (
                      <li key={gate.label} className="flex items-center gap-1.5 text-[10px]">
                        {gate.passed ? (
                          <CheckCircle2 className="size-3 shrink-0 text-emerald-500" />
                        ) : (
                          <CircleAlert className="size-3 shrink-0 text-rose-400" />
                        )}
                        <span className={gate.passed ? "" : "text-muted-foreground"}>
                          {gate.label}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {result.patchDiff && (
                  <details>
                    <summary className="text-primary cursor-pointer text-[10px] hover:underline">
                      Agent diff ({result.patchDiff.split("\n").length} lines)
                    </summary>
                    <pre className="bg-background/60 mt-1 max-h-56 overflow-auto rounded border border-border p-2 font-mono text-[9px] leading-relaxed">
                      {result.patchDiff}
                    </pre>
                  </details>
                )}
                {!result.appliedPatch && result.outputTail && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-amber-200">
                      The agent made no change. Its output — this is usually the provider&apos;s
                      real error:
                    </p>
                    <pre className="border-rose-400/30 bg-rose-400/5 max-h-56 overflow-auto rounded-lg border px-2.5 py-2 font-mono text-[9px] leading-relaxed whitespace-pre-wrap">
                      {result.outputTail}
                    </pre>
                  </div>
                )}
                {result.appliedPatch && result.outputTail && (
                  <details>
                    <summary className="text-muted-foreground cursor-pointer text-[10px] hover:underline">
                      Agent output (tail)
                    </summary>
                    <pre className="bg-background/60 text-muted-foreground mt-1 max-h-40 overflow-auto rounded border border-border p-2 font-mono text-[9px] leading-relaxed">
                      {result.outputTail}
                    </pre>
                  </details>
                )}
                <p className="text-muted-foreground text-[10px]">
                  Open the Issues tab → Ready &amp; Blocked to see the orchestrator verdict.
                </p>
              </motion.div>
            )}
          </>
        )}
      </>
    </>
  );
  if (embedded) return <div className={simple ? "space-y-5" : "space-y-2.5"}>{body}</div>;
  return (
    <motion.div
      variants={cardIn}
      initial="hidden"
      animate="show"
      className="border-border bg-surface space-y-2.5 rounded-xl border px-4 py-3"
    >
      {body}
    </motion.div>
  );
}

function MentorPanelInner({
  node,
  role,
  related,
  onOpen,
  onJumpToPath,
  repositoryProblems,
  repositorySnapshot,
  teamSnapshots,
  teamBrief,
  teamRepositoryNames,
  teamWorkspaceId,
  perspectiveId,
  className,
  activeWorkspaceTab,
  expanded = false,
  onOpenBuildspace,
  onOpenIssueDependencies,
}: {
  node: GraphNode;
  role: RoleDef;
  related: GraphNode[];
  onOpen: (n: GraphNode) => void;
  /** Open a file path in the graph (depth-block click-to-code). */
  onJumpToPath?: (path: string) => void;
  repositoryProblems?: ProblemTrace[];
  repositorySnapshot?: RepositorySnapshot;
  teamSnapshots?: RepositorySnapshot[];
  teamBrief?: string;
  teamRepositoryNames?: string[];
  teamWorkspaceId?: string;
  perspectiveId?: string;
  className?: string;
  activeWorkspaceTab?: "brief" | "ask" | "code";
  expanded?: boolean;
  /** Co Work synthesis handoff: switch the workspace to Buildspace. */
  onOpenBuildspace?: (() => void) | undefined;
  /** Issue click opens the (^) dependency ribbon (single-repo graph page).
      Return true when the ribbon opened. */
  onOpenIssueDependencies?: ((
    anchor: { title: string; number: string; state: string; repoFull: string; files: string[]; url: string },
  ) => boolean) | undefined;
}) {
  const voice = voiceOf(role);
  const issues = useMemo(() => {
    if (repositoryProblems === undefined) return issuesOf(node);
    const nodePath = node.detail?.path;
    const scoped = repositoryProblems.filter(
      (problem) =>
        problem.state.toLowerCase() !== "closed" &&
        (!nodePath ||
          problem.likelyFiles.length === 0 ||
          problem.likelyFiles.some((path) => path === nodePath || path.startsWith(`${nodePath}/`))),
    );
    // Keep the detector's own evidence and likely files. The panel used to drop
    // both here, which is why an "open issue" showed only a title and an area.
    return scoped.map((problem) => ({
      id: problem.id,
      title: problem.title,
      area: problem.area,
      severity: problem.severity,
      owner: problem.owner,
      url: problem.url ?? "",
      evidence: problem.evidence ?? "",
      likelyFiles: problem.likelyFiles ?? [],
    }));
  }, [node, repositoryProblems]);
  const canCode = voice === "technical";
  const [tab, setTab] = useState<"brief" | "ask" | "code">("brief");
  const visibleTab = activeWorkspaceTab ?? tab;
  const [openCard, setOpenCard] = useState<string | null>("problems");
  const [menu, setMenu] = useState(false);
  const [thread, setThread] = useState<{ q: string; a: string; evidence: Evidence[] }[]>([]);
  const { resolve, remedies, resolvedIds } = useRemediation();
  const memory = useChatMemory(node.label);

  // The deep dive into one issue: where the problem is, its code, the
  // dependencies and the organization-wide reach, plus Mark solved.
  const deepRepository = repositorySnapshot?.repository?.full_name ?? "";
  const [deepIssue, setDeepIssue] = useState<{ number: string } | null>(null);
  const openDeepDive = (issue: { id: string; url: string }) => {
    // Prefer the number from the GitHub URL (…/issues/42); fall back to the id.
    const fromUrl = (issue.url ?? "").match(/\/(?:issues|pull)\/(\d+)/)?.[1];
    const number = (fromUrl ?? /^\d+$/.test(issue.id)) ? (fromUrl ?? issue.id) : "";
    if (!deepRepository || !number) return;
    setDeepIssue({ number });
  };

  const [openDepth, setOpenDepth] = useState<string | null>(issues[0]?.id ?? null);
  const [issueViewMode, setIssueViewMode] = useState<"repo" | "system">("repo");

  // Inline issue detail + dependency ribbon (same pattern as team workspace
  // Issues): clicking ANY issue in ANY tab (Open / Blast Risk / Silent
  // Drift / Ready & Blocked) opens this in-panel view — never a navigation
  // to the overview graph or another page.
  const [selectedIssue, setSelectedIssue] = useState<SelectedIssueView | null>(null);
  const [issueDetail, setIssueDetail] = useState<IssueDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [depModel, setDepModel] = useState<DependencyModel | null>(null);
  const depClosedRef = useRef(false);
  const selectedRef = useRef(selectedIssue);
  selectedRef.current = selectedIssue;

  // Connecting GitHub must visibly change this panel. The snapshot's issues
  // can be stale or absent, so with a connected repository we read GitHub
  // directly — no workspace membership needed — and prefer those rows.
  const [liveIssues, setLiveIssues] = useState<typeof issues>([]);
  const [liveSyncedAt, setLiveSyncedAt] = useState<Date | null>(null);
  const liveSigRef = useRef("");
  const loadLiveIssues = useCallback(
    async (silent = false) => {
      const repo = repositorySnapshot?.repository?.full_name ?? "";
      if (!repo) {
        if (!silent) setLiveIssues([]);
        return;
      }
      // Initial load clears to snapshot rows; silent ticks keep the last
      // good live rows on screen until fresh ones arrive (no flicker).
      if (!silent) setLiveIssues([]);
      try {
        const response = await fetch(`/api/self/issues-live?repo=${encodeURIComponent(repo)}`, {
          cache: "no-store",
        });
        const data = response.ok ? await response.json() : null;
        if (!data?.success || !Array.isArray(data.issues)) return;
        const mapped = data.issues.map((item: Record<string, unknown>) => ({
          id: String(item["id"] ?? ""),
          title: String(item["title"] ?? ""),
          area: String(item["area"] ?? ""),
          severity: String(item["severity"] ?? ""),
          owner: String(item["owner"] ?? ""),
          url: String(item["url"] ?? ""),
          evidence: String(item["evidence"] ?? ""),
          likelyFiles: [],
        }));
        // Signature-skip unchanged ticks: replacing the array every 30s
        // would re-fire classify/depth/closed effects and flicker the
        // Blast Risk / Silent Drift / Ready & Blocked tabs. Only a real
        // upstream change swaps rows (and re-runs those engines).
        const sig = mapped
          .map((i: { id: string; title: string; severity: string; url: string }) =>
            [i.id, i.title, i.severity, i.url].join(":"),
          )
          .join("|");
        if (!silent || sig !== liveSigRef.current) {
          liveSigRef.current = sig;
          setLiveIssues(mapped);
        }
        setLiveSyncedAt(new Date());
      } catch {
        // Fail soft: snapshot rows (or last live rows) stay displayed.
      }
    },
    [repositorySnapshot?.repository?.full_name],
  );
  useEffect(() => {
    void loadLiveIssues(false);
  }, [loadLiveIssues]);

  // Living panel: re-read GitHub's open issues every 30s (paused while
  // hidden) so a create/close/edit shows up here without reopening the repo.
  useLiveRefresh(() => void loadLiveIssues(true), 30_000);

  // Displayed rows: live GitHub rows when present, enriched with the
  // snapshot's file evidence so depth works for the rows actually shown
  // after connecting — not just for snapshot rows.
  const panelIssues = useMemo(
    () =>
      enrichLiveIssueFiles(
        liveIssues.length ? liveIssues : issues,
        issues,
        repositorySnapshot?.analysis?.files,
      ),
    [liveIssues, issues, repositorySnapshot],
  );

  // Inline issue detail + dependency ribbon (same pattern as team workspace
  // Issues): built synchronously from the clicked issue + stored snapshots
  // so it always opens instantly; the team detail endpoint (when a
  // workspace is known) then enriches it with commits/PRs/body — a failure
  // there never blocks the view.
  const ribbonRows = () => {
    const byRepo = new Map<string, { repository_full_name: string; context: unknown }>();
    for (const snap of [
      ...(teamSnapshots ?? []),
      ...(repositorySnapshot ? [repositorySnapshot] : []),
    ]) {
      const full = snap?.repository?.full_name ?? "";
      if (full)
        byRepo.set(full, { repository_full_name: full, context: { analysis: snap?.analysis } });
    }
    return [...byRepo.values()];
  };
  const buildRibbon = (view: SelectedIssueView, extra: string[] = [], body?: string) =>
    buildIssueDependencyModel(
      {
        title: view.title,
        number: view.number ?? "",
        state: "open",
        repoFull: deepRepository,
        touched: view.files,
        extra,
        body: body ?? view.evidence ?? "",
      },
      ribbonRows(),
    );

  function openIssueView(view: SelectedIssueView) {
    // Every issue — real GitHub or classified finding, single-repo or team —
    // opens the same inline detail right here, with its dependency ribbon.
    // Nothing navigates away; the full evidence page is one explicit link
    // inside that detail. Synthetic findings (no GitHub number) simply
    // skip the enrichment fetch below and show their own facts.
    depClosedRef.current = false;
    setSelectedIssue(view);
    setIssueDetail(null);
    setDetailLoading(false);
    setDepModel(buildRibbon(view));
    // Enrichment only (never blocks the inline view): full GitHub detail
    // from the workspace endpoint when we know the workspace.
    if (teamWorkspaceId && view.number && deepRepository) {
      const issueNumber = view.number;
      setDetailLoading(true);
      void (async () => {
        try {
          const response = await fetch(
            `/api/team/workspaces/${encodeURIComponent(teamWorkspaceId)}/issues?repo=${encodeURIComponent(deepRepository)}&number=${encodeURIComponent(issueNumber)}`,
            { cache: "no-store" },
          );
          if (!response.ok) return;
          const data = (await response.json()) as IssueDetail;
          if (!data?.issue) return;
          setIssueDetail(data);
          if (!depClosedRef.current) {
            setDepModel(
              buildRibbon(
                view,
                [
                  ...data.linkedPulls.flatMap((p) => p.files),
                  ...data.linkedCommits.flatMap((c) => c.files),
                ],
                data.issue.body,
              ),
            );
          }
        } catch {
          // Keep the local inline view exactly as-is.
        } finally {
          setDetailLoading(false);
        }
      })();
    }
  }

  function closeIssue() {
    depClosedRef.current = false;
    setSelectedIssue(null);
    setIssueDetail(null);
    setDepModel(null);
  }

  // Depth is computed by the Rust engine (POST /depth) from the stored
  // analysis — TypeScript renders it, never substitutes for it. While it
  // loads, rows simply have no depth line yet; if the engine is
  // unreachable the panel says so explicitly instead of inventing depth.
  const [depths, setDepths] = useState<Map<string, IssueDepthWire>>(new Map());
  const [depthError, setDepthError] = useState<string | null>(null);
  const [depthBackend, setDepthBackend] = useState<string | null>(null);
  const [closedState, setClosedState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "done"; data: ClosedResponseWire }
  >({ status: "idle" });
  useEffect(() => {
    if (!repositorySnapshot) {
      setDepths(new Map());
      return;
    }
    const request = buildDepthRequest({
      repository: deepRepository || repositorySnapshot.repository?.full_name || "",
      snapshot: repositorySnapshot,
      node,
      openIssues: panelIssues,
      ...(teamSnapshots?.length ? { teamSnapshots } : {}),
    });
    if (!request) {
      setDepths(new Map());
      setDepthError(null);
      return;
    }
    const controller = new AbortController();
    fetchDepth(request, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setDepths(new Map(data.depths.map((d) => [d.issueId, d.depth])));
        setDepthBackend(data.backend ?? "rust");
        setDepthError(null);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        // Keep last depths on a transient refetch failure.
        setDepths((prev) => (prev.size ? prev : new Map()));
        setDepthError(cause instanceof Error ? cause.message : "The details didn't load");
      });
    return () => controller.abort();
  }, [panelIssues, node, repositorySnapshot, teamSnapshots, deepRepository]);

  // Closed-issue dossiers come from the same Rust engine path as depth:
  // Go orchestrates, Rust computes. They exist only when the snapshot has
  // real closed GitHub issues plus a code graph.
  useEffect(() => {
    if (!repositorySnapshot) return;
    const request = buildClosedRequest({
      repository: deepRepository || repositorySnapshot.repository?.full_name || "",
      snapshot: repositorySnapshot,
      node,
      openIssues: panelIssues,
      ...(teamSnapshots?.length ? { teamSnapshots } : {}),
    });
    if (!request) {
      setClosedState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    // Keep last dossiers on screen while a live refetch runs (no flicker).
    setClosedState((prev) => (prev.status === "done" ? prev : { status: "loading" }));
    fetchClosed(request, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setClosedState({ status: "done", data });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setClosedState({
          status: "error",
          message: cause instanceof Error ? cause.message : "Rust closed-issue engine unreachable",
        });
      });
    return () => controller.abort();
  }, [panelIssues, node, repositorySnapshot, teamSnapshots, deepRepository]);

  const [focusedIssue, setFocusedIssue] = useState<string | null>(null);

  /* Rust issue engine (napier-issues worker): the four Issue views are
     classified server-side in Rust. The selected tab is sticky — clicking
     Blast Risk stays on Blast Risk until another tab is clicked. */
  const [issueTab, setIssueTab] = useState<IssueTabId>("open");
  const [tabDir, setTabDir] = useState(1);
  const selectIssueTab = (next: IssueTabId) => {
    const from = ISSUE_TABS.findIndex((t) => t.id === issueTab);
    const to = ISSUE_TABS.findIndex((t) => t.id === next);
    setTabDir(to >= from ? 1 : -1);
    setIssueTab(next);
  };
  const [classifyState, setClassifyState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "done"; data: ClassifyResponse }
  >({ status: "idle" });
  const [sourcesNote, setSourcesNote] = useState<string | null>(null);
  // A verified agent diff from Buildspace, fed to the orchestrator as a
  // candidate on the next classify — Ready only if all four gates pass.
  const [agentCandidate, setAgentCandidate] = useState<CandidateForClassify | null>(null);
  // Simple Buildspace state: chosen agent (controlled pills) + run history
  // for the optional "Recent runs" disclosure.
  const [buildspaceHistory, setBuildspaceHistory] = useState<AgentRunHistoryEntry[]>([]);
  const [buildspaceAgent, setBuildspaceAgent] = useState<AgentId>("claude");
  const [showNativeClaude, setShowNativeClaude] = useState(false);
  const [showNativeCursor, setShowNativeCursor] = useState(false);
  const [runnerKey, setRunnerKey] = useState(0);

  useEffect(() => {
    if (visibleTab !== "brief" || !repositorySnapshot) return;
    const openForClassify = panelIssues.map((issue) => ({
      id: issue.id,
      title: issue.title,
      ...(issue.likelyFiles?.[0] ? { file: issue.likelyFiles[0] } : {}),
      severity: issue.severity,
      evidence: issue.evidence,
    }));
    const repository = deepRepository || repositorySnapshot.repository?.full_name || "";
    const seedPaths = classifySeedPaths({
      snapshot: repositorySnapshot,
      node,
      openIssues: openForClassify,
    });
    if (
      !buildClassifyRequest({
        repository,
        snapshot: repositorySnapshot,
        node,
        openIssues: openForClassify,
      })
    ) {
      setClassifyState({ status: "idle" });
      setSourcesNote(null);
      return;
    }
    const controller = new AbortController();
    // Keep the last classification visible while a live refetch runs —
    // resetting to loading would blank the Blast/Drift/Ready counts.
    setClassifyState((prev) => (prev.status === "done" ? prev : { status: "loading" }));
    setSourcesNote(null);
    void (async () => {
      // Seed-file sources for the tree-sitter scan, fetched through the
      // same-origin route (the GitHub token stays server-side). Any
      // failure here is shown in the panel, never silently swallowed.
      let sources: SourceForClassify[] = [];
      let note: string | null = null;
      if (seedPaths.length && deepRepository) {
        try {
          const res = await fetch(
            `/api/issues/sources?repo=${encodeURIComponent(deepRepository)}&paths=${encodeURIComponent(seedPaths.join(","))}`,
            { signal: controller.signal },
          );
          const data = (await res.json().catch(() => null)) as {
            sources?: SourceForClassify[];
            skipped?: string[];
            error?: string;
          } | null;
          if (Array.isArray(data?.sources)) sources = data.sources;
          if (data?.error) note = `Source fetch: ${data.error}`;
          else if (data?.skipped?.length)
            note = `${data.skipped.length} seed file(s) skipped by the source fetch (unsupported type, too large, or unreadable) — the scan covers the rest.`;
          else if (!res.ok)
            note = `Source fetch failed (HTTP ${res.status}) — tree-sitter scan will not run for this area.`;
        } catch {
          if (controller.signal.aborted) return;
          note = "Source fetch failed — tree-sitter scan will not run for this area.";
        }
      }
      if (controller.signal.aborted) return;
      setSourcesNote(note);
      const request = buildClassifyRequest({
        repository,
        snapshot: repositorySnapshot,
        node,
        openIssues: openForClassify,
        sources,
        candidates: agentCandidate ? [agentCandidate] : [],
      });
      if (!request) return;
      try {
        const data = await classifyIssues(request, controller.signal);
        if (!controller.signal.aborted) setClassifyState({ status: "done", data });
      } catch (cause: unknown) {
        if (controller.signal.aborted) return;
        setClassifyState({
          status: "error",
          message: cause instanceof Error ? cause.message : "The check didn't answer",
        });
      }
    })();
    return () => controller.abort();
    // panelIssues identity is the data version; node/snapshot scope the call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleTab, repositorySnapshot, node, panelIssues, agentCandidate]);

  const trackers = useMemo(
    () => trackersFor(voice, node, related, issues, resolvedIds, repositorySnapshot),
    [voice, node, related, issues, resolvedIds, repositorySnapshot],
  );

  // What the selected issue tab tracks, in one short line under the tabs —
  // updates the moment another tab is clicked, with how many are here now.
  const activeIssueTab = ISSUE_TABS.find((t) => t.id === issueTab);
  const activeIssueCount =
    issueTab === "open"
      ? panelIssues.length || DEMO_ISSUES.length
      : classifyState.status === "done"
        ? issueTab === "blast"
          ? classifyState.data.blastRisk.length
          : issueTab === "drift"
            ? classifyState.data.silentDrift.length
            : classifyState.data.ready.length + classifyState.data.blocked.length
        : null;

  const openChat = (id: string) => {
    memory.setActiveId(id);
    const c = memory.chats.find((x) => x.id === id);
    setThread(
      (c?.turns ?? []).map((t) => ({ q: t.q, a: t.a, evidence: t.evidence as Evidence[] })),
    );
    setMenu(false);
  };

  const tabs = canCode ? (["brief", "ask", "code"] as const) : (["brief", "ask"] as const);
  const TAB_LABEL: Record<string, string> = {
    brief: "Issues",
    ask: "Co Work",
    code: "Virtual Coding",
  };

  return (
    <aside
      className={cn(
        "bg-card/60 min-h-0 shrink-0 flex-col overflow-hidden backdrop-blur",
        // Two call styles coexist after the merge: pane-mode callers pass an
        // explicit className (they get flex + their layout), while the
        // workspace layout passes expanded and uses the side rail defaults.
        className
          ? cn("flex", className)
          : expanded
            ? "flex w-full flex-1 border-l-0"
            : "hidden w-[328px] border-l lg:flex",
      )}
    >
      <div className="border-border border-b px-5 py-4">
        <div className="flex items-center gap-2">
          <span className="glow-ring bg-primary block size-1.5 rounded-full" />
          <span className="text-primary text-[10px] tracking-normal">
            {expanded
              ? visibleTab === "brief"
                ? "Issues"
                : visibleTab === "ask"
                  ? "Co Work"
                  : "Virtual Coding"
              : VOICE_LABEL[voice]}
          </span>
        </div>
        <h2 className="mt-1.5 truncate text-base font-semibold">{node.label}</h2>
        <p className="text-muted-foreground text-[11px]">
          {kindLabel[node.kind]} · {role.name}
        </p>

        {!activeWorkspaceTab && (
          <div className="border-border bg-surface mt-3 flex rounded-lg border p-0.5 text-[11px]">
            {tabs.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 transition-colors",
                  visibleTab === t ? "bg-secondary text-foreground" : "text-muted-foreground",
                )}
              >
                {TAB_LABEL[t]}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-5">
        {/* Inline issue detail (same pattern as team workspace Issues) */}
        {selectedIssue && (
          <div className="animate-rise space-y-4" role="region" aria-label="Issue detail">
            <button
              type="button"
              onClick={closeIssue}
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs transition-colors"
            >
              <ArrowLeft className="size-3.5" /> Back to issues
            </button>
            <section className="border-border bg-card/50 rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-semibold">
                  {selectedIssue.tab === "open"
                    ? "Open issue"
                    : selectedIssue.tab === "blast"
                      ? "Blast Risk"
                      : selectedIssue.tab === "drift"
                        ? "Silent Drift"
                        : selectedIssue.tab === "ready"
                          ? "Ready"
                          : "Blocked"}
                </span>
                {(issueDetail?.issue.state ?? selectedIssue.severity) && (
                  <span className="border-border rounded-full border px-2 py-0.5 text-[10px]">
                    {issueDetail?.issue.state ?? selectedIssue.severity}
                  </span>
                )}
                {issueDetail?.issue.labels.map((label) => (
                  <span key={label} className="border-border rounded-full border px-2 py-0.5 text-[10px]">
                    {label}
                  </span>
                ))}
                <span className="ml-auto inline-flex items-center gap-3">
                  {teamWorkspaceId && deepRepository && selectedIssue.number && (
                    <a
                      href={`/issues/${teamWorkspaceId}/${selectedIssue.number}?repo=${encodeURIComponent(deepRepository)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary inline-flex items-center gap-1 text-[10px] hover:underline"
                    >
                      Full evidence page <ExternalLink className="size-3" />
                    </a>
                  )}
                  {(issueDetail?.issue.url || selectedIssue.url) && (
                    <a
                      href={issueDetail?.issue.url || selectedIssue.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary inline-flex items-center gap-1 text-[10px] hover:underline"
                    >
                      Open on GitHub <ExternalLink className="size-3" />
                    </a>
                  )}
                </span>
              </div>
              <h1 className="mt-2 text-lg font-semibold leading-snug">
                {issueDetail?.issue.title ?? selectedIssue.title}
                {selectedIssue.number ? ` #${selectedIssue.number}` : ""}
              </h1>
              {issueDetail ? (
                <p className="text-muted-foreground mt-1 text-[10px]">
                  opened by @{issueDetail.issue.author} · {issueDetail.issue.comments} comment(s) · updated{" "}
                  {new Date(issueDetail.issue.updatedAt).toLocaleDateString()}
                </p>
              ) : detailLoading ? (
                <p className="text-muted-foreground mt-1 flex items-center gap-2 text-[10px]">
                  <LoaderCircle className="size-3 animate-spin" /> Loading full GitHub detail…
                </p>
              ) : null}
              {(issueDetail?.issue.body || selectedIssue.evidence) && (
                <p className="text-muted-foreground mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed">
                  {issueDetail?.issue.body || selectedIssue.evidence}
                </p>
              )}
              {selectedIssue.tab !== "blast" && selectedIssue.facts.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {selectedIssue.facts.map((fact, i) => (
                    <li key={i} className="text-[11px] leading-relaxed">
                      <span className="font-semibold text-foreground">· </span>
                      <span className="text-muted-foreground">{fact}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {(() => {
              // One detail for every issue type: the same cards the workspace
              // page shows, filled from whatever is honestly known here.
              const depth = selectedIssue.issueId ? depths.get(selectedIssue.issueId) : undefined;
              const paths = issueDetail?.touchedPaths.length
                ? issueDetail.touchedPaths
                : selectedIssue.files;
              const direct =
                issueDetail?.dependencies.directCount ??
                depth?.dependencies.count ??
                depModel?.usedBy.length ??
                0;
              const tests = issueDetail?.dependencies.tests ?? depth?.dependencies.tests ?? [];
              const services = issueDetail?.dependencies.services ?? depth?.dependencies.services ?? [];
              const entrypoints =
                issueDetail?.dependencies.entrypoints ?? depth?.dependencies.entrypoints ?? [];
              const otherRepos =
                issueDetail?.organizationImpact.repositories.length ??
                depth?.organization.repositories.length ??
                0;
              const recurrences = depth?.failure.recurrences ?? 0;
              // The same line can arrive from several sources (issue body,
              // Rust depth, impact verdict) — show each fact once.
              const unique = (lines: Array<string | null | undefined>) => [
                ...new Set(lines.filter((line): line is string => Boolean(line && line.trim()))),
              ];
              const why = unique([
                selectedIssue.evidence,
                depth?.failure.evidence,
              ]);
              const when = unique([
                issueDetail
                  ? `opened ${new Date(issueDetail.issue.createdAt).toLocaleDateString()} · updated ${new Date(issueDetail.issue.updatedAt).toLocaleDateString()}`
                  : null,
                ...(depth?.failure.incidents ?? []),
              ]);
              // A file that is not in the stored analysis cannot be counted:
              // "0 dependents" would be a false fact. Say what is true.
              const analyzedPaths = new Set(
                [...(teamSnapshots ?? []), ...(repositorySnapshot ? [repositorySnapshot] : [])]
                  .flatMap((snap) => (snap?.analysis?.files ?? []).map((f) => f.path)),
              );
              const inAnalysis = paths.some((path) => analyzedPaths.has(path));
              // Everything the Rust depth engine returned, for the full picture.
              const areaFiles = depth?.areas ?? [];
              const failingPaths = depth?.failure.paths ?? [];
              const cycles = depth?.dependencies.cycles ?? [];
              const transitive = depth?.dependencies.transitive ?? [];
              const layers = (depth?.architecture ?? []).filter((entry) => entry.layer);
              const legacy = depth?.legacy;
              const orgRepos = depth?.organization.repositories ?? [];
              // The code behind this issue: workspace detail + depth history,
              // one list, no duplicates.
              const commits = [
                ...(issueDetail?.linkedCommits ?? []).map((c) => ({
                  sha: c.sha,
                  message: c.message,
                  date: c.date,
                  url: c.url,
                })),
                ...(depth?.history ?? []).map((c) => ({
                  sha: c.sha,
                  message: c.message,
                  date: c.date,
                  url: c.url ?? "",
                })),
              ].filter((c, i, all) => all.findIndex((x) => x.sha === c.sha) === i);
              const pulls = [
                ...(issueDetail?.linkedPulls ?? []).map((p) => ({
                  number: p.number,
                  title: p.title,
                  state: `${p.state}${p.merged ? " · merged" : ""}`,
                  url: p.url,
                })),
                ...(depth?.pullRequests ?? []).map((p) => ({
                  number: String(p.number),
                  title: p.title,
                  state: `${p.state}${p.mergedAt ? " · merged" : ""}`,
                  url: p.url ?? "",
                })),
              ].filter((p, i, all) => all.findIndex((x) => x.number === p.number) === i);
              const checklist = [
                direct > 0
                  ? `Update the ${direct} file(s) that use this code first.`
                  : inAnalysis
                    ? "Nothing else uses this code yet."
                    : "Re-analyze the repository so we can see what uses this code.",
                tests.length
                  ? `Run the ${tests.length} covering test(s) before changing it.`
                  : "No covering test stored — write one before changing.",
                "Run the safety check with your exact before/after before committing.",
                "Record the real outcome after the change lands, so it learns.",
              ];
              return (
                <>
                  <IssueCard icon={MapPin} title="Where it is">
                    {selectedIssue.blastOrigin ? (
                      <div className="space-y-1.5">
                        <p>
                          <span className="text-foreground font-semibold">Changed here: </span>
                          <span className="truncate font-mono text-[10px] break-all">
                            {selectedIssue.blastOrigin}
                          </span>
                        </p>
                        {(selectedIssue.blastAffected ?? []).map((node) => (
                          <p key={`${node.filePath}-${node.hopDistance}`} className="flex gap-2">
                            <span
                              className={cn(
                                "mt-0.5 h-fit shrink-0 rounded px-1 py-px font-mono text-[9px] font-semibold",
                                node.hopDistance === 1
                                  ? "bg-primary/15 text-primary"
                                  : "bg-surface-2 text-muted-foreground",
                              )}
                            >
                              {node.hopDistance === 1 ? "direct" : `${node.hopDistance} steps`}
                            </span>
                            <span className="min-w-0">
                              <span className="font-mono text-[10px] break-all">{node.filePath}</span>
                              <span className="text-muted-foreground"> — {node.breakageReason}</span>
                            </span>
                          </p>
                        ))}
                      </div>
                    ) : paths.length ? (
                      <p className="font-mono text-[10px] break-all">{paths.join(", ")}</p>
                    ) : (
                      <p>No file was mapped to this issue yet.</p>
                    )}
                    {areaFiles.map((area) => (
                      <div key={area.area}>
                        <p className="text-foreground text-[10px] font-semibold">
                          {area.area} · {area.files.length} file(s)
                        </p>
                        <p className="font-mono text-[10px] break-all">{area.files.join(", ")}</p>
                      </div>
                    ))}
                  </IssueCard>

                  <IssueCard icon={ShieldCheck} title="Why it broke">
                    {why.length ? (
                      why.map((line, i) => <p key={i}>{line}</p>)
                    ) : (
                      <p>No cause recorded yet.</p>
                    )}
                    {failingPaths.length > 0 && (
                      <p className="text-[10px]">
                        <span className="text-foreground font-semibold">Failing paths: </span>
                        {failingPaths.join(", ")}
                      </p>
                    )}
                  </IssueCard>

                  <IssueCard icon={History} title="When it happened">
                    {when.length ? (
                      when.map((line, i) => <p key={i}>{line}</p>)
                    ) : (
                      <p>No failure events stored.</p>
                    )}
                  </IssueCard>

                  <IssueCard icon={ShieldAlert} title="What depends on it">
                    {!paths.length ? (
                      <p>No file is mapped to this issue yet, so there is nothing to count.</p>
                    ) : !inAnalysis ? (
                      <p>
                        This file is not in the stored analysis yet, so we can't count what
                        depends on it. Re-analyze the repository and the dependents appear here.
                      </p>
                    ) : (
                      <p>
                        {direct} file(s) use this code
                        {tests.length ? ` · ${tests.length} covering test(s)` : ""}
                        {otherRepos ? ` · ${otherRepos} other repo(s) use it` : ""}.
                      </p>
                    )}
                    {services.length > 0 && <p>Also touches: {services.join(", ")}</p>}
                    {entrypoints.length > 0 && (
                      <p className="font-mono text-[10px]">Pages and APIs: {entrypoints.join(", ")}</p>
                    )}
                    {orgRepos.map((entry) => (
                      <div key={entry.repository}>
                        <p className="text-foreground text-[10px] font-semibold">
                          {entry.repository} · {entry.importers.length} file(s)
                        </p>
                        {entry.importers.length > 0 && (
                          <p className="font-mono text-[10px] break-all">
                            {entry.importers.slice(0, 12).join(", ")}
                            {entry.importers.length > 12
                              ? ` +${entry.importers.length - 12} more`
                              : ""}
                          </p>
                        )}
                        {entry.services.length > 0 && (
                          <p className="text-[10px]">shared services: {entry.services.join(", ")}</p>
                        )}
                      </div>
                    ))}
                    {cycles.length > 0 && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
                        <p className="text-[10px] font-semibold text-amber-400">
                          Circular uses · {cycles.length}
                        </p>
                        {cycles.map((cycle, i) => (
                          <p key={i} className="mt-0.5 font-mono text-[10px]">
                            {cycle.join(" → ")}
                          </p>
                        ))}
                      </div>
                    )}
                    {transitive.length > 0 && (
                      <div>
                        <p className="text-foreground text-[10px] font-semibold">
                          One hop further · {transitive.length}
                        </p>
                        <ul className="mt-0.5 space-y-0.5">
                          {transitive.map((edge) => (
                            <li key={edge.path} className="font-mono text-[10px]">
                              {edge.path}{" "}
                              <span className="text-muted-foreground">via {edge.via}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {inAnalysis && issueDetail?.impact.verdict && (
                      <p className="border-border border-t pt-2">
                        <span className="text-foreground font-semibold">In short: </span>
                        {issueDetail.impact.verdict}
                      </p>
                    )}
                  </IssueCard>

                  {/* The one graph place for this issue */}
                  {depModel ? (
                    <section className="border-border bg-card/50 rounded-xl border p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="flex items-center gap-2 text-sm font-semibold">
                          <ShieldAlert className="size-4" /> Connections
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            depClosedRef.current = true;
                            setDepModel(null);
                          }}
                          className="text-muted-foreground hover:text-foreground text-[11px] underline"
                        >
                          Close
                        </button>
                      </div>
                      <div className="relative h-[380px] overflow-hidden rounded-lg">
                        <DependencyRibbon
                          model={depModel}
                          onClose={() => {
                            depClosedRef.current = true;
                            setDepModel(null);
                          }}
                          fullIssueHref={issueDetail?.issue.url || selectedIssue.url}
                          fullIssueLabel="Open full issue on GitHub"
                        />
                      </div>
                    </section>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        depClosedRef.current = false;
                        setDepModel(buildRibbon(selectedIssue));
                      }}
                      className="border-border hover:border-primary/40 self-start rounded-full border px-4 py-2 text-xs font-medium transition-colors"
                    >
                      Show the graph
                    </button>
                  )}

                  <IssueCard icon={Wrench} title="Stop it happening again">
                    <p>
                      Broke before {recurrences} time(s) · what could break: {direct} · tests
                      covering this: {tests.length}
                    </p>
                    {legacy && (legacy.firstSeen || legacy.commitsTouching > 0) && (
                      <div className="border-border border-t pt-2">
                        <p className="text-foreground font-semibold">History of this code</p>
                        <p>
                          {legacy.firstSeen
                            ? `First seen ${new Date(legacy.firstSeen).toLocaleDateString()} · `
                            : ""}
                          {legacy.commitsTouching} commit(s) touched it
                        </p>
                        {legacy.coChanged.length > 0 && (
                          <p className="text-[10px]">
                            Usually changes with:{" "}
                            {legacy.coChanged.map((entry) => `${entry.path} ×${entry.count}`).join(", ")}
                          </p>
                        )}
                      </div>
                    )}
                    <div>
                      <p className="text-foreground font-semibold">Before you change it</p>
                      <ol className="mt-1 space-y-1">
                        {checklist.map((item, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="text-primary font-mono">{i + 1}.</span> {item}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </IssueCard>

                  {layers.length > 0 && (
                    <IssueCard icon={FileCode2} title="Architecture layers">
                      <ul className="space-y-0.5">
                        {layers.map((entry) => (
                          <li key={entry.path} className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-[10px]">{entry.path}</span>
                            <span className="border-border shrink-0 rounded-full border px-2 py-0.5 text-[9px]">
                              {entry.layer}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </IssueCard>
                  )}

                  {(commits.length > 0 || pulls.length > 0) && (
                    <IssueCard icon={GitCommit} title="The code behind this issue">
                      {commits.map((commit) => (
                        <div key={commit.sha}>
                          {commit.url ? (
                            <a
                              href={commit.url}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:text-primary font-mono text-[11px]"
                            >
                              {commit.sha.slice(0, 10)}
                            </a>
                          ) : (
                            <span className="font-mono text-[11px]">{commit.sha.slice(0, 10)}</span>
                          )}
                          <span className="ml-2 text-[10px]">
                            {new Date(commit.date).toLocaleDateString()}
                          </span>
                          <p className="mt-0.5 text-xs">{commit.message}</p>
                        </div>
                      ))}
                      {pulls.map((pull) => (
                        <div key={pull.number}>
                          {pull.url ? (
                            <a
                              href={pull.url}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:text-primary text-[11px] font-medium"
                            >
                              <GitPullRequest className="mr-1 inline size-3" />#{pull.number}{" "}
                              {pull.title}
                            </a>
                          ) : (
                            <span className="text-[11px] font-medium">
                              <GitPullRequest className="mr-1 inline size-3" />#{pull.number}{" "}
                              {pull.title}
                            </span>
                          )}
                          <span className="ml-2 text-[10px]">{pull.state}</span>
                        </div>
                      ))}
                    </IssueCard>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {!selectedIssue && visibleTab === "brief" && (
          <MotionConfig reducedMotion="user">
            {liveSyncedAt && (
              <p className="flex items-center gap-1.5 text-[11px] text-emerald-300/90" aria-live="polite">
                <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                Live — auto-refreshes every 30s · synced{" "}
                {liveSyncedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </p>
            )}

            {/* Horizontal category tabs: Open · Blast Risk · Silent Drift · Ready & Blocked */}
            <div
              role="tablist"
              aria-label="Issue categories"
              className="border-border bg-surface flex flex-wrap gap-1 rounded-xl border p-1"
            >
              {ISSUE_TABS.map((tab) => {
                const active = issueTab === tab.id;
                const count =
                  tab.id === "open"
                    ? panelIssues.length || DEMO_ISSUES.length
                    : classifyState.status === "done"
                      ? tab.id === "blast"
                        ? classifyState.data.blastRisk.length
                        : tab.id === "drift"
                          ? classifyState.data.silentDrift.length
                          : classifyState.data.ready.length + classifyState.data.blocked.length
                      : "—";
                return (
                  <motion.button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-motion-tactile=""
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_TACTILE}
                    onClick={() => selectIssueTab(tab.id)}
                    className={cn(
                      "relative flex-1 cursor-pointer rounded-lg px-2 py-2 text-[10px] font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-primary/50",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="issue-tab-active"
                        transition={SPRING_BOUNCY}
                        className="border-primary/20 bg-primary/10 absolute inset-0 rounded-lg border"
                      />
                    )}
                    <span className="relative">{tab.label}</span>
                    <motion.span
                      key={String(count)}
                      initial={{ scale: 0.55, opacity: 0.3 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={SPRING_BOUNCY}
                      className="border-border bg-surface-2 relative ml-1.5 inline-block rounded-full border px-1.5 py-px font-mono text-[9px]"
                    >
                      {count}
                    </motion.span>
                  </motion.button>
                );
              })}
            </div>

            <div className="flex gap-1.5" role="group" aria-label="Issue grouping">
              {(["repo", "system"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={issueViewMode === m}
                  onClick={() => setIssueViewMode(m)}
                  className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors ${issueViewMode === m ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                >
                  {m === "repo" ? "Repo issues" : "System issues"}
                </button>
              ))}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={issueTab}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={SPRING_TACTILE}
                className="text-muted-foreground text-[11px] leading-relaxed"
              >
                <span className="font-semibold text-foreground">{activeIssueTab?.label} tracks</span>{" "}
                {activeIssueTab?.description}
                {activeIssueCount !== null && (
                  <span className="text-foreground/80 font-medium">
                    {" "}
                    · {activeIssueCount} here now
                  </span>
                )}
              </motion.p>
            </AnimatePresence>
            {sourcesNote && (
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={SPRING_TACTILE}
                className="text-[11px] leading-relaxed text-amber-400/90"
              >
                {sourcesNote}
              </motion.p>
            )}

            {classifyState.status === "loading" && (
              <p
                role="status"
                className="text-muted-foreground flex items-center gap-2 text-[11px]"
              >
                <motion.span
                  animate={{ scale: [1, 1.45, 1], opacity: [1, 0.55, 1] }}
                  transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
                  className="glow-ring bg-primary size-1.5 shrink-0 rounded-full"
                />{" "}
                Checking your code for issues…
              </p>
            )}
            {classifyState.status === "error" && (
              <motion.div
                role="alert"
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={SPRING_BOUNCY}
                className="border-rose-400/30 bg-rose-400/5 rounded-lg border px-3 py-2.5 text-[11px] leading-relaxed"
              >
                <span className="font-semibold text-rose-300">
                  Couldn't check Blast Risk, Silent Drift or Ready &amp; Blocked right now.
                </span>{" "}
                <span className="text-muted-foreground">
                  Open issues below still work — they come straight from GitHub. We never invent
                  numbers, so those three stay empty until the check runs again. ({classifyState.message})
                </span>
              </motion.div>
            )}

            <AnimatePresence mode="popLayout" initial={false} custom={tabDir}>
              <motion.div
                key={issueTab}
                custom={tabDir}
                variants={tabPanelVariants}
                initial="enter"
                animate="center"
                exit="exit"
              >
                {issueTab === "open" && (
                  <div className="border-border bg-surface rounded-lg border px-3 py-2.5">
                    {depthBackend && !depthError && (
                      <p className="mb-2 font-mono text-[9px] text-muted-foreground">
                        Deeper details refresh automatically
                      </p>
                    )}
                    {depthError && (
                      <p
                        role="alert"
                        className="mb-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-300"
                      >
                        Couldn't load deeper details: {depthError}. The basics above still work.
                      </p>
                    )}
                    {(() => {
                      const displayIssues = (panelIssues.length ? panelIssues : DEMO_ISSUES).map(
                        (issue) => ({
                          ...issue,
                          evidence:
                            "evidence" in issue && typeof issue.evidence === "string"
                              ? issue.evidence
                              : "",
                        }),
                      );
                      const issueRows =
                        issueViewMode === "system"
                          ? groupIssuesBySystem(displayIssues, (issue) => ({
                              title: issue.title,
                              touchedPaths:
                                "likelyFiles" in issue && Array.isArray(issue.likelyFiles)
                                  ? issue.likelyFiles
                                  : [],
                              haystack: ["area" in issue ? String(issue.area ?? "") : ""],
                            })).flatMap((g) => [
                              { kind: "header" as const, label: g.label, count: g.issues.length },
                              ...g.issues.map((issue) => ({ kind: "issue" as const, issue })),
                            ])
                          : displayIssues.map((issue) => ({ kind: "issue" as const, issue }));
                      return (
                        <>
                          <p className="text-muted-foreground mb-2 font-mono text-[9px]">
                            {displayIssues.length} open issue(s) — click one to open it right here
                          </p>
                          <motion.div
                            variants={listStagger}
                            initial="hidden"
                            animate="show"
                            className="space-y-2"
                          >
                            {issueRows.map((row) => {
                              if (row.kind === "header")
                                return (
                                  <div
                                    key={`gh-${row.label}`}
                                    className="text-muted-foreground pt-1 font-mono text-[9px] font-semibold tracking-wider uppercase"
                                  >
                                    {row.label} · {row.count}
                                  </div>
                                );
                              const issue = row.issue;
                                                            const issueDepthData = depths.get(issue.id);
                              const depthPart = issueDepthData?.areas?.[0];
                              const openView: SelectedIssueView = {
                                tab: "open",
                                title: issue.title,
                                number: issueNumberOf(issue.id, issue.url),
                                severity: issue.severity,
                                evidence: issue.evidence,
                                url: issue.url,
                                issueId: issue.id,
                                files:
                                  "likelyFiles" in issue && Array.isArray(issue.likelyFiles)
                                    ? issue.likelyFiles
                                    : [],
                                facts: issueDepthData
                                  ? [
                                      depthPart
                                        ? `${depthPart.area} · ${depthPart.files.length} file(s) · ${issueDepthData.dependencies.count} file(s) use this · ${issueDepthData.status.level} risk`
                                        : issueDepthData.failure.evidence,
                                      ...(issueDepthData.organization.repositories.length
                                        ? [
                                            `${issueDepthData.organization.repositories.length} other repo(s) use this code`,
                                          ]
                                        : []),
                                    ]
                                  : [],
                              };
                              return (
                                <motion.div
                                  key={issue.id}
                                  variants={rowIn}
                                  onClick={() => openIssueView(openView)}
                                  className="cursor-pointer"
                                  title="Open this issue here, with its dependencies"
                                >
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="mt-0.5 size-1.5 shrink-0 rounded-full"
                                      style={{
                                        background: sevTone[issue.severity] ?? "var(--primary)",
                                      }}
                                    />
                                    <button
                                        type="button"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          openIssueView(openView);
                                        }}
                                        className="text-primary min-w-0 flex-1 truncate text-left text-[11px] hover:underline"
                                        title="Open this issue here, with its dependencies"
                                      >
                                        {issue.title}
                                      </button>
                                      
                                  </div>
                                  <p
                                    className="text-muted-foreground mt-1 truncate text-[10px] leading-relaxed"
                                    title={issue.evidence}
                                  >
                                    Why: {issue.evidence || "No detail stored for this issue yet."}
                                  </p>
                                  {(() => {
                                    // One real line of depth under each issue: which
                                    // part of the codebase, how big it is, how far a
                                    // change reaches and how risky — all measured
                                    // from the stored analysis, never assumed.
                                    const depth = depths.get(issue.id);
                                    if (!depth) return null;
                                    const part = (depth.areas ?? [])[0];
                                    const extra = depth.organization.repositories.length;
                                    return (
                                      <p className="text-muted-foreground mt-0.5 mb-2 text-[10px] leading-relaxed">
                                        {part
                                          ? part.area +
                                            " · " +
                                            part.files.length +
                                            " file(s) · " +
                                            depth.dependencies.count +
                                            " file(s) use this · " +
                                            depth.status.level +
                                            " risk"
                                          : depth.failure.evidence}
                                        {extra
                                          ? " · " + extra + " other repo(s) use this code"
                                          : ""}
                                      </p>
                                    );
                                  })()}
                                  {issueDepthData && (
                                    <div onClick={(event) => event.stopPropagation()}>
                                      <IssueDepthBlock
                                        issue={issue}
                                        depth={issueDepthData}
                                        expanded={openDepth === issue.id}
                                        onToggle={() =>
                                          setOpenDepth(openDepth === issue.id ? null : issue.id)
                                        }
                                        onOpenDeep={() => openIssueView(openView)}
                                      />
                                    </div>
                                  )}
                                </motion.div>
                              );
                            })}
                          </motion.div>
                        </>
                      );
                    })()}
                    <EvidenceStrip
                      label="Area evidence · selected node (not per issue)"
                      items={trackers.find((t) => t.id === "problems")?.evidence ?? []}
                      onOpen={onOpen}
                    />
                  </div>
                )}

                {issueTab === "blast" &&
                  (classifyState.status === "done" ? (
                    <BlastRiskList
                      data={classifyState.data}
                      grouped={issueViewMode === "system"}
                      onOpenIssue={(issue) => openIssueView(blastIssueView(issue))}
                    />
                  ) : classifyState.status === "idle" ? (
                    <TabEmpty>
                      No blast risk yet — connect a repository to see what breaks when you change
                      code here.
                    </TabEmpty>
                  ) : null)}

                {issueTab === "drift" &&
                  (classifyState.status === "done" ? (
                    <SilentDriftList
                      data={classifyState.data}
                      grouped={issueViewMode === "system"}
                      onOpenIssue={(issue) => openIssueView(driftIssueView(issue))}
                    />
                  ) : classifyState.status === "idle" ? (
                    <TabEmpty>
                      No silent drift yet — connect a repository to see what is quietly getting
                      worse under working code.
                    </TabEmpty>
                  ) : null)}

                {issueTab === "ready" &&
                  (classifyState.status === "done" ? (
                    <ReadyBlockedList
                      data={classifyState.data}
                      grouped={issueViewMode === "system"}
                      onOpenIssue={(issue, blocked) =>
                        openIssueView(readyIssueView(issue, blocked))
                      }
                    />
                  ) : classifyState.status === "idle" ? (
                    <TabEmpty>
                      Nothing ready or blocked yet — connect a repository to see checked fixes and
                      decisions waiting for you.
                    </TabEmpty>
                  ) : null)}
              </motion.div>
            </AnimatePresence>

            {classifyState.status === "done" && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ ...SPRING_TACTILE, delay: 0.15 }}
                className="space-y-1"
              >
                <p className="text-muted-foreground font-mono text-[9px] leading-relaxed">
                  Checked {classifyState.data.engine.files} files ·{" "}
                  {classifyState.data.engine.edges} connections ·{" "}
                  {classifyState.data.engine.blastGroups} risk group(s) ·{" "}
                  {new Date(classifyState.data.generatedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                {classifyState.data.engine.limitations.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {classifyState.data.engine.limitations.map((limitation) => (
                      <li
                        key={limitation}
                        className="text-muted-foreground text-[9px] leading-relaxed"
                      >
                        {limitation}
                      </li>
                    ))}
                  </ul>
                )}
              </motion.div>
            )}

            {trackers
              .filter((t) => t.id === "incidents" || t.id === "ownership")
              .map((t) => {
                const open = openCard === t.id;
                return (
                  <motion.div
                    key={t.id}
                    initial={{ opacity: 0, y: 10 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, margin: "-40px" }}
                    transition={SPRING_BOUNCY}
                    className="border-border bg-surface rounded-lg border"
                  >
                    <motion.button
                      type="button"
                      data-motion-tactile=""
                      whileTap={{ scale: 0.99 }}
                      transition={SPRING_TACTILE}
                      onClick={() => setOpenCard(open ? null : t.id)}
                      aria-expanded={open}
                      className="hover:bg-surface-2 flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-primary/50"
                    >
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ background: t.tone }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium">{t.title}</span>
                        <span className="text-muted-foreground block truncate text-[11px]">
                          {t.headline}
                        </span>
                      </span>
                      <span className="border-border bg-surface-2 rounded-full border px-2 py-0.5 text-[10px]">
                        {t.count}
                      </span>
                    </motion.button>

                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          key="body"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={SPRING_SHEET}
                          className="overflow-hidden"
                        >
                          <div className="border-border border-t px-3 py-2.5">
                            {t.id === "incidents" && closedState.status === "loading" && (
                              <p role="status" className="text-muted-foreground text-[11px]">
                                Building closed-issue dossiers from your repo history…
                              </p>
                            )}
                            {t.id === "incidents" && closedState.status === "error" && (
                              <p
                                role="alert"
                                className="mb-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-300"
                              >
                                Closed-issue engine unreachable: {closedState.message}. No dossiers
                                are invented — the stored closed titles below are all that is known.
                              </p>
                            )}
                            {t.id === "incidents" && closedState.status === "done" && (
                              <>
                                <p className="text-muted-foreground mb-2 font-mono text-[9px]">
                                  backend:{" "}
                                  {closedState.data.backend === "go-rust"
                                    ? "Go orchestrator → Rust engine"
                                    : "Rust/WASM engine"}{" "}
                                  · deterministic, no model call
                                </p>
                                <ClosedList data={closedState.data} />
                                {closedState.data.limitations.length > 0 && (
                                  <ul className="mt-2 list-disc space-y-0.5 pl-4">
                                    {closedState.data.limitations.map((limitation) => (
                                      <li
                                        key={limitation}
                                        className="text-muted-foreground text-[9px]"
                                      >
                                        {limitation}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </>
                            )}
                            {!(t.id === "incidents" && closedState.status === "done") && (
                              <ul className="space-y-1">
                                {t.detail.length ? (
                                  t.detail.map((d) => (
                                    <li key={d} className="text-[11px] leading-relaxed">
                                      {d}
                                    </li>
                                  ))
                                ) : (
                                  <li className="text-muted-foreground text-[11px]">
                                    Nothing tracked.
                                  </li>
                                )}
                              </ul>
                            )}
                            <EvidenceStrip items={t.evidence} onOpen={onOpen} />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}

          </MotionConfig>
        )}

        {!selectedIssue && visibleTab === "code" &&
          (canCode ? (
            <>
              {expanded ? (
                showNativeClaude ? (
                  <NativeWorkspace
                    repositoryFullName={deepRepository}
                    onClose={() => setShowNativeClaude(false)}
                  />
                ) : showNativeCursor ? (
                  <NativeCursorWorkspace
                    repositoryFullName={deepRepository}
                    onClose={() => setShowNativeCursor(false)}
                  />
                ) : (
                  <BuildspaceSimple
                    repositoryFullName={deepRepository}
                    branch={repositorySnapshot?.repository?.default_branch ?? null}
                    files={(repositorySnapshot?.analysis?.files ?? []) as AnalyzedFileLike[]}
                    edges={(
                      (repositorySnapshot?.dependency_graph?.edges ?? []) as Array<
                        Record<string, unknown>
                      >
                    )
                      .map((e) => ({ from: String(e["from"] ?? ""), to: String(e["to"] ?? "") }))
                      .filter((e) => e.from && e.to)}
                    issues={panelIssues.map((issue) => ({
                      id: issue.id,
                      title: issue.title,
                      ...(issue.likelyFiles?.[0] ? { file: issue.likelyFiles[0] } : {}),
                      evidence: issue.evidence,
                    }))}
                    blastSummary={`${node.blast.level} blast · ${node.blast.services} service(s) · ${node.blast.files} file(s) · ${node.blast.teams} team(s)`}
                    blastLines={
                      classifyState.status === "done"
                        ? classifyState.data.blastRisk.slice(0, 5).map((b) => {
                            const blast = b.blast;
                            const origin = blast?.originFile ?? b.file ?? b.title;
                            const detail = blast
                              ? `${blast.originFile} (${blast.originSymbol}) → ${blast.totalImpactedFiles} file(s) at risk`
                              : `${origin} — ${b.evidence}`;
                            return detail;
                          })
                        : []
                    }
                    initialPath={node.detail?.path ?? panelIssues[0]?.likelyFiles?.[0] ?? null}
                    history={buildspaceHistory}
                    {...(onJumpToPath ? { onJumpToPath } : {})}
                    onUseFreeModel={(modelId) => {
                      // Preselect in the runner: intent is consumed on mount,
                      // so bump the key to remount it with the intent applied.
                      try {
                        localStorage.setItem(
                          "napier.model-intent",
                          JSON.stringify({
                            agent: "opencode",
                            provider: "opencode-free",
                            model: modelId,
                          }),
                        );
                      } catch {
                        // Intent is a hint; agent state below still applies.
                      }
                      setBuildspaceAgent("opencode");
                      setRunnerKey((k) => k + 1);
                    }}
                    agentPanel={
                      <AgentRunnerCard
                        key={runnerKey}
                        embedded
                        simple
                        agentValue={buildspaceAgent}
                        onAgentChange={setBuildspaceAgent}
                        onOpenNativeClaude={() => setShowNativeClaude(true)}
                        onOpenNativeCursor={() => setShowNativeCursor(true)}
                        onRunComplete={(entry) =>
                          setBuildspaceHistory((prev) => [entry, ...prev].slice(0, 20))
                        }
                        repositoryFullName={deepRepository}
                        issues={panelIssues.map((issue) => ({
                          id: issue.id,
                          title: issue.title,
                          ...(issue.likelyFiles?.[0] ? { file: issue.likelyFiles[0] } : {}),
                          evidence: issue.evidence,
                        }))}
                        blastSummary={`${node.blast.level} blast · ${node.blast.services} service(s) · ${node.blast.files} file(s) · ${node.blast.teams} team(s)`}
                        onCandidate={setAgentCandidate}
                      />
                    }
                    virtualLab={
                      <VirtualCodeLab
                        node={node}
                        {...(repositorySnapshot ? { snapshot: repositorySnapshot } : {})}
                        {...(teamSnapshots?.length ? { teamSnapshots } : {})}
                        {...(teamBrief ? { teamBrief } : {})}
                      />
                    }
                  />
                )
              ) : (
                <>
                  <AgentRunnerCard
                    repositoryFullName={deepRepository}
                    issues={panelIssues.map((issue) => ({
                      id: issue.id,
                      title: issue.title,
                      ...(issue.likelyFiles?.[0] ? { file: issue.likelyFiles[0] } : {}),
                      evidence: issue.evidence,
                    }))}
                    blastSummary={`${node.blast.level} blast · ${node.blast.services} service(s) · ${node.blast.files} file(s) · ${node.blast.teams} team(s)`}
                    onCandidate={setAgentCandidate}
                  />
                  <VirtualCodeLab
                    node={node}
                    {...(repositorySnapshot ? { snapshot: repositorySnapshot } : {})}
                    {...(teamSnapshots?.length ? { teamSnapshots } : {})}
                    {...(teamBrief ? { teamBrief } : {})}
                  />
                </>
              )}
            </>
          ) : (
            <p className="text-muted-foreground rounded-xl border border-border bg-surface p-4 text-sm">
              Virtual Coding is available to engineering roles.
            </p>
          ))}

        {!selectedIssue && (
          <div className={cn(visibleTab === "ask" ? "flex min-h-full flex-col gap-4" : "hidden")}>
          <div className="flex items-center gap-2 px-1">
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">
              {memory.active ? memory.active.title : "New chat"}
            </span>
            <button
              onClick={() => {
                memory.startNew();
                setThread([]);
                setMenu(false);
              }}
              className="text-muted-foreground hover:text-foreground text-[11px] font-medium transition-colors"
            >
              + New
            </button>
            <button
              onClick={() => setMenu((m) => !m)}
              aria-label="Chat history"
              className="text-muted-foreground hover:text-foreground rounded-md p-1 transition-colors"
            >
              <History className="size-3.5" />
            </button>
          </div>

          {menu && (
            <div className="border-border bg-surface rounded-lg border p-1.5">
              <div className="text-muted-foreground px-2 py-1 text-[10px] tracking-normal">
                Chat memory · {memory.chats.length}
              </div>
              {memory.chats.length === 0 && (
                <p className="text-muted-foreground px-2 py-1 text-[11px]">
                  No saved conversations yet.
                </p>
              )}
              {memory.chats.map((c) => (
                <div
                  key={c.id}
                  className={cn(
                    "hover:bg-surface-2 flex items-center gap-1 rounded-md px-2 py-1",
                    c.id === memory.activeId && "bg-surface-2",
                  )}
                >
                  <button
                    onClick={() => openChat(c.id)}
                    className="min-w-0 flex-1 truncate text-left text-[11px]"
                  >
                    {c.title}
                    <span className="text-muted-foreground"> · {c.nodeLabel}</span>
                  </button>
                  <button
                    onClick={() => {
                      memory.remove(c.id);
                      if (c.id === memory.activeId) setThread([]);
                    }}
                    aria-label={`Delete ${c.title}`}
                    className="text-muted-foreground hover:text-foreground text-[11px]"
                  >
                    ✕
                  </button>
                </div>
              ))}
              {memory.chats.length > 0 && (
                <button
                  onClick={() => {
                    memory.clearAll();
                    setThread([]);
                  }}
                  className="text-muted-foreground hover:text-foreground mt-1 px-2 py-1 text-[11px]"
                >
                  Clear all memory
                </button>
              )}
            </div>
          )}

          <CoworkAgents
            node={node}
            related={related}
            {...(repositorySnapshot ? { snapshot: repositorySnapshot } : {})}
            {...(teamBrief ? { teamBrief } : {})}
            {...(teamRepositoryNames?.length ? { teamRepositoryNames } : {})}
            {...(teamWorkspaceId ? { teamWorkspaceId } : {})}
            {...(perspectiveId ? { perspectiveId } : {})}
            memoryTurns={thread.slice(-6).map(({ q, a }) => ({ q, a }))}
            thread={thread}
            onOpen={onOpen}
            {...(onOpenBuildspace ? { onOpenBuildspace } : {})}
            onComplete={(turn) => {
              setThread((current) => [...current, turn]);
              memory.addTurn({
                q: turn.q,
                a: turn.a,
                evidence: turn.evidence.map(({ kind, label }) => ({ kind, label })),
              });
            }}
          />
        </div>
      )}
      </div>
      {/* The deep dive for the clicked issue — one screen, every fact. */}
      {deepIssue && teamWorkspaceId && deepRepository && (
        <IssueDeepDive
          workspaceId={teamWorkspaceId}
          repositoryFullName={deepRepository}
          issueNumber={deepIssue.number}
          onClose={() => setDeepIssue(null)}
        />
      )}
    </aside>
  );
}

/**
 * Public panel entry: the whole panel is isolated behind a SafeBoundary so
 * a render crash in any tracker/tab degrades to an inline retry card
 * instead of the full-page "This page didn't load" screen.
 */
export function MentorPanel(props: ComponentProps<typeof MentorPanelInner>) {
  return (
    <SafeBoundary label="Panel">
      <MentorPanelInner {...props} />
    </SafeBoundary>
  );
}

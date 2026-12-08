import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { childKindLabel, childrenOf, kindLabel, type GraphNode } from "@/lib/graph-data";
import type { RoleDef } from "@/lib/access";
import { knownRemedy, stepsFor, useRemediation, type IssueLike } from "@/lib/remediation";
import { useChatMemory } from "@/lib/chat-memory";
import type { ProblemTrace, RepositorySnapshot } from "@/lib/repository-graph";
import { CoworkAgents } from "./CoworkAgents";
import { VirtualCodeLab } from "./VirtualCodeLab";
import { IssueDeepDive } from "@/components/team/IssueDeepDive";
import { issueDepth, type IssueDepth } from "@/lib/issue-depth";
import { cn } from "@/lib/utils";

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

function issuesOf(
  _n: GraphNode,
): (IssueLike & { severity: string; url: string; evidence: string; likelyFiles: string[] })[] {
  // Synthetic issue classes were removed. Without a connected repository the
  // tracker is simply empty — Nykst does not invent problems.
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
  const errorPaths = issues.filter(
    (i) => i.area === "Reliability" || i.area === "Quality" || i.title.includes("error"),
  );
  const security = issues.filter((i) => i.area === "Security" || i.area === "Governance");
  const nodeEv: Evidence[] = nodes.map((n) => ({ kind: "node", label: n.label, node: n }));
  const fileEv: Evidence[] = files.map((f) => ({ kind: "file", label: f }));

  return [
    {
      id: "problems",
      title: "Open issues",
      count: `${open.length}`,
      tone: open.length ? "var(--primary)" : "var(--node-file)",
      headline: open.length
        ? `${open[0]!.title} · ${open[0]!.area}`
        : "Nothing open in this area.",
      detail: open.slice(0, 4).map((i) => `${i.title} · ${i.area}`),
      evidence: [...nodeEv, ...fileEv.slice(0, 2)],
    },
    {
      id: "errors",
      title: "Failures to check",
      count: `${errorPaths.length}`,
      tone: "var(--node-capability)",
      headline: errorPaths.length
        ? voice === "executive"
          ? "Failures here can reach customers before anyone is paged."
          : `${errorPaths.length} finding${errorPaths.length === 1 ? "" : "s"} sit on failure handling paths.`
        : "No unguarded failure paths flagged.",
      detail: errorPaths.slice(0, 3).map((i) => `${i.title} — ${stepsFor(i)[0]}`),
      evidence: fileEv.length ? fileEv : nodeEv,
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
        ? `Recurring trigger: ${incidents[0]!.pattern}.`
        : "No incident history recorded here.",
      detail: incidents.map(
        (i) =>
          `${i.pattern} · ${i.when}${i.minutes === undefined ? " · duration unavailable" : ` · ${i.minutes}m impact`}`,
      ),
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
      headline: security.length
        ? voice === "executive"
          ? "There is a compliance-shaped risk with no clear accountable team."
          : `${security.length} security/governance finding${security.length === 1 ? "" : "s"} in scope.`
        : `Accountable: ${node.owners.join(" and ")}.`,
      detail: [
        `Owners: ${node.owners.join(", ")}`,
        ...security.slice(0, 2).map((i) => `${i.title} — ${i.owner}`),
      ],
      evidence: [
        ...node.owners.map((o) => ({ kind: "metric" as const, label: o })),
        ...nodeEv.slice(0, 2),
      ],
    },
  ];
}

/* ---------------- evidence strip ---------------- */

function EvidenceStrip({ items, onOpen }: { items: Evidence[]; onOpen: (n: GraphNode) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2.5">
      <div className="text-muted-foreground text-[9px] tracking-normal">
        Source evidence
      </div>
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

export function MentorPanel({
  node,
  role,
  related,
  onOpen,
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
}: {
  node: GraphNode;
  role: RoleDef;
  related: GraphNode[];
  onOpen: (n: GraphNode) => void;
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
    const number = fromUrl ?? /^\d+$/.test(issue.id) ? (fromUrl ?? issue.id) : "";
    if (!deepRepository || !number) return;
    setDeepIssue({ number });
  };

  // The depth shown inside the panel itself, not only behind a modal click.
  // Computed from the stored analysis, so it is identical to the deep dive.
  const depths = useMemo(() => {
    const map = new Map<string, IssueDepth>();
    for (const issue of issues) {
      map.set(
        issue.id,
        issueDepth({
          issue,
          node,
          ...(repositorySnapshot ? { snapshot: repositorySnapshot } : {}),
          ...(teamSnapshots?.length ? { teamSnapshots } : {}),
        }),
      );
    }
    return map;
  }, [issues, node, repositorySnapshot, teamSnapshots]);
  const [openDepth, setOpenDepth] = useState<string | null>(issues[0]?.id ?? null);

  const trackers = useMemo(
    () => trackersFor(voice, node, related, issues, resolvedIds, repositorySnapshot),
    [voice, node, related, issues, resolvedIds, repositorySnapshot],
  );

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
        {visibleTab === "brief" && (
          <>
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              Tracked signals for this {kindLabel[node.kind].toLowerCase()}. Click a box for the
              detail and the evidence it came from.
            </p>

            {trackers.map((t) => {
              const open = openCard === t.id;
              return (
                <div key={t.id} className="border-border bg-surface rounded-lg border">
                  <button
                    onClick={() => setOpenCard(open ? null : t.id)}
                    className="hover:bg-surface-2 flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors"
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
                  </button>

                  {open && (
                    <div className="border-border border-t px-3 py-2.5">
                      <ul className="space-y-1">
                        {t.detail.length ? (
                          t.detail.map((d) => (
                            <li key={d} className="text-[11px] leading-relaxed">
                              {d}
                            </li>
                          ))
                        ) : (
                          <li className="text-muted-foreground text-[11px]">Nothing tracked.</li>
                        )}
                      </ul>
                      <EvidenceStrip items={t.evidence} onOpen={onOpen} />
                    </div>
                  )}
                </div>
              );
            })}

            {voice !== "guided" && (
              <div className="pt-2">
                <h3 className="text-muted-foreground text-[10px] tracking-normal">
                  {voice === "executive" ? "Decisions waiting on you" : "Fix queue"}
                </h3>
                <ul className="mt-2 space-y-2">
                  {issues.map((i) => {
                    const solved = resolvedIds.includes(i.id);
                    const known = knownRemedy(i);
                    const canAct = solved
                      ? false
                      : known
                        ? role.can.approveAutoFix
                        : role.can.resolveIssues;
                    const { files } = evidenceSources(node, related);
                    const evidence: Evidence[] = [
                      { kind: "node", label: node.label, node },
                      ...files.slice(0, 2).map((f) => ({ kind: "file" as const, label: f })),
                      ...(known
                        ? [
                            {
                              kind: "incident" as const,
                              label: `Pattern proven on ${known.provenOn}`,
                            },
                          ]
                        : []),
                    ];
                    return (
                      <li
                        key={i.id}
                        className="border-border bg-surface rounded-lg border px-3 py-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className="mt-1.5 size-1.5 shrink-0 rounded-full"
                            style={{ background: sevTone[i.severity] ?? "var(--primary)" }}
                          />
                          <div className="min-w-0">
                            <div className="text-[13px] leading-snug font-medium">
                              <button
                                type="button"
                                onClick={() => openDeepDive(i)}
                                className="text-left hover:text-primary hover:underline"
                                title="Open the deep dive — where the problem is, its dependencies, the logic and the organization-wide impact"
                              >
                                {i.title}
                              </button>
                              {i.url ? (
                                <a
                                  href={i.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-muted-foreground hover:text-primary ml-1.5 inline"
                                  aria-label="Open on GitHub"
                                >
                                  <ExternalLink className="inline size-3" />
                                </a>
                              ) : null}
                            </div>
                            <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                              {voice === "executive" ? i.area : `${i.area} · ${i.owner}`}
                            </p>
                          </div>
                        </div>

                        {voice === "technical" && !solved && (
                          <ol className="text-muted-foreground mt-2 ml-3.5 list-decimal space-y-0.5 pl-2 text-[11px]">
                            {stepsFor(i).map((s) => (
                              <li key={s}>{s}</li>
                            ))}
                          </ol>
                        )}

                        {known && !solved && (
                          <p className="text-primary mt-2 ml-3.5 text-[11px]">
                            Pattern already solved on {known.provenOn} — needs approval.
                          </p>
                        )}

                        {/* The depth, in the panel itself — not hidden behind the modal. */}
                        {(() => {
                          const depth = depths.get(i.id);
                          if (!depth) return null;
                          const expanded = openDepth === i.id;
                          return (
                            <div className="border-border/70 mt-2 ml-3.5 overflow-hidden rounded-lg border">
                              <button
                                type="button"
                                onClick={() => setOpenDepth(expanded ? null : i.id)}
                                className="bg-background/40 flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[10px] font-semibold"
                                aria-expanded={expanded}
                              >
                                <span className="text-primary">Where · why · dependencies · impact</span>
                                <span className="text-muted-foreground ml-auto font-normal">
                                  {depth.areas.length} area(s) · {depth.dependencies.count} importer(s)
                                </span>
                                <ChevronDown className={cn("text-muted-foreground size-3 transition-transform", expanded && "rotate-180")} />
                              </button>
                              {expanded && (
                                <div className="space-y-2.5 border-t border-border/70 px-2.5 py-2.5">
                                  <div>
                                    <p className="text-[9px] font-semibold tracking-wide uppercase">Where the problem is</p>
                                    {depth.areas.length ? depth.areas.map((area) => (
                                      <p key={area.area} className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                                        {area.area} · {area.files.join(", ")}
                                      </p>
                                    )) : (
                                      <p className="text-muted-foreground mt-0.5 text-[10px]">{node.detail?.path ?? node.label}</p>
                                    )}
                                  </div>
                                  <div>
                                    <p className="text-[9px] font-semibold tracking-wide uppercase">What the issue is · where it fails</p>
                                    <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">{depth.failure.evidence}</p>
                                    {depth.failure.incidents.length > 0 && (
                                      <p className="text-primary mt-0.5 text-[10px]">
                                        Failed before: {depth.failure.incidents.slice(0, 3).join(" · ")}
                                      </p>
                                    )}
                                  </div>
                                  <div>
                                    <p className="text-[9px] font-semibold tracking-wide uppercase">Dependencies</p>
                                    {depth.dependencies.direct.length ? (
                                      depth.dependencies.direct.slice(0, 6).map((edge, index) => (
                                        <p key={index} className="text-muted-foreground mt-0.5 font-mono text-[10px]">
                                          {edge.path}{edge.line ? `:${edge.line}` : ""} · {edge.role}
                                        </p>
                                      ))
                                    ) : (
                                      <p className="text-muted-foreground mt-0.5 text-[10px]">No stored importers for this file.</p>
                                    )}
                                    {(depth.dependencies.tests.length > 0 || depth.dependencies.services.length > 0 || depth.dependencies.entrypoints.length > 0) && (
                                      <p className="text-muted-foreground mt-1 text-[10px]">
                                        {depth.dependencies.entrypoints.length} endpoint(s) · {depth.dependencies.services.length} service(s) · {depth.dependencies.tests.length} test(s)
                                      </p>
                                    )}
                                  </div>
                                  <div>
                                    <p className="text-[9px] font-semibold tracking-wide uppercase">The logic of the impact</p>
                                    <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">{depth.logic}</p>
                                  </div>
                                  <div>
                                    <p className="text-[9px] font-semibold tracking-wide uppercase">Impact on the codebase · the organization</p>
                                    <p className="text-muted-foreground mt-0.5 text-[10px]">
                                      {depth.status.level} blast · {depth.status.services} service(s) · {depth.status.teams} team(s)
                                    </p>
                                    {depth.organization.repositories.length ? (
                                      depth.organization.repositories.slice(0, 4).map((repo) => (
                                        <p key={repo.repository} className="text-muted-foreground mt-0.5 text-[10px]">
                                          {repo.repository} · {repo.importers.length} importer(s)
                                          {repo.services.length ? ` · ${repo.services.join(", ")}` : ""}
                                        </p>
                                      ))
                                    ) : (
                                      <p className="text-muted-foreground mt-0.5 text-[10px]">No other team repository imports this code in the stored analyses.</p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openDeepDive(i)}
                                    className="text-primary inline-flex items-center gap-1 text-[10px] hover:underline"
                                  >
                                    Open full detail + Mark solved <ChevronRight className="size-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        <div className="ml-3.5">
                          <EvidenceStrip items={evidence} onOpen={onOpen} />
                        </div>

                        <div className="mt-2 ml-3.5">
                          {solved ? (
                            <span className="text-muted-foreground text-[11px]">
                              Resolved · pattern stored
                              {remedies[`${i.area}::${i.title}`]
                                ? ` (${remedies[`${i.area}::${i.title}`]!.appliedCount}×)`
                                : ""}
                            </span>
                          ) : canAct ? (
                            <button
                              onClick={() => resolve(i, node)}
                              className="border-border bg-surface-2 hover:bg-secondary rounded-md border px-2.5 py-1 text-[11px] transition-colors"
                            >
                              {known ? "Approve known fix" : "Mark solved"}
                            </button>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">
                              Needs {known ? "approver" : "an engineer"} — outside your role
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {related.length > 0 && (
              <div className="pt-2">
                <h3 className="text-muted-foreground text-[10px] tracking-normal">
                  Go deeper · {related.length}
                </h3>
                <ul className="mt-2 space-y-1">
                  {related.slice(0, 8).map((c) => (
                    <li key={c.id}>
                      <button
                        onClick={() => onOpen(c)}
                        className="text-muted-foreground hover:text-foreground hover:bg-surface w-full truncate rounded-md px-2 py-1 text-left text-sm transition-colors"
                      >
                        {c.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {visibleTab === "code" &&
          (canCode ? (
            <VirtualCodeLab
              node={node}
              {...(repositorySnapshot ? { snapshot: repositorySnapshot } : {})}
              {...(teamSnapshots?.length ? { teamSnapshots } : {})}
              {...(teamBrief ? { teamBrief } : {})}
            />
          ) : (
            <p className="text-muted-foreground rounded-xl border border-border bg-surface p-4 text-sm">
              Virtual Coding is available to engineering roles.
            </p>
          ))}

        <div className={cn(visibleTab === "ask" ? "space-y-4" : "hidden")}>
          <div className="border-border bg-surface flex items-center gap-2 rounded-lg border px-2.5 py-1.5">
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">
              {memory.active ? memory.active.title : "New chat"}
            </span>
            <button
              onClick={() => {
                memory.startNew();
                setThread([]);
                setMenu(false);
              }}
              className="text-muted-foreground hover:text-foreground text-[11px] transition-colors"
            >
              + New
            </button>
            <button
              onClick={() => setMenu((m) => !m)}
              aria-label="Chat history"
              className="text-muted-foreground hover:text-foreground px-1 text-[14px] leading-none transition-colors"
            >
              ⋯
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

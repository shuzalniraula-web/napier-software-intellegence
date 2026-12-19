import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";
import { fetchOrgCached } from "@/lib/org-cache";
import { fetchConsequenceCached } from "@/lib/consequence-cache";
import {
  derivedStatusLabel,
  type ConsequenceMemoryRecord,
} from "@/lib/consequence-records";

/**
 * The Company tab — the first thing a team sees when they open a workspace.
 *
 * It answers two questions in one place: who is in this system, and what the
 * company has actually learned. The people, the repositories and the areas
 * being worked on come from the same signal stream the map reads; the memory
 * numbers come from the consequence ledger, so "12 verified outcomes" is a
 * count of real resolved outcomes, not a marketing figure.
 */

type Signal = {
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

type Member = {
  github_login: string;
  role?: string;
  team_name?: string | null;
  technical_lead?: boolean | null;
  reports_to_github_user_id?: string | null;
  joined_at?: string | null;
};

type Memory = { verifiedOutcomes: number; lessonsLearned: number; lessonsTotal: number } | null;

/** EEV report payload from /api/company/report (same source as /company/report). */
type EevReport = {
  generatedAt: string;
  headline: string;
  repositories: number;
  workspaces: Array<{ id: string; name: string; repositories: number; guard: number; inherited: boolean }>;
  policy: { maxRiskScore: number; protectedPaths: string[] };
  metrics: { source: string; reviews: number; outcomes: number; breaks: number; events: number } | null;
  evaluation: {
    coverage: "measured" | "insufficient";
    score: number | null;
    changesReviewed: number;
    accuracy: number | null;
    risksCaught: number;
    creditsSaved: number;
    medianTimeToRiskMs: number | null;
    resolved: number;
    breaks: number;
    operations: {
      consulted: { pushes: number; consulted: number; value: number | null; coverage: "measured" | "insufficient" };
      guard: { resolved: number; correct: number; value: number | null; coverage: "measured" | "insufficient" };
      memory: {
        withMemory: { resolved: number; breaks: number; breakRate: number | null };
        withoutMemory: { resolved: number; breaks: number; breakRate: number | null };
        value: number | null;
        coverage: "measured" | "insufficient";
      };
      loop: { outcomes: number; retuned: number; inherited: number; lastOutcomeAt: string | null; lastRetunedAt: string | null; lastInheritedAt: string | null };
    } | null;
  } | null;
  operationHeadline: string | null;
  consequence?: {
    summary: { lessons: number; learned: number; protectedPaths: number; blindSpots: number; overGuards: number; stablePaths: number; averageConfidence: number; reviewsExplained: number; outcomesExplained: number };
    topLessons: Array<{ repository: string; path: string | null; kind: string; title: string; lesson: string; confidence: number; breaks: number; resolved: number; caught: number; misses: number; lastAt: string }>;
  };
};
type EevSlo = { samples: number; p95Ms: number | null; availability: number | null; errorRate: number | null; budget: string };
type EevMetering = { metric: string; quantity: number; unit: string }[];
type EevBilling = {
  lines: Array<{ metric: string; quantity: number; amount: number }>;
  subtotal: number;
  evidence: { coverage: string; valueRatio: number | null };
};
type EevInfrastructure = {
  services: Record<string, { status: string; backend: string }>;
  tables: Record<string, boolean>;
};

/** A tap-to-evidence panel: the real rows behind a headline number. */
type EvidenceDetail = {
  scope: "stats" | "work";
  title: string;
  lines: Array<{ main: string; meta?: string | undefined; wrap?: boolean | undefined }>;
  empty?: string;
};

function EvidencePanel({ detail, onClose }: { detail: EvidenceDetail; onClose: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING_TACTILE}
      className="border-border/60 border-t pt-5"
    >
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium">{detail.title}</p>
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground shrink-0 text-[11px]"
        >
          Close
        </button>
      </div>
      {detail.lines.length ? (
        <ul className="mt-3 space-y-1.5">
          {detail.lines.map((line, i) => (
            <li
              key={i}
              className="flex flex-wrap items-baseline justify-between gap-x-4 text-[12px]"
            >
              <span
                className={line.wrap ? "min-w-0 whitespace-normal break-words" : "min-w-0 truncate"}
              >
                {line.main}
              </span>
              {line.meta && <span className="text-muted-foreground shrink-0">{line.meta}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
          {detail.empty ?? "Nothing recorded yet."}
        </p>
      )}
    </motion.div>
  );
}

type OrgUnitView = {
  id: string;
  kind: "org" | "domain" | "pod";
  name: string;
  parentId: string | null;
  leadLogin: string | null;
  memberLogins: string[];
  repositories: string[];
};

type OrgContractView = {
  id: string;
  name: string;
  owner: string;
  ownerUnitId: string;
  visibility: "public" | "internal";
  externalConsumers: Array<{ repository: string; unitId: string; file: string }>;
};

type OrgDataView = {
  units: OrgUnitView[];
  boundaryContracts: OrgContractView[];
  bundles: unknown[];
  threads: Array<{ state: string }>;
  notes: string[];
  collisions?: unknown[];
  preflight?: unknown[];
};

async function readJson<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null;
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function humanRole(role: string | undefined | null): string {
  return role ? role.replace(/_/g, " ") : "";
}

function repoShort(fullName: string): string {
  return fullName.split("/")[1] ?? fullName;
}

function relTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return iso.slice(0, 10);
}

function incidentTitle(record: ConsequenceMemoryRecord): string {
  const pick = (s: string | null | undefined) =>
    s ? s.split("\n")[0]!.trim().slice(0, 90) : "";
  return (
    pick(record.root_cause?.summary) ||
    pick(record.previous_error?.summary) ||
    pick(record.previous_error?.run_name) ||
    record.error_signature.slice(0, 90)
  );
}

function incidentStatus(record: ConsequenceMemoryRecord): { label: string; className: string } {
  switch (record.resolution_status) {
    case "solved":
      return { label: "Resolved", className: "text-emerald-400" };
    case "mitigated":
      return { label: "Monitoring", className: "text-amber-400" };
    case "regressed":
      return { label: "Regressed", className: "text-rose-400" };
    default:
      return { label: "Investigating", className: "text-amber-400" };
  }
}

/** Work already done, strictly from fields recorded from real webhook/commit evidence. */
function incidentWorkDone(record: ConsequenceMemoryRecord): string[] {
  const lines: string[] = [];
  const solved = record.how_it_was_solved;
  if (solved?.summary) lines.push(solved.summary);
  const fixParts: string[] = [];
  if (solved?.fix_commit_sha) fixParts.push(`commit ${solved.fix_commit_sha.slice(0, 7)}`);
  else if (record.fix_commit_sha) fixParts.push(`commit ${record.fix_commit_sha.slice(0, 7)}`);
  if (solved?.fix_pr_number ?? record.fix_pr_number)
    fixParts.push(`PR #${solved?.fix_pr_number ?? record.fix_pr_number}`);
  if ((solved?.changed_files?.length ?? 0) > 0)
    fixParts.push(`${solved!.changed_files.length} changed file(s)`);
  if (fixParts.length) lines.push(`Fix recorded: ${fixParts.join(" · ")}`);
  if (record.logic_behind_fix && record.logic_behind_fix_status === "derived")
    lines.push(record.logic_behind_fix.slice(0, 180));
  if (record.resolved_at) lines.push(`Resolved ${relTime(record.resolved_at)}`);
  return lines;
}

/** Work still to do, derived only from the record's own status fields. */
function incidentWorkTodo(record: ConsequenceMemoryRecord): string[] {
  const lines: string[] = [];
  if (record.resolution_status === "regressed")
    lines.push("Regressed after its earlier fix — needs a new fix");
  if (!record.is_solved && record.resolution_status === "open") {
    if (record.root_cause_status === "pending_analysis" || record.root_cause_status === "unavailable")
      lines.push("Root cause not derived yet — pending analysis");
    if (
      record.how_it_was_solved_status === "pending_analysis" ||
      record.how_it_was_solved_status === "unavailable" ||
      record.how_it_was_solved_status === "unverified"
    )
      lines.push("Fix pending — awaiting a passing run on the same signature");
  }
  if (!record.is_solved && record.resolution_status === "mitigated")
    lines.push("Mitigated, not fully solved — full fix still pending");
  if (record.recurrence_count > 1)
    lines.push(`Occurred ${record.recurrence_count} times — eliminate the pattern, not just this instance`);
  return lines;
}

export function WorkspaceCompany({
  workspaceId,
  workspaceName,
  signals,
  members,
  repositories,
  onOpenIssues,
}: {
  workspaceId: string;
  workspaceName?: string;
  signals: Signal[];
  members: Member[];
  repositories: Array<{
    repository_full_name: string;
    ingestion_id: string | null;
    contributor_github_login?: string | null;
    added_at?: string | null;
  }>;
  onOpenIssues?: () => void;
}) {
  const [memory, setMemory] = useState<Memory>(null);
  const [org, setOrg] = useState<OrgDataView | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EvidenceDetail | null>(null);
  const [companyTab, setCompanyTab] = useState<
    "overview" | "people" | "repos" | "incidents" | "eev"
  >("overview");
  const [incidents, setIncidents] = useState<ConsequenceMemoryRecord[] | null>(null);
  const [incidentsUnavailable, setIncidentsUnavailable] = useState(false);
  const [eevReport, setEevReport] = useState<EevReport | null>(null);
  const [eevUnavailable, setEevUnavailable] = useState(false);
  const [eevCopied, setEevCopied] = useState(false);
  const [eevSlo, setEevSlo] = useState<EevSlo | null>(null);
  const [eevMetering, setEevMetering] = useState<EevMetering>([]);
  const [eevBilling, setEevBilling] = useState<EevBilling | null>(null);
  const [eevInfrastructure, setEevInfrastructure] = useState<EevInfrastructure | null>(null);

  useEffect(() => {
    let active = true;
    fetchConsequenceCached(workspaceId)
      .then((raw) => {
        if (!active) return;
        const data = raw as {
          scorecard?: { verifiedOutcomes?: number };
          summary?: { lessons?: number; learned?: number };
        };
        setMemory({
          verifiedOutcomes: data.scorecard?.verifiedOutcomes ?? 0,
          // `learned` counts only proven lessons (kind != unproven);
          // `lessons` counts every watched group. The headline number
          // must be the proven one — the total invites exactly the
          // "random number" distrust this tab has to avoid.
          lessonsLearned: data.summary?.learned ?? 0,
          lessonsTotal: data.summary?.lessons ?? 0,
        });
      })
      .catch(() => {
        /* the company tab still works without the ledger */
      });
    fetchOrgCached<OrgDataView>(workspaceId, async () => {
      const response = await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/org`);
      return response.ok ? readJson<OrgDataView>(response) : null;
    })
      .then((data) => {
        if (active && data) setOrg(data);
      })
      .catch(() => {
        /* the org block simply does not render without it */
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  // Real incidents from the consequence ledger (same typed-envelope endpoint
  // the Memory pillar reads). Fail-soft to an honest unavailable state.
  useEffect(() => {
    let active = true;
    setIncidents(null);
    setIncidentsUnavailable(false);
    fetch(`/api/teams/${encodeURIComponent(workspaceId)}/pillars/memory?limit=100&offset=0`, {
      signal: AbortSignal.timeout(30_000),
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          status?: string;
          data?: { records?: ConsequenceMemoryRecord[] };
        } | null;
        if (!response.ok || data?.status === "error" || !Array.isArray(data?.data?.records))
          throw new Error("incident ledger unavailable");
        return data.data.records;
      })
      .then((records) => {
        if (active) setIncidents(records);
      })
      .catch(() => {
        if (active) setIncidentsUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  // EEV report: same company endpoint as /company/report, fetched lazily the
  // first time the tab opens. Secondary sections fail soft like the report page.
  useEffect(() => {
    if (companyTab !== "eev" || eevReport || eevUnavailable) return;
    let active = true;
    const base = `/api/team/workspaces/${encodeURIComponent(workspaceId)}`;
    fetch("/api/company/report", { signal: AbortSignal.timeout(30_000) })
      .then((response) => {
        if (!response.ok) throw new Error("EEV report unavailable");
        return response.json() as Promise<EevReport>;
      })
      .then((data) => {
        if (active) setEevReport(data);
      })
      .catch(() => {
        if (active) setEevUnavailable(true);
      });
    fetch(`${base}/slo`, { signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<EevSlo>) : null))
      .then((d) => active && setEevSlo(d))
      .catch(() => undefined);
    fetch(`${base}/metering`, { signal: AbortSignal.timeout(30_000) })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ totals: EevMetering }>).then((d) => d.totals)
          : null,
      )
      .then((d) => active && setEevMetering(d ?? []))
      .catch(() => undefined);
    fetch(`${base}/billing`, { signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<EevBilling>) : null))
      .then((d) => active && setEevBilling(d))
      .catch(() => undefined);
    fetch("/api/company/infrastructure", { signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<EevInfrastructure>) : null))
      .then((d) => active && setEevInfrastructure(d))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [companyTab, eevReport, eevUnavailable, workspaceId]);

  const copyEevReport = async () => {
    if (!eevReport) return;
    const text = [
      "Napier — how it is doing for your company",
      eevReport.headline,
      `Generated ${new Date(eevReport.generatedAt).toLocaleString()}`,
      `Workspaces: ${eevReport.workspaces.length} · repositories: ${eevReport.repositories}`,
      `Company guard: ${eevReport.policy.maxRiskScore} · protected paths: ${eevReport.policy.protectedPaths.length}`,
      eevReport.evaluation
        ? `Checked changes: ${eevReport.evaluation.changesReviewed}. Right ${eevReport.evaluation.accuracy ?? "—"}% of the time. Risks caught: ${eevReport.evaluation.risksCaught}.`
        : "No evaluation data.",
      eevReport.metrics
        ? `Signals via ${eevReport.metrics.source} · ${eevReport.metrics.events} events · ${eevReport.metrics.outcomes} outcomes · ${eevReport.metrics.breaks} breaks`
        : "No signal metrics.",
      eevReport.operationHeadline ?? "Nothing measured yet.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setEevCopied(true);
      setTimeout(() => setEevCopied(false), 2000);
    } catch {
      setEevCopied(false);
    }
  };

  // Team = actual workspace members (the membership table). Signal
  // actors who are not members are activity, not team — mixing them
  // into the people count made the headline number unverifiable.
  const people = useMemo(
    () =>
      members
        .filter((m) => m.github_login)
        .map((m) => ({
          login: m.github_login,
          role: m.role ?? null,
          teamName: m.team_name ?? null,
          technicalLead: Boolean(m.technical_lead),
          joinedAt: m.joined_at ?? null,
        })),
    [members],
  );

  const lastActivityByActor = useMemo(() => {
    const last = new Map<string, string>();
    for (const s of signals) {
      if (!s.actor || !s.occurred_at) continue;
      const current = last.get(s.actor);
      if (!current || s.occurred_at > current) last.set(s.actor, s.occurred_at);
    }
    return last;
  }, [signals]);

  const signalCountByRepo = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of signals) {
      if (s.repository_full_name)
        counts.set(s.repository_full_name, (counts.get(s.repository_full_name) ?? 0) + 1);
    }
    return counts;
  }, [signals]);

  const reposByMember = useMemo(() => {
    const byMember = new Map<string, string[]>();
    for (const repo of repositories) {
      const contributor = repo.contributor_github_login;
      if (!contributor) continue;
      byMember.set(contributor, [...(byMember.get(contributor) ?? []), repo.repository_full_name]);
    }
    return byMember;
  }, [repositories]);

  const mappedRepoCount = repositories.filter((r) => r.ingestion_id).length;
  const lastActivityAt = useMemo(
    () =>
      signals.reduce<string | null>(
        (latest, s) => (s.occurred_at && (!latest || s.occurred_at > latest) ? s.occurred_at : latest),
        null,
      ),
    [signals],
  );
  const openThreads = (org?.threads ?? []).filter((t) => t.state === "open").length;
  const pendingBundles = org?.bundles.length ?? 0;

  const openIncidents = useMemo(
    () =>
      (incidents ?? [])
        .filter((r) => !r.is_solved)
        .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at)),
    [incidents],
  );
  const sortedIncidents = useMemo(
    () =>
      [...(incidents ?? [])].sort((a, b) => {
        const rank = (r: ConsequenceMemoryRecord) => (r.is_solved ? 1 : 0);
        return rank(a) - rank(b) || b.last_seen_at.localeCompare(a.last_seen_at);
      }),
    [incidents],
  );

  const signalCountByActor = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of signals) if (s.actor) counts.set(s.actor, (counts.get(s.actor) ?? 0) + 1);
    return counts;
  }, [signals]);
  const maxActorSignals = Math.max(1, ...signalCountByActor.values());
  const maxRepoSignals = Math.max(1, ...signalCountByRepo.values());

  const activityDays = useMemo(() => {
    const days: Array<{ day: string; count: number }> = [];
    const byDay = new Map<string, number>();
    for (const s of signals) {
      const day = (s.occurred_at ?? "").slice(0, 10);
      if (day) byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      days.push({ day: d, count: byDay.get(d) ?? 0 });
    }
    return days;
  }, [signals]);
  const activityTotal = activityDays.reduce((n, d) => n + d.count, 0);
  const activityMax = Math.max(1, ...activityDays.map((d) => d.count));
  const busiestDay = activityDays.reduce(
    (best, d) => (d.count > best.count ? d : best),
    activityDays[0] ?? { day: "", count: 0 },
  );

  const signalLines = (rows: Signal[], cap = 8) =>
    rows.slice(0, cap).map((s) => ({
      main: s.title,
      meta: [s.repository_full_name, s.occurred_at?.slice(0, 10)].filter(Boolean).join(" · "),
    }));

  const stats = [
    {
      value: people.length,
      label: "People in one system",
      note:
        people
          .slice(0, 3)
          .map((person) => `@${person.login}`)
          .join(", ") || "No members yet",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "People in one system",
        lines: people.map((person) => ({
          main: `@${person.login}`,
          meta:
            [
              humanRole(person.role),
              person.teamName,
              person.technicalLead ? "tech lead" : null,
              person.joinedAt ? `joined ${person.joinedAt.slice(0, 10)}` : null,
            ]
              .filter(Boolean)
              .join(" · ") || "member",
        })),
        empty: "No members yet. Invite the team and this fills in.",
      }),
    },
    {
      value: repositories.length,
      label: "Repositories, one memory",
      note: `${mappedRepoCount} mapped · ${repositories.length - mappedRepoCount} waiting to map.`,
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Repositories, one memory",
        lines: repositories.map((repository) => ({
          main: repository.repository_full_name,
          meta: [
            repository.ingestion_id ? "mapped" : "waiting to map",
            repository.contributor_github_login
              ? `@${repository.contributor_github_login}`
              : null,
            repository.added_at ? `added ${repository.added_at.slice(0, 10)}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        })),
        empty: "No repositories yet. Add one and it becomes part of the shared system.",
      }),
    },
    {
      value: memory?.verifiedOutcomes ?? "—",
      label: "Verified outcomes",
      note: "Changes checked against what CI really did next.",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Verified outcomes",
        lines:
          memory === null
            ? []
            : [
                {
                  main: `${memory.verifiedOutcomes} reviewed change${memory.verifiedOutcomes === 1 ? "" : "s"}`,
                  meta: "joined to real CI results",
                },
                {
                  main: "Every verdict with its real outcome is listed in The Scorecard tab.",
                  wrap: true,
                },
              ],
        empty: "Still counting — outcomes appear here once CI results join to reviewed changes.",
      }),
    },
    {
      value: memory?.lessonsLearned ?? "—",
      label: "Lessons proven by outcomes",
      note: "What broke, what held, and where in the code.",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Lessons proven by outcomes",
        lines:
          memory === null
            ? []
            : [
                {
                  main: `${memory.lessonsLearned} proven lesson${memory.lessonsLearned === 1 ? "" : "s"} from your own outcomes`,
                  meta: "counted from the consequence ledger",
                },
                ...(memory.lessonsTotal > memory.lessonsLearned
                  ? [
                      {
                        main: `${memory.lessonsTotal - memory.lessonsLearned} more group(s) still being watched — not counted above`,
                        wrap: true,
                      } as EvidenceDetail["lines"][number],
                    ]
                  : []),
                {
                  main: "Each lesson with its evidence is listed in Consequence Memory.",
                  wrap: true,
                },
              ],
        empty: "No proven lessons yet. The first verified outcomes create the first ones.",
      }),
    },
    {
      value: incidents === null ? "—" : openIncidents.length,
      label: "Open incidents",
      note:
        incidents === null
          ? incidentsUnavailable
            ? "Incident ledger unavailable"
            : "Loading incidents…"
          : openIncidents.length
            ? "Needs attention — work still to do below"
            : "All clear right now",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Open incidents",
        lines: openIncidents.map((r) => ({
          main: incidentTitle(r),
          meta: incidentStatus(r).label,
          wrap: true,
        })),
        empty:
          incidents === null
            ? "Incident ledger unavailable right now."
            : "No open incidents. Everything recorded is resolved.",
      }),
    },
  ];

  return (
    <section className="space-y-10">
      {workspaceName && (
        <div>
          <p className="text-muted-foreground font-mono text-[10px] tracking-[0.22em] uppercase">Company</p>
          <h2 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">{workspaceName}</h2>
          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
            {people.length} people, {repositories.length} repositories
            {incidents !== null
              ? ` · ${openIncidents.length} incident${openIncidents.length === 1 ? "" : "s"} open.`
              : " · incidents loading…"}
          </p>
        </div>
      )}

      <nav aria-label="Company views" className="flex flex-wrap gap-x-6 gap-y-2">
        {(
          [
            ["overview", "Overview"],
            ["people", "People"],
            ["repos", "Repos"],
            ["incidents", incidents !== null ? `Incidents (${openIncidents.length} open)` : "Incidents"],
            ["eev", "EEV report"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={companyTab === id}
            onClick={() => {
              setCompanyTab(id);
              setDetail(null);
            }}
            className={
              companyTab === id
                ? "text-foreground border-b-2 border-primary pb-1 text-sm font-medium transition-colors"
                : "text-muted-foreground hover:text-foreground border-b-2 border-transparent pb-1 text-sm transition-colors"
            }
          >
            {label}
          </button>
        ))}
      </nav>

      {companyTab === "overview" && (<>
      <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => {
          const active = detail?.scope === "stats" && detail.title === stat.label;
          return (
            <button
              key={stat.label}
              type="button"
              aria-expanded={active}
              onClick={() => setDetail(active ? null : stat.open())}
              className={`rounded-lg px-2 py-1 text-left transition-colors hover:bg-surface-2 ${active ? "bg-primary/5" : ""}`}
            >
              <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                {stat.label}
              </p>
              <p className="mt-2 text-4xl font-semibold tracking-tight">
                {typeof stat.value === "number" ? stat.value.toLocaleString() : stat.value}
              </p>
              <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{stat.note}</p>
            </button>
          );
        })}
      </div>
      {detail?.scope === "stats" && (
        <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
      )}

      {(lastActivityAt || openThreads > 0 || pendingBundles > 0) && (
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          {lastActivityAt && (
            <>
              Last activity {lastActivityAt.slice(0, 10)} · {signals.length} recorded signal
              {signals.length === 1 ? "" : "s"} in this view
            </>
          )}
          {openThreads > 0 &&
            ` · ${openThreads} open root-cause thread${openThreads === 1 ? "" : "s"}`}
          {pendingBundles > 0 &&
            ` · ${pendingBundles} merge bundle${pendingBundles === 1 ? "" : "s"} waiting`}
        </p>
      )}

      {(() => {
        const collisionCount = org?.collisions?.length ?? 0;
        const preflightCount = org?.preflight?.length ?? 0;
        if (!collisionCount && !preflightCount) return null;
        return (
          <p className="text-[12px] leading-relaxed">
            <span className="text-foreground font-medium">
              {collisionCount} collision{collisionCount === 1 ? "" : "s"}
            </span>
            <span className="text-muted-foreground">
              {" "}
              across open PRs · {preflightCount} pre-flight warning
              {preflightCount === 1 ? "" : "s"}
            </span>
            {onOpenIssues && (
              <button
                type="button"
                onClick={onOpenIssues}
                className="text-primary ml-2 hover:underline"
              >
                See in Issues
              </button>
            )}
          </p>
        );
      })()}

      {activityTotal > 0 && (
        <div>
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Activity · last 14 days
          </p>
          <svg
            viewBox="0 0 100 32"
            preserveAspectRatio="none"
            className="mt-3 h-14 w-full"
            role="img"
            aria-label={`Recorded signals per day, last 14 days. Busiest ${busiestDay.day} with ${busiestDay.count}.`}
          >
            <polyline
              fill="none"
              stroke="var(--primary)"
              strokeWidth="1.5"
              points={activityDays
                .map((d, i) => `${(i * (100 / 13)).toFixed(1)},${(30 - (d.count / activityMax) * 26).toFixed(1)}`)
                .join(" ")}
            />
          </svg>
          <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
            {activityTotal} signals recorded · busiest {busiestDay.day} ({busiestDay.count})
          </p>
        </div>
      )}

      {openIncidents.length > 0 && (
        <div>
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Recent incidents
          </p>
          <div className="mt-2">
            {openIncidents.slice(0, 2).map((record) => {
              const status = incidentStatus(record);
              return (
                <button
                  key={record.id}
                  type="button"
                  onClick={() => setCompanyTab("incidents")}
                  className="block w-full border-b border-border/40 py-3 text-left last:border-b-0"
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">{incidentTitle(record)}</span>
                    <span className={`shrink-0 text-[11px] font-medium ${status.className}`}>
                      {status.label}
                    </span>
                  </span>
                  <span className="text-muted-foreground mt-0.5 block text-[11px]">
                    {record.is_solved && record.resolved_at
                      ? `Resolved ${relTime(record.resolved_at)}`
                      : `Started ${relTime(record.first_seen_at)}`}{" "}
                    · {repoShort(record.repository)}
                    {record.root_cause?.path ? ` · ${record.root_cause.path}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {org && org.units.length > 1 && (
        <motion.section
          className="space-y-3 border-t border-border/60 pt-8"
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-40px" }}
          transition={SPRING_TACTILE}
        >
          <h2 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Organization
          </h2>
          <div className="space-y-1">
            {org.units
              .filter((u) => u.kind !== "org")
              .map((unit) => {
                const publicCount = org.boundaryContracts.filter(
                  (c) => c.ownerUnitId === unit.id && c.visibility === "public",
                ).length;
                const indent = unit.kind === "pod" && unit.parentId !== "org" ? "pl-6" : "pl-0";
                const selected = selectedUnitId === unit.id;
                return (
                  <button
                    key={unit.id}
                    type="button"
                    onClick={() => setSelectedUnitId(selected ? null : unit.id)}
                    aria-expanded={selected}
                    className={`block w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-background/70 ${indent} ${selected ? "bg-primary/5" : ""}`}
                  >
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-muted-foreground font-mono text-[9px] tracking-[0.18em] uppercase">
                        {unit.kind}
                      </span>
                      <span className="text-sm font-medium">{unit.name}</span>
                      {unit.leadLogin && (
                        <span className="text-muted-foreground text-[11px]">
                          lead @{unit.leadLogin}
                        </span>
                      )}
                      <span className="text-muted-foreground ml-auto text-[11px]">
                        {unit.memberLogins.length} people · {unit.repositories.length} repos ·{" "}
                        {publicCount} public contract{publicCount === 1 ? "" : "s"}
                      </span>
                    </span>
                  </button>
                );
              })}
          </div>
          {selectedUnitId &&
            (() => {
              const unit = org.units.find((u) => u.id === selectedUnitId);
              const contracts = org.boundaryContracts.filter(
                (c) => c.ownerUnitId === selectedUnitId && c.visibility === "public",
              );
              const unitName = (id: string) => org.units.find((u) => u.id === id)?.name ?? id;
              return (
                <div className="mt-4 border-t border-border/60 pt-4">
                  {unit && (
                    <div className="text-muted-foreground mt-3 space-y-1 text-[11px] leading-relaxed">
                      <p>
                        <span className="text-foreground font-medium">People: </span>
                        {unit.memberLogins.length
                          ? unit.memberLogins.map((l) => `@${l}`).join(", ")
                          : "No members derived yet."}
                      </p>
                      <p>
                        <span className="text-foreground font-medium">Repositories: </span>
                        {unit.repositories.length
                          ? unit.repositories.join(", ")
                          : "None attached yet."}
                      </p>
                    </div>
                  )}
                  <p className="mt-3 text-[11px] font-medium">{unit?.name} — public contracts</p>
                  {contracts.length ? (
                    <ul className="mt-1.5 space-y-1">
                      {contracts.map((c) => (
                        <li
                          key={c.id}
                          className="text-muted-foreground text-[11px] leading-relaxed"
                        >
                          <span className="text-foreground font-mono">{c.name}</span> ({c.owner}) —
                          consumed outside this unit by{" "}
                          {[...new Set(c.externalConsumers.map((x) => unitName(x.unitId)))].join(
                            ", ",
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-1 text-[11px]">
                      No public contracts detected from stored analysis. Changes here stay internal.
                    </p>
                  )}
                </div>
              );
            })()}
          {org.notes.length > 0 && (
            <p className="text-muted-foreground text-[10px] leading-relaxed">
              {org.notes.slice(0, 2).join(" ")}
            </p>
          )}
        </motion.section>
      )}

      </>)}

      {companyTab === "people" && (
        <section className="space-y-3">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">People</h3>
            <p className="text-muted-foreground mt-1 text-sm">
              Who is working on what, and how loaded they are.
            </p>
          </div>
          {detail?.scope === "work" && (
            <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
          )}
          {people.length ? (
            <div>
              {people.map((person) => {
                const personRepos = reposByMember.get(person.login) ?? [];
                const lastActive = lastActivityByActor.get(person.login);
                const actorSignals = signalCountByActor.get(person.login) ?? 0;
                const loadPct = Math.round((actorSignals / maxActorSignals) * 100);
                const daysSince = lastActive
                  ? (Date.now() - Date.parse(lastActive)) / 86_400_000
                  : Infinity;
                const status =
                  actorSignals > 0 && loadPct >= 70
                    ? { label: "Heavy load", className: "text-amber-400" }
                    : daysSince <= 7
                      ? { label: "Active", className: "text-emerald-400" }
                      : { label: "Quiet", className: "text-muted-foreground" };
                const meta = [
                  humanRole(person.role),
                  person.teamName,
                  personRepos.length
                    ? `${personRepos.length} repo${personRepos.length === 1 ? "" : "s"} contributed`
                    : null,
                  lastActive ? `active ${lastActive.slice(0, 10)}` : "no recorded activity",
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <button
                    key={person.login}
                    type="button"
                    onClick={() =>
                      setDetail({
                        scope: "work",
                        title: `@${person.login}`,
                        lines: [
                          ...personRepos.map((r) => ({
                            main: r,
                            meta: "contributed repository",
                          })),
                          ...signalLines(signals.filter((s) => s.actor === person.login)),
                        ],
                        empty: "No recorded activity for this person yet.",
                      })
                    }
                    className="flex w-full items-center gap-3 border-b border-border/40 py-3 text-left last:border-b-0"
                  >
                    <span className="bg-surface-2 text-muted-foreground grid size-9 shrink-0 place-items-center rounded-full font-mono text-[11px]">
                      {person.login.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">@{person.login}</span>
                      <span className="text-muted-foreground mt-0.5 block truncate text-[11px]">
                        {meta}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="bg-surface-2 block h-1 w-20 overflow-hidden rounded-full sm:w-28">
                        <span
                          className="bg-primary block h-full rounded-full"
                          style={{ width: `${loadPct}%` }}
                        />
                      </span>
                      <span className={`text-[11px] font-medium ${status.className}`}>
                        {status.label}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              No members yet. Invite the team and this fills in.
            </p>
          )}
        </section>
      )}

      {companyTab === "repos" && (
        <section className="space-y-3">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">Repositories</h3>
            <p className="text-muted-foreground mt-1 text-sm">
              Select a repository to see what it connects to.
            </p>
          </div>
          {detail?.scope === "work" && (
            <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
          )}
          {repositories.length ? (
            <div>
              {repositories.map((repository) => {
                const repoSignals = signalCountByRepo.get(repository.repository_full_name) ?? 0;
                const pct = Math.round((repoSignals / maxRepoSignals) * 100);
                const contractCount = (org?.boundaryContracts ?? []).filter(
                  (c) => c.owner === repository.repository_full_name,
                ).length;
                const meta = [
                  repository.contributor_github_login
                    ? `@${repository.contributor_github_login}`
                    : null,
                  repository.ingestion_id ? "mapped" : "waiting to map",
                  contractCount > 0
                    ? `${contractCount} contract${contractCount === 1 ? "" : "s"}`
                    : null,
                  repository.added_at ? `added ${repository.added_at.slice(0, 10)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <button
                    key={repository.repository_full_name}
                    type="button"
                    onClick={() =>
                      setDetail({
                        scope: "work",
                        title: repository.repository_full_name,
                        lines: signalLines(
                          signals.filter(
                            (s) => s.repository_full_name === repository.repository_full_name,
                          ),
                        ),
                        empty: "No recorded activity in this repository yet.",
                      })
                    }
                    className="flex w-full items-center gap-3 border-b border-border/40 py-3 text-left last:border-b-0"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {repoShort(repository.repository_full_name)}
                      </span>
                      <span className="text-muted-foreground mt-0.5 block truncate text-[11px]">
                        {meta}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="bg-surface-2 block h-1 w-20 overflow-hidden rounded-full sm:w-28">
                        <span
                          className="bg-primary block h-full rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </span>
                      <span className="text-muted-foreground text-[11px]">
                        {repoSignals} signals
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              Add a repository and it becomes one node of the company system.
            </p>
          )}
        </section>
      )}

      {companyTab === "incidents" && (
        <section className="space-y-3">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">Incidents</h3>
            <p className="text-muted-foreground mt-1 text-sm">
              What broke, work done, and work still to do.
            </p>
          </div>
          {detail?.scope === "work" && (
            <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
          )}
          {incidentsUnavailable ? (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              Incident ledger unavailable right now — incidents appear here once the consequence
              ledger is recording for this workspace.
            </p>
          ) : incidents === null ? (
            <p className="text-muted-foreground text-[11px] leading-relaxed">Loading incidents…</p>
          ) : sortedIncidents.length ? (
            <div>
              {sortedIncidents.map((record) => {
                const status = incidentStatus(record);
                const done = incidentWorkDone(record);
                const todo = incidentWorkTodo(record);
                return (
                  <button
                    key={record.id}
                    type="button"
                    onClick={() =>
                      setDetail({
                        scope: "work",
                        title: incidentTitle(record),
                        lines: [
                          ...done.map((main) => ({ main, meta: "done", wrap: true })),
                          ...todo.map((main) => ({ main, meta: "to do", wrap: true })),
                          {
                            main: `${incidentStatus(record).label} · impact ${record.impact_breakdown.files} files · ${record.impact_breakdown.modules} modules · ${record.impact_breakdown.endpoints} endpoints · ${record.impact_breakdown.repos} repos · ${record.impact_breakdown.prs} PRs · ${record.impact_breakdown.ci_runs} CI runs`,
                            wrap: true,
                          },
                          {
                            main: `Root cause: ${derivedStatusLabel(record.root_cause_status)} · Fix record: ${derivedStatusLabel(record.how_it_was_solved_status)} · ${record.evidence_refs.length} evidence ref(s)`,
                            wrap: true,
                          },
                        ],
                        empty: "No recorded work on this incident yet.",
                      })
                    }
                    className="block w-full border-b border-border/40 py-3 text-left last:border-b-0"
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium">{incidentTitle(record)}</span>
                      <span className={`shrink-0 text-[11px] font-medium ${status.className}`}>
                        {status.label}
                      </span>
                    </span>
                    <span className="text-muted-foreground mt-0.5 block text-[11px]">
                      {record.is_solved && record.resolved_at
                        ? `Resolved ${relTime(record.resolved_at)}`
                        : `Started ${relTime(record.first_seen_at)}`}{" "}
                      · {repoShort(record.repository)}
                      {record.root_cause?.path ? ` · ${record.root_cause.path}` : ""}
                      {record.recurrence_count > 1 ? ` · occurred ${record.recurrence_count}×` : ""}
                    </span>
                    {done.slice(0, 2).map((line) => (
                      <span
                        key={`done-${line}`}
                        className="text-muted-foreground mt-1 block truncate text-[11px]"
                      >
                        <span className="text-emerald-400">Done:</span> {line}
                      </span>
                    ))}
                    {todo.slice(0, 2).map((line) => (
                      <span
                        key={`todo-${line}`}
                        className="text-muted-foreground mt-1 block truncate text-[11px]"
                      >
                        <span className="text-amber-400">To do:</span> {line}
                      </span>
                    ))}
                    {!done.length && !todo.length && (
                      <span className="text-muted-foreground mt-1 block text-[11px]">
                        No recorded work yet — click for evidence.
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              No incidents recorded yet. CI and deploy failures from connected repositories appear
              here with the work done and work still to do.
            </p>
          )}
        </section>
      )}

      {companyTab === "eev" && (
        <section className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-xl font-semibold tracking-tight">EEV report</h3>
              <p className="text-muted-foreground mt-1 text-sm">
                Is Napier working for your company?
              </p>
            </div>
            {eevReport && (
              <button
                type="button"
                onClick={() => void copyEevReport()}
                className="text-primary shrink-0 text-xs hover:underline"
              >
                {eevCopied ? "Copied" : "Copy report"}
              </button>
            )}
          </div>

          {eevUnavailable ? (
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              EEV report unavailable right now — it builds from your company evaluation ledger,
              which is not reachable from this workspace at the moment.
            </p>
          ) : !eevReport ? (
            <p className="text-muted-foreground text-[11px] leading-relaxed">Building report…</p>
          ) : (
            <>
              <div>
                <p className="text-sm font-medium">{eevReport.headline}</p>
                <p className="text-muted-foreground mt-1 text-[10px]">
                  Generated {new Date(eevReport.generatedAt).toLocaleString()}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-4">
                {(
                  [
                    ["Workspaces", eevReport.workspaces.length],
                    ["Repositories", eevReport.repositories],
                    ["Guard", eevReport.policy.maxRiskScore],
                    ["Protected paths", eevReport.policy.protectedPaths.length],
                  ] as Array<[string, number]>
                ).map(([label, value]) => (
                  <div key={label}>
                    <p className="text-2xl font-semibold tracking-tight">{value}</p>
                    <p className="text-muted-foreground mt-0.5 text-[10px]">{label}</p>
                  </div>
                ))}
              </div>

              {eevReport.evaluation && (
                <div>
                  <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                    What it caught
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                    <span>
                      <strong className="font-mono">{eevReport.evaluation.changesReviewed}</strong>{" "}
                      checked
                    </span>
                    <span>
                      <strong className="font-mono">
                        {eevReport.evaluation.accuracy === null
                          ? "—"
                          : `${eevReport.evaluation.accuracy}%`}
                      </strong>{" "}
                      right
                    </span>
                    <span>
                      <strong className="font-mono">{eevReport.evaluation.risksCaught}</strong>{" "}
                      caught
                    </span>
                    <span>
                      <strong className="font-mono">{eevReport.evaluation.creditsSaved}</strong>{" "}
                      calls saved
                    </span>
                  </div>
                </div>
              )}

              {eevReport.evaluation?.operations && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                      Is Napier working?
                    </p>
                    <p className="text-muted-foreground text-[10px]">Last 30 days</p>
                  </div>
                  <p className="text-foreground/90 text-[13px] leading-relaxed">
                    {eevReport.operationHeadline}
                  </p>

                  <div className="flex items-baseline gap-4">
                    <p className="text-muted-foreground w-24 shrink-0 text-[11px]">Do agents check?</p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {eevReport.evaluation.operations.consulted.value === null
                        ? "—"
                        : `${eevReport.evaluation.operations.consulted.value}%`}
                    </p>
                    <p className="text-foreground/80 min-w-0 flex-1 text-[12px] leading-relaxed">
                      {eevReport.evaluation.operations.consulted.coverage === "measured"
                        ? `${eevReport.evaluation.operations.consulted.consulted} of ${eevReport.evaluation.operations.consulted.pushes} real changes were checked with Napier first.`
                        : "No changes have landed yet. Connect GitHub and this number appears."}
                    </p>
                  </div>

                  <div className="flex items-baseline gap-4">
                    <p className="text-muted-foreground w-24 shrink-0 text-[11px]">Is the guard right?</p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {eevReport.evaluation.operations.guard.value === null
                        ? "—"
                        : `${eevReport.evaluation.operations.guard.value}%`}
                    </p>
                    <p className="text-foreground/80 min-w-0 flex-1 text-[12px] leading-relaxed">
                      {eevReport.evaluation.operations.guard.coverage === "measured"
                        ? `Right ${eevReport.evaluation.operations.guard.correct} times out of ${eevReport.evaluation.operations.guard.resolved}, judged against what CI actually did.`
                        : "CI has not reported on enough changes yet."}
                    </p>
                  </div>

                  <div className="flex items-baseline gap-4">
                    <p className="text-muted-foreground w-24 shrink-0 text-[11px]">Does memory help?</p>
                    <p className="w-20 shrink-0 font-mono text-2xl font-semibold">
                      {eevReport.evaluation.operations.memory.value === null
                        ? "—"
                        : `${eevReport.evaluation.operations.memory.value > 0 ? "−" : "+"}${Math.abs(eevReport.evaluation.operations.memory.value)} pts`}
                    </p>
                    <p className="text-foreground/80 min-w-0 flex-1 text-[12px] leading-relaxed">
                      {eevReport.evaluation.operations.memory.coverage === "measured"
                        ? `Paths Napier learned from broke ${eevReport.evaluation.operations.memory.withMemory.breakRate}% of the time. Ones it never learned broke ${eevReport.evaluation.operations.memory.withoutMemory.breakRate}%.`
                        : "Not enough history on both sides to compare yet."}
                    </p>
                  </div>

                  <p className="text-muted-foreground text-[11px]">
                    {eevReport.evaluation.operations.loop.outcomes === 0
                      ? "The loop has not run yet: no CI outcome has arrived."
                      : `The loop ran ${eevReport.evaluation.operations.loop.outcomes} outcome(s) · guard retuned ${eevReport.evaluation.operations.loop.retuned} time(s) · ${eevReport.evaluation.operations.loop.inherited} lesson(s) inherited by agents.`}
                  </p>
                </div>
              )}

              {eevReport.consequence && eevReport.consequence.summary.learned > 0 && (
                <div>
                  <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                    Consequence memory
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    What the company already paid for. Every lesson below came from a reviewed
                    change and an observed CI or deploy outcome.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                    <span>
                      <strong className="font-mono">{eevReport.consequence.summary.learned}</strong>{" "}
                      learned lessons
                    </span>
                    <span>
                      <strong className="font-mono">
                        {eevReport.consequence.summary.protectedPaths}
                      </strong>{" "}
                      protected paths
                    </span>
                    <span>
                      <strong className="font-mono">{eevReport.consequence.summary.blindSpots}</strong>{" "}
                      blind spots
                    </span>
                    <span>
                      <strong className="font-mono">
                        {Math.round(eevReport.consequence.summary.averageConfidence * 100)}%
                      </strong>{" "}
                      avg confidence
                    </span>
                  </div>
                  {eevReport.consequence.topLessons.length > 0 && (
                    <ul className="mt-4 space-y-2">
                      {eevReport.consequence.topLessons.map((lesson) => (
                        <li key={`${lesson.repository}-${lesson.path ?? "-"}`} className="text-xs">
                          <span className="text-foreground font-medium">{lesson.title}</span>
                          <span className="text-muted-foreground"> · {lesson.lesson}</span>
                          <span className="text-muted-foreground font-mono">
                            {" "}
                            · {Math.round(lesson.confidence * 100)}% confidence
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {(eevSlo || eevMetering.length > 0) && (
                <div>
                  <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                    Service level
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                    <span>
                      <strong className="font-mono">
                        {eevSlo?.p95Ms === null || eevSlo?.p95Ms === undefined
                          ? "—"
                          : `${eevSlo.p95Ms}ms`}
                      </strong>{" "}
                      p95
                    </span>
                    <span>
                      <strong className="font-mono">
                        {eevSlo?.availability === null || eevSlo?.availability === undefined
                          ? "—"
                          : `${Math.round(eevSlo.availability * 100)}%`}
                      </strong>{" "}
                      availability
                    </span>
                    <span>
                      <strong className="font-mono">{eevSlo?.budget ?? "no data"}</strong> budget
                    </span>
                    {eevMetering.slice(0, 4).map((item) => (
                      <span key={item.metric}>
                        <strong className="font-mono">{item.quantity}</strong> {item.metric}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(eevBilling || eevInfrastructure) && (
                <div>
                  <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                    Infrastructure &amp; allocation
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                    {eevInfrastructure &&
                      Object.entries(eevInfrastructure.services).map(([name, service]) => (
                        <span key={name}>
                          <strong className="font-mono">{service.status}</strong> {name} ·{" "}
                          {service.backend}
                        </span>
                      ))}
                    {eevBilling && (
                      <>
                        <span>
                          <strong className="font-mono">${eevBilling.subtotal.toFixed(4)}</strong>{" "}
                          allocated
                        </span>
                        <span>
                          <strong className="font-mono">
                            {eevBilling.evidence.valueRatio === null
                              ? "—"
                              : `${eevBilling.evidence.valueRatio}x`}
                          </strong>{" "}
                          value ratio
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-muted-foreground mt-2 text-[10px]">
                    Allocation only — Napier does not charge or collect payments.
                  </p>
                </div>
              )}

              <div>
                <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                  Workspaces
                </p>
                <div className="mt-2">
                  {eevReport.workspaces.map((workspace) => (
                    <div
                      key={workspace.id}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border/40 py-2 text-[11px] last:border-b-0"
                    >
                      <span className="font-medium">{workspace.name}</span>
                      <span className="text-muted-foreground">
                        {workspace.repositories} repos · guard {workspace.guard}
                      </span>
                      <span className="text-muted-foreground ml-auto">
                        {workspace.inherited ? "inherited" : "overridden"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </section>
  );
}

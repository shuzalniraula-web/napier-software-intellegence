import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";
import { deriveProjectStatus } from "@/lib/project-status";
import { fetchOrgCached } from "@/lib/org-cache";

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

type Member = { github_login: string; role?: string; team_name?: string | null };

type Memory = { verifiedOutcomes: number; lessons: number } | null;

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
};

function areaOf(path: string | null) {
  if (!path) return null;
  const parts = path.replace(/\\/g, "/").split("/");
  const meaningful = parts.filter((part) => part && part !== "src" && part !== "app");
  return meaningful[0]?.replace(/\.[^.]+$/, "") ?? null;
}

async function readJson<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null;
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Counts up from 0 with an ease-out when the value lands. */
function AnimatedNumber({ value }: { value: number | string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (typeof value !== "number") return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 900);
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{typeof value === "number" ? n.toLocaleString() : value}</>;
}

export function WorkspaceCompany({
  workspaceId,
  workspaceName,
  signals,
  members,
  repositories,
}: {
  workspaceId: string;
  workspaceName?: string;
  signals: Signal[];
  members: Member[];
  repositories: { repository_full_name: string; ingestion_id: string | null }[];
}) {
  const [memory, setMemory] = useState<Memory>(null);
  const [org, setOrg] = useState<OrgDataView | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence`)
      .then((response) =>
        readJson<{
          scorecard?: { verifiedOutcomes?: number };
          summary?: { lessons?: number };
        }>(response),
      )
      .then((data) => {
        if (!active || !data) return;
        setMemory({
          verifiedOutcomes: data.scorecard?.verifiedOutcomes ?? 0,
          lessons: data.summary?.lessons ?? 0,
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

  const people = useMemo(() => {
    const actors = new Map<string, string | null>();
    for (const member of members)
      if (member.github_login) actors.set(member.github_login, member.role ?? null);
    for (const signal of signals)
      if (signal.actor && !actors.has(signal.actor)) actors.set(signal.actor, null);
    return [...actors.entries()].map(([login, role]) => ({ login, role }));
  }, [signals, members]);

  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const signal of signals) {
      const area = areaOf(signal.path);
      if (area) counts.set(area, (counts.get(area) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [signals]);

  const recentWork = useMemo(
    () =>
      signals
        .filter((signal) => signal.source === "github")
        .slice(0, 5)
        .map((signal) => ({
          id: signal.id,
          title: signal.title,
          actor: signal.actor,
          path: signal.path,
          repository: signal.repository_full_name,
        })),
    [signals],
  );

  const liveStatus = useMemo(
    () =>
      deriveProjectStatus({
        signals: signals.map((s) => ({
          source: s.source,
          sourceId: (s as { source_id?: string | null }).source_id ?? null,
          repositoryFullName: s.repository_full_name,
          path: s.path,
          severity: s.severity,
          occurredAt: s.occurred_at,
        })),
        openThreads: (org?.threads ?? []).filter((t) => t.state === "open").length,
        pendingBundles: org?.bundles.length ?? 0,
      }),
    [signals, org],
  );

  const stats = [
    {
      value: people.length,
      label: "People in one system",
      note:
        people
          .slice(0, 3)
          .map((person) => `@${person.login}`)
          .join(", ") || "Nobody yet",
    },
    {
      value: repositories.length,
      label: "Repositories, one memory",
      note: `One shared system, not ${repositories.length} separate ones.`,
    },
    {
      value: memory?.verifiedOutcomes ?? "—",
      label: "Verified outcomes",
      note: "Changes checked against what CI really did next.",
    },
    {
      value: memory?.lessons ?? "—",
      label: "Lessons the team owns",
      note: "What broke, what held, and where in the code.",
    },
  ];

  return (
    <section className="space-y-10">
      {workspaceName && (
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_TACTILE}
        >
          <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">Company</p>
          <h2 className="from-foreground to-foreground/45 mt-2 bg-gradient-to-br bg-clip-text text-4xl font-semibold tracking-tight text-transparent sm:text-5xl">
            {workspaceName}
          </h2>
        </motion.div>
      )}
      <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat, i) => (
          <motion.div
            key={stat.label}
            className="py-1"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING_TACTILE, delay: i * 0.07 }}
            whileHover={{ y: -3 }}
          >
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              {stat.label}
            </p>
            <p className="mt-2 text-4xl font-semibold tracking-tight">
              <AnimatedNumber value={stat.value} />
            </p>
            <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{stat.note}</p>
          </motion.div>
        ))}
      </div>

      {(liveStatus.lastActivityAt ||
        liveStatus.openThreads > 0 ||
        liveStatus.pendingBundles > 0) && (
        <section className="py-1">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Live status
            </p>
            <p className="text-[11px]">
              {liveStatus.shippedLast7Days} shipped this week · {liveStatus.openThreads} open thread
              {liveStatus.openThreads === 1 ? "" : "s"} · {liveStatus.pendingBundles} merge bundle
              {liveStatus.pendingBundles === 1 ? "" : "s"} waiting
              {liveStatus.feedbackSignals > 0
                ? ` · ${liveStatus.feedbackSignals} feedback signal${liveStatus.feedbackSignals === 1 ? "" : "s"}`
                : ""}
              {liveStatus.attentionSignals > 0
                ? ` · ${liveStatus.attentionSignals} needing attention`
                : ""}
            </p>
          </div>
          <p className="text-muted-foreground mt-1 text-[10px]">
            Automatic from commits, PRs and feedback — nothing to update by hand.
            {liveStatus.topAreas.length > 0 &&
              ` Most active: ${liveStatus.topAreas.map((a) => `${a.area} ×${a.count}`).join(", ")}.`}
          </p>
        </section>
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
                  <p className="text-[11px] font-medium">{unit?.name} — public contracts</p>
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

      <motion.section
        className="space-y-5 border-t border-border/60 pt-8"
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-40px" }}
        transition={SPRING_TACTILE}
      >
        <header>
          <h2 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Your team&apos;s work
          </h2>
        </header>

        <div className="grid gap-10 lg:grid-cols-2">
          <div className="py-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Contributors
            </p>
            {people.length ? (
              <ul className="mt-2 space-y-1.5">
                {people.slice(0, 8).map((person) => (
                  <li
                    key={person.login}
                    className="flex items-baseline justify-between gap-3 text-[11px] leading-relaxed"
                  >
                    <span className="truncate font-mono">@{person.login}</span>
                    {person.role ? (
                      <span className="text-muted-foreground shrink-0 text-[9px] tracking-normal capitalize">
                        {person.role.replace(/_/g, " ")}
                      </span>
                    ) : (
                      <span className="text-muted-foreground shrink-0 text-[9px] tracking-normal">
                        touched the code
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                Nobody yet. Invite the team and this fills in.
              </p>
            )}
          </div>

          <div className="py-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Repositories
            </p>
            {repositories.length ? (
              <ul className="mt-2 space-y-1.5">
                {repositories.map((repository) => (
                  <li
                    key={repository.repository_full_name}
                    className="flex items-baseline justify-between gap-3 text-[11px] leading-relaxed"
                  >
                    <span className="truncate font-mono">{repository.repository_full_name}</span>
                    <span className="text-muted-foreground shrink-0 text-[9px] tracking-normal">
                      {repository.ingestion_id ? "mapped" : "waiting to map"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                Add a repository and it becomes one node of the company system.
              </p>
            )}
          </div>
        </div>

        <div className="py-1 lg:col-span-2">
          <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Parts of the system being worked on
          </p>
          {areas.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {areas.map(([area, count]) => (
                <span
                  key={area}
                  className="border-border bg-surface rounded-lg border px-2 py-1 font-mono text-[11px]"
                >
                  {area} <span className="text-muted-foreground">×{count}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground mt-2 text-[11px]">
              No code activity yet. Connect a repository and the map fills in.
            </p>
          )}
        </div>

        {recentWork.length > 0 && (
          <div className="space-y-1.5 py-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              What moved recently
            </p>
            {recentWork.map((item) => (
              <p
                key={item.id}
                className="text-muted-foreground truncate text-[11px] leading-relaxed"
              >
                <span className="text-foreground">{item.title}</span>
                {item.actor ? ` · @${item.actor}` : ""}
                {item.path ? ` · ${item.path}` : ""}
                {item.repository ? ` · ${item.repository}` : ""}
              </p>
            ))}
          </div>
        )}
      </motion.section>
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";
import { deriveProjectStatus } from "@/lib/project-status";
import { fetchOrgCached } from "@/lib/org-cache";
import { fetchConsequenceCached } from "@/lib/consequence-cache";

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
  onOpenIssues,
}: {
  workspaceId: string;
  workspaceName?: string;
  signals: Signal[];
  members: Member[];
  repositories: { repository_full_name: string; ingestion_id: string | null }[];
  onOpenIssues?: () => void;
}) {
  const [memory, setMemory] = useState<Memory>(null);
  const [org, setOrg] = useState<OrgDataView | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EvidenceDetail | null>(null);

  useEffect(() => {
    let active = true;
    fetchConsequenceCached(workspaceId)
      .then((raw) => {
        if (!active) return;
        const data = raw as {
          scorecard?: { verifiedOutcomes?: number };
          summary?: { lessons?: number };
        };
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
          .join(", ") || "Nobody yet",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "People in one system",
        lines: people.map((person) => ({
          main: `@${person.login}`,
          meta: person.role ? person.role.replace(/_/g, " ") : "touched the code",
        })),
        empty: "Nobody yet. Invite the team and this fills in.",
      }),
    },
    {
      value: repositories.length,
      label: "Repositories, one memory",
      note: `One shared system, not ${repositories.length} separate ones.`,
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Repositories, one memory",
        lines: repositories.map((repository) => ({
          main: repository.repository_full_name,
          meta: repository.ingestion_id ? "mapped" : "waiting to map",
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
      value: memory?.lessons ?? "—",
      label: "Lessons the team owns",
      note: "What broke, what held, and where in the code.",
      open: (): EvidenceDetail => ({
        scope: "stats",
        title: "Lessons the team owns",
        lines:
          memory === null
            ? []
            : [
                {
                  main: `${memory.lessons} lesson${memory.lessons === 1 ? "" : "s"} from your own outcomes`,
                  meta: "counted from the consequence ledger",
                },
                {
                  main: "Each lesson with its evidence is listed in Consequence Memory.",
                  wrap: true,
                },
              ],
        empty: "No lessons yet. The first verified outcome creates the first one.",
      }),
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
        {stats.map((stat, i) => {
          const active = detail?.scope === "stats" && detail.title === stat.label;
          return (
            <motion.button
              key={stat.label}
              type="button"
              aria-expanded={active}
              onClick={() => setDetail(active ? null : stat.open())}
              className={`rounded-lg px-2 py-1 text-left transition-colors hover:bg-surface-2 ${active ? "bg-primary/5" : ""}`}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: i * 0.07 }}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.98 }}
            >
              <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
                {stat.label}
              </p>
              <p className="mt-2 text-4xl font-semibold tracking-tight">
                <AnimatedNumber value={stat.value} />
              </p>
              <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{stat.note}</p>
            </motion.button>
          );
        })}
      </div>
      {detail?.scope === "stats" && (
        <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
      )}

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

        {detail?.scope === "work" && (
          <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
        )}

        <div className="grid gap-10 lg:grid-cols-2">
          <div className="py-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Contributors
            </p>
            {people.length ? (
              <ul className="mt-2 space-y-1.5">
                {people.slice(0, 8).map((person) => (
                  <li key={person.login}>
                    <button
                      type="button"
                      onClick={() =>
                        setDetail({
                          scope: "work",
                          title: `@${person.login}`,
                          lines: signalLines(signals.filter((s) => s.actor === person.login)),
                          empty: "No recorded activity for this person yet.",
                        })
                      }
                      className="hover:text-foreground flex w-full items-baseline justify-between gap-3 py-0.5 text-left text-[11px] leading-relaxed transition-colors"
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
                    </button>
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
                  <li key={repository.repository_full_name}>
                    <button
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
                      className="hover:text-foreground flex w-full items-baseline justify-between gap-3 py-0.5 text-left text-[11px] leading-relaxed transition-colors"
                    >
                      <span className="truncate font-mono">{repository.repository_full_name}</span>
                      <span className="text-muted-foreground shrink-0 text-[9px] tracking-normal">
                        {repository.ingestion_id ? "mapped" : "waiting to map"}
                      </span>
                    </button>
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
                <button
                  key={area}
                  type="button"
                  onClick={() =>
                    setDetail({
                      scope: "work",
                      title: `${area} — ${count} recent change${count === 1 ? "" : "s"}`,
                      lines: signalLines(signals.filter((s) => areaOf(s.path) === area)),
                      empty: "No recorded activity in this area yet.",
                    })
                  }
                  className="border-border bg-surface hover:border-primary/40 rounded-lg border px-2 py-1 font-mono text-[11px] transition-colors"
                >
                  {area} <span className="text-muted-foreground">×{count}</span>
                </button>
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
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  const full = signals.find((s) => s.id === item.id);
                  setDetail({
                    scope: "work",
                    title: item.title,
                    lines: [
                      ...(full?.summary ? [{ main: full.summary, wrap: true }] : []),
                      {
                        main: [
                          item.actor ? `@${item.actor}` : "",
                          item.path ?? "",
                          item.repository ?? "",
                        ]
                          .filter(Boolean)
                          .join(" · "),
                        meta: full?.occurred_at?.slice(0, 10),
                      },
                    ],
                    empty: "No further detail recorded for this item.",
                  });
                }}
                className="text-muted-foreground hover:text-foreground block w-full truncate py-0.5 text-left text-[11px] leading-relaxed transition-colors"
              >
                <span className="text-foreground">{item.title}</span>
                {item.actor ? ` · @${item.actor}` : ""}
                {item.path ? ` · ${item.path}` : ""}
                {item.repository ? ` · ${item.repository}` : ""}
              </button>
            ))}
          </div>
        )}
      </motion.section>
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";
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

type Member = {
  github_login: string;
  role?: string;
  team_name?: string | null;
  technical_lead?: boolean | null;
  reports_to_github_user_id?: string | null;
  joined_at?: string | null;
};

type Memory = { verifiedOutcomes: number; lessonsLearned: number; lessonsTotal: number } | null;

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
  ];

  return (
    <section className="space-y-10">
      {workspaceName && (
        <div>
          <p className="text-muted-foreground font-mono text-[10px] tracking-[0.22em] uppercase">Company</p>
          <h2 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">{workspaceName}</h2>
        </div>
      )}
      <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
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

      <section className="space-y-5 border-t border-border/60 pt-8">
        <header>
          <h2 className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
            Team and repositories
          </h2>
        </header>

        {detail?.scope === "work" && (
          <EvidencePanel detail={detail} onClose={() => setDetail(null)} />
        )}

        <div className="grid gap-10 lg:grid-cols-2">
          <div className="py-1">
            <p className="text-muted-foreground font-mono text-[10px] font-medium tracking-[0.18em] uppercase">
              Team
            </p>
            {people.length ? (
              <ul className="mt-2 space-y-1.5">
                {people.map((person) => {
                  const personRepos = reposByMember.get(person.login) ?? [];
                  const lastActive = lastActivityByActor.get(person.login);
                  const meta = [
                    humanRole(person.role),
                    person.teamName,
                    person.technicalLead ? "tech lead" : null,
                    personRepos.length
                      ? `${personRepos.length} repo${personRepos.length === 1 ? "" : "s"} contributed`
                      : null,
                    person.joinedAt ? `joined ${person.joinedAt.slice(0, 10)}` : null,
                    lastActive ? `active ${lastActive.slice(0, 10)}` : "no recorded activity",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li key={person.login}>
                      <button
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
                        className="hover:text-foreground flex w-full items-baseline justify-between gap-3 py-0.5 text-left text-[11px] leading-relaxed transition-colors"
                      >
                        <span className="truncate font-mono">@{person.login}</span>
                        <span className="text-muted-foreground shrink-0 text-[9px] tracking-normal">
                          {meta}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                No members yet. Invite the team and this fills in.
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
                        {[
                          repository.ingestion_id ? "mapped" : "waiting to map",
                          repository.contributor_github_login
                            ? `@${repository.contributor_github_login}`
                            : null,
                          repository.added_at
                            ? `added ${repository.added_at.slice(0, 10)}`
                            : null,
                          `${signalCountByRepo.get(repository.repository_full_name) ?? 0} signals`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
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

      </section>
    </section>
  );
}

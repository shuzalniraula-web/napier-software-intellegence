import { useEffect, useMemo, useState } from "react";
import { Activity, Brain, Building2, GitPullRequest, ShieldCheck, UsersRound } from "lucide-react";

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

export function WorkspaceCompany({
  workspaceId,
  signals,
  members,
  repositories,
}: {
  workspaceId: string;
  signals: Signal[];
  members: Member[];
  repositories: { repository_full_name: string; ingestion_id: string | null }[];
}) {
  const [memory, setMemory] = useState<Memory>(null);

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

  const stats = [
    {
      icon: UsersRound,
      value: people.length,
      label: "people in one system",
      note:
        people
          .slice(0, 3)
          .map((person) => `@${person.login}`)
          .join(", ") || "Nobody yet",
      span: "",
    },
    {
      icon: Building2,
      value: repositories.length,
      label: "repositories, one memory",
      note: `One shared system, not ${repositories.length} separate ones.`,
      span: "",
    },
    {
      icon: ShieldCheck,
      value: memory?.verifiedOutcomes ?? "—",
      label: "verified outcomes",
      note: "Changes checked against what CI really did next.",
      span: "",
    },
    {
      icon: Brain,
      value: memory?.lessons ?? "—",
      label: "lessons the team owns",
      note: "What broke, what held, and where in the code.",
      span: "",
    },
  ];

  return (
    <section className="space-y-4">
      <header className="border-border bg-card/70 animate-rise space-y-2 rounded-2xl border p-5">
        <p className="text-primary font-mono text-[10px] tracking-normal">
          One memory for every person and every change
        </p>
        <h2 className="text-base font-semibold">
          Your team works in one system, not separate repositories
        </h2>
        <p className="text-muted-foreground max-w-3xl text-xs leading-relaxed">
          Every change is checked against the whole team's code — and what really happened is
          remembered for the next person who touches it.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div
              key={stat.label}
              className="border-border bg-background rounded-xl border px-4 py-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Icon className="text-primary size-3.5" />
                <span className="capitalize">{stat.label}</span>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight">{stat.value}</p>
              <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{stat.note}</p>
            </div>
          );
        })}
      </div>

      <section className="border-border bg-card/70 space-y-4 rounded-2xl border p-5">
        <header className="space-y-1">
          <p className="text-primary font-mono text-[10px] tracking-normal">
            One system, every contributor
          </p>
          <h2 className="text-base font-semibold">Your team's work, in one view</h2>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Whether you work alone or with a team, this is the same system: your repository is one
            part of it. A lead can see who touched what, and an engineer can see how their change
            fits the whole.
          </p>
        </header>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="border-border bg-background rounded-xl border px-4 py-3">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <UsersRound className="size-3.5" /> Contributors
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

          <div className="border-border bg-background rounded-xl border px-4 py-3">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <Building2 className="size-3.5" /> Repositories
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

        <div className="border-border bg-background rounded-xl border px-4 py-3 lg:col-span-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Activity className="size-3.5" /> Parts of the system being worked on
          </div>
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
          <div className="border-border bg-background space-y-1.5 rounded-xl border px-4 py-3">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <GitPullRequest className="size-3.5" /> What moved recently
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
      </section>
    </section>
  );
}

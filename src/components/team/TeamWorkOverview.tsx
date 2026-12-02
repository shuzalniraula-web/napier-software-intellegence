import { useMemo } from "react";
import { Activity, Building2, GitPullRequest, UsersRound } from "lucide-react";

/**
 * The team's work at a glance. Same view for a solo engineer and a lead:
 * the individual's repo is one node in the team's system, so nobody has to
 * translate between "my work" and "our work".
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

type Member = { github_login: string; role?: string };

function areaOf(path: string | null) {
  if (!path) return null;
  const parts = path.replace(/\\/g, "/").split("/");
  const meaningful = parts.filter((part) => part && part !== "src" && part !== "app");
  return meaningful[0]?.replace(/\.[^.]+$/, "") ?? null;
}

export function TeamWorkOverview({
  signals,
  members,
  repositories,
}: {
  signals: Signal[];
  members: Member[];
  repositories: { repository_full_name: string }[];
}) {
  const people = useMemo(() => {
    const actors = new Set<string>();
    for (const signal of signals) if (signal.actor) actors.add(signal.actor);
    for (const member of members) if (member.github_login) actors.add(member.github_login);
    return [...actors];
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

  return (
    <section className="border-border bg-card/50 mb-4 space-y-4 rounded-2xl border p-5">
      <header className="space-y-1">
        <p className="text-primary font-mono text-[10px] uppercase tracking-[0.2em]">
          One system, every contributor
        </p>
        <h2 className="text-base font-semibold">Your team's work, in one view</h2>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Whether you work alone or with a team, this is the same system: your repository is one part
          of it. A lead can see who touched what, and an engineer can see how their change fits the
          whole.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-border bg-background rounded-xl border px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <UsersRound className="size-3.5" /> Contributors
          </div>
          <p className="mt-2 text-2xl font-semibold">{people.length}</p>
          <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
            {people.slice(0, 3).join(", ") || "Nobody yet"}
            {people.length > 3 ? ` +${people.length - 3}` : ""}
          </p>
        </div>
        <div className="border-border bg-background rounded-xl border px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Building2 className="size-3.5" /> Repositories
          </div>
          <p className="mt-2 text-2xl font-semibold">{repositories.length}</p>
          <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
            One shared system, not {repositories.length} separate ones.
          </p>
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
      </div>

      {recentWork.length > 0 && (
        <div className="border-border bg-background space-y-1.5 rounded-xl border px-4 py-3">
          <p className="flex items-center gap-2 text-xs font-semibold">
            <GitPullRequest className="size-3.5" /> What moved recently
          </p>
          {recentWork.map((item) => (
            <p key={item.id} className="text-muted-foreground truncate text-[11px] leading-relaxed">
              <span className="text-foreground">{item.title}</span>
              {item.actor ? ` · @${item.actor}` : ""}
              {item.path ? ` · ${item.path}` : ""}
              {item.repository ? ` · ${item.repository}` : ""}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
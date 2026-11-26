import { useMemo } from "react";
import type { RepositorySnapshot } from "@/lib/repository-graph";

type Facet = { label: string; value: string; color: string };

/**
 * The graph, translated into a living model: six facets that are always read
 * from the connected repository evidence, never invented.
 */
export function LivingModelPanel({
  snapshot,
  teamRepos = 0,
}: {
  snapshot?: RepositorySnapshot | null;
  teamRepos?: number;
}) {
  const facets = useMemo<Facet[]>(() => {
    const analysis = snapshot?.analysis;
    const history = snapshot?.history;
    const commits = (snapshot?.commits?.length ?? 0) + (history?.commits?.length ?? 0);
    const pulls = (snapshot?.pull_requests?.length ?? 0) + (history?.pullRequests?.length ?? 0);
    return [
      { label: "Legacy", value: `${commits + pulls} records`, color: "var(--attention)" },
      {
        label: "Dependency",
        value: `${analysis?.stats?.internalEdges ?? snapshot?.dependency_graph?.edges?.length ?? 0} edges`,
        color: "var(--data)",
      },
      {
        label: "Context",
        value: `${analysis?.files?.length ?? snapshot?.files?.length ?? 0} files`,
        color: "var(--primary)",
      },
      {
        label: "Memory",
        value: `${snapshot?.issues?.length ?? 0} signals`,
        color: "var(--node-capability)",
      },
      {
        label: "Consequences",
        value: `${analysis?.cycles?.length ?? 0} cycles`,
        color: "var(--break)",
      },
      {
        label: "Intent",
        value: teamRepos ? `${teamRepos} team repos` : "one codebase",
        color: "var(--node-service)",
      },
    ];
  }, [snapshot, teamRepos]);

  return (
    <section className="border-border bg-card/55 relative overflow-hidden rounded-2xl border px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-2 border-border pr-3 sm:border-r">
          <span className="bg-primary animate-halo size-2 rounded-full" />
          <div>
            <p className="text-primary font-mono text-[9px] tracking-[0.2em] uppercase">
              Nykst system
            </p>
            <p className="text-[11px] font-semibold">Living model</p>
          </div>
        </div>
        {facets.map((facet) => (
          <div
            key={facet.label}
            className="border-border bg-surface/80 flex items-center gap-1.5 rounded-full border px-2.5 py-1"
          >
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ background: facet.color }}
            />
            <span className="text-[11px] font-medium">{facet.label}</span>
            <span className="text-muted-foreground text-[10px]">{facet.value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

import { useMemo } from "react";
import { useCoreAiMemory } from "@/lib/core-ai-memory";
import { buildRepoIntentBrief } from "@/lib/repo-intent";
import { getTeamPerspective, perspectiveForRole } from "@/lib/team-perspectives";
import type { RepositorySnapshot } from "@/lib/repository-graph";

/** Ambient briefing for the single-repository view — no question required. */
export function RepoIntentBrief({
  repository,
  snapshot,
  teamRole,
}: {
  repository: string;
  snapshot: RepositorySnapshot | null;
  teamRole?: string | undefined;
}) {
  const memory = useCoreAiMemory(repository);
  const perspective = getTeamPerspective(perspectiveForRole(teamRole ?? "staff_engineer"));
  const brief = useMemo(
    () =>
      buildRepoIntentBrief({
        snapshot,
        questions: memory.items
          .filter((item) => item.repository === repository)
          .slice(0, 20)
          .map((item) => ({
            question: item.question,
            created_at: new Date(item.createdAt).toISOString(),
          })),
        role: teamRole ?? "engineer",
        perspectiveId: perspective.id,
        perspectiveName: perspective.name,
        perspectiveFocus: perspective.focus,
      }),
    [snapshot, memory.items, repository, teamRole, perspective],
  );

  return (
    <section className="border-border bg-card/50 mx-2 rounded-xl border px-3 py-2 sm:mx-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-primary font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">
          Your briefing
        </span>
        <span className="text-muted-foreground text-[10px]">
          · {brief.perspective} · {brief.questionsRead} past questions · {brief.signalsRead} signals
        </span>
      </div>
      {brief.items.length ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {brief.items.map((item) => (
            <div key={item.id} className="border-border bg-background/60 min-w-0 flex-1 rounded-lg border px-2.5 py-1.5">
              <div className="flex items-center gap-2 text-[10px]">
                <span className="text-primary font-mono font-semibold">{item.id}</span>
                <span className="text-muted-foreground uppercase">{item.source}</span>
                {item.at > "1990" && (
                  <span className="text-muted-foreground ml-auto">{item.at.slice(0, 10)}</span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[11px] font-medium" title={item.title}>
                {item.title}
              </p>
              <p className="text-muted-foreground truncate text-[10px]" title={item.why}>
                ↳ {item.why}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground mt-1 text-[10px]">
          Nothing needs attention right now. Ask Nykst once and it will learn what matters here.
        </p>
      )}
    </section>
  );
}

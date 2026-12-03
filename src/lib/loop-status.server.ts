import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import { joinOutcomes } from "@/lib/consequence-ledger";
import { buildStages, loopVerdict, type LoopStageId } from "@/lib/loop-stages";

/**
 * The loop, as it actually happened — read from stored events, never narrated.
 *
 * Four stages make a nervous system: a change is checked (prediction), CI
 * reports what really happened (outcome), the guard retunes itself (lesson),
 * and an agent or human inherits it (inheritance). This module joins those
 * stored events into one chain so anyone can see which stages are running and
 * which have never fired.
 */

export type LoopStage = ReturnType<typeof buildStages>[number];

export type LoopLink = {
  at: string;
  stage: LoopStageId;
  repository: string;
  path: string | null;
  ref: string | null;
  detail: string;
};

export type LoopStatus = {
  repository: string;
  windowDays: number;
  stages: LoopStage[];
  links: LoopLink[];
  lessons: Array<{
    path: string | null;
    title: string;
    lesson: string;
    breaks: number;
    resolved: number;
    confidence: number;
    kind: string;
  }>;
  /** The one sentence a person can read: what the loop has done so far. */
  verdict: string;
  closed: boolean;
};

type EventRow = {
  event: string;
  props: Record<string, unknown>;
  created_at: string;
};

const STAGE_EVENTS: Record<LoopStageId, string[]> = {
  checked: ["change_reviewed"],
  outcome: ["change_outcome"],
  learned: ["guard_retuned"],
  inherited: ["lesson_inherited"],
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function latest(values: string[]): string | null {
  if (!values.length) return null;
  return values.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

/**
 * @param repository limits the chain to one repository; empty means the most
 *   recently analysed one, which is what a first-time visitor is looking at.
 */
export async function loadLoopStatus(repository: string): Promise<LoopStatus> {
  const client = supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        order(column: string, options: { ascending: boolean }): {
          limit(count: number): Promise<{ data: EventRow[] | null }>;
        };
      };
    };
  };

  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const { data } = await client
    .from("nykst_activation_events")
    .select("event, props, created_at")
    .order("created_at", { ascending: false })
    .limit(5_000);

  const rows = (data ?? []).filter((row) => Date.parse(row.created_at) >= Date.parse(since));
  const inRepo = rows.filter(
    (row) => !repository || str(row.props["repository"]) === repository,
  );

  const pick = (id: LoopStageId) =>
    inRepo.filter((row) => STAGE_EVENTS[id].includes(row.event));

  const counts = { checked: 0, outcome: 0, learned: 0, inherited: 0 } as Record<
    LoopStageId,
    number
  >;
  const lastAt = { checked: null, outcome: null, learned: null, inherited: null } as Record<
    LoopStageId,
    string | null
  >;
  for (const id of ["checked", "outcome", "learned", "inherited"] as LoopStageId[]) {
    const matching = pick(id);
    counts[id] = matching.length;
    lastAt[id] = latest(matching.map((row) => row.created_at));
  }
  const stages = buildStages(counts, lastAt);

  // The chain: for every CI outcome, the prediction it resolved, and whether a
  // retune and an inheritance followed it. Joining is done on the shared commit
  // sha, so a link is evidence rather than a story.
  const predictions = pick("checked").map((row) => ({
    at: row.created_at,
    props: {
      repository: str(row.props["repository"]) ?? "",
      path: str(row.props["path"]) ?? undefined,
      ref: str(row.props["ref"]) ?? undefined,
      verdict: "clear" as const,
      score: 0,
    },
  }));
  const outcomes = pick("outcome").map((row) => ({
    at: row.created_at,
    props: {
      repository: str(row.props["repository"]) ?? "",
      eventType: str(row.props["eventType"]) ?? "",
      severity: str(row.props["severity"]) ?? "",
      summary: str(row.props["summary"]) ?? "",
      ref: str(row.props["ref"]),
      paths: Array.isArray(row.props["paths"]) ? (row.props["paths"] as string[]) : [],
    },
  }));
  const joined = joinOutcomes(predictions, outcomes);

  const retuneRows = pick("learned");
  const inheritRows = pick("inherited");

  const links: LoopLink[] = joined
    .filter((entry) => entry.outcome !== null)
    .map((entry) => {
      const outcomeAt = Date.parse(entry.at) >= 0 ? entry.at : new Date(0).toISOString();
      const path = entry.prediction.path ?? null;
      const ref = entry.prediction.ref ?? entry.outcome?.ref ?? null;
      // A retune only counts as learning from this outcome if it happened after it,
      // on the same path. A retune that pre-dates the outcome cannot have learned
      // from it — saying otherwise would be the story the product refuses to tell.
      const retuneForPath = retuneRows.filter(
        (row) => path && str(row.props["path"]) === path,
      );
      const retunedAfter = retuneForPath.some(
        (row) => Date.parse(row.created_at) >= Date.parse(outcomeAt) - 60_000,
      );
      const retunedBefore = retuneForPath.some(
        (row) => Date.parse(row.created_at) < Date.parse(outcomeAt),
      );
      const followedInherit = inheritRows.some((row) => {
        const inheritPath = str(row.props["path"]);
        const inheritRef = str(row.props["ref"]);
        return (
          Date.parse(row.created_at) >= Date.parse(outcomeAt) - 60_000 &&
          ((path && inheritPath === path) || (ref && inheritRef === ref))
        );
      });
      const learned = retunedAfter
        ? "the guard retuned from it."
        : retunedBefore
          ? `the guard retuned this path earlier, on ${new Date(
              retuneForPath
                .map((row) => row.created_at)
                .reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a)),
            ).toLocaleDateString()}.`
          : "the guard has not retuned this path yet.";
      return {
        at: outcomeAt,
        stage: "outcome" as LoopStageId,
        repository: entry.prediction.repository,
        path,
        ref,
        detail: `CI resolved the prediction; ${learned}${
          followedInherit ? " The lesson was inherited by a person or agent." : ""
        }`,
      };
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 12);

  const workspaceIds = [
    ...new Set(
      (
        await supabaseAdmin
          .from("team_workspace_repositories")
          .select("workspace_id")
          .eq("repository_full_name", repository)
          .limit(6)
      ).data?.map((row) => String(row.workspace_id)) ?? [],
    ),
  ];
  const lessons = (
    await Promise.all(workspaceIds.map((id) => loadConsequenceLessons(id).catch(() => [])))
  )
    .flat()
    .filter((lesson) => lesson.resolved > 0)
    .sort((a, b) => b.resolved - a.resolved)
    .slice(0, 6)
    .map((lesson) => ({
      path: lesson.path,
      title: lesson.title,
      lesson: lesson.lesson,
      breaks: lesson.breaks,
      resolved: lesson.resolved,
      confidence: lesson.confidence,
      kind: lesson.kind,
    }));

  const { closed, verdict } = loopVerdict(stages);

  return { repository, windowDays: 45, stages, links, lessons, verdict, closed };
}
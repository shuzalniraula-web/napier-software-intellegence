/** Pure stage logic for the loop, so the wording is locked by tests. */

export type LoopStageId = "checked" | "outcome" | "learned" | "inherited";

export type LoopStageSpec = { id: LoopStageId; label: string; plain: string; next: string };

export const LOOP_STAGES: LoopStageSpec[] = [
  {
    id: "checked",
    label: "Checked",
    plain: "A change was checked with Napier before it landed.",
    next: "Gate a change with Napier before you push.",
  },
  {
    id: "outcome",
    label: "CI reported",
    plain: "CI told Napier what actually happened to that change.",
    next: "Merge a gated change and let CI report on the same commit.",
  },
  {
    id: "learned",
    label: "Guard learned",
    plain: "The guard retuned itself from the real outcome.",
    next: "Nothing to do: the guard retunes itself when CI reports.",
  },
  {
    id: "inherited",
    label: "Inherited",
    plain: "A person or agent read the lesson before changing that path.",
    next: "Ask Napier for the consequence of that path — the lesson is waiting.",
  },
];

export type LoopStageView = LoopStageSpec & {
  count: number;
  lastAt: string | null;
  running: boolean;
};

export function loopVerdict(stages: LoopStageView[]): { verdict: string; closed: boolean } {
  const running = stages.filter((stage) => stage.running).length;
  if (running === stages.length)
    return {
      closed: true,
      verdict:
        "The loop is closing: changes are checked, CI reports, the guard retunes, and people inherit the lesson.",
    };
  if (running === 0)
    return {
      closed: false,
      verdict:
        "Nothing has happened yet. Connect a repository, gate a change, and let CI report.",
    };
  const waiting = stages
    .filter((stage) => !stage.running)
    .map((stage) => stage.label.toLowerCase())
    .join(", ");
  return {
    closed: false,
    verdict: `The loop is partly running: ${waiting} have not fired yet.`,
  };
}

export function buildStages(
  counts: Record<LoopStageId, number>,
  lastAt: Record<LoopStageId, string | null>,
): LoopStageView[] {
  return LOOP_STAGES.map((stage) => ({
    ...stage,
    count: counts[stage.id] ?? 0,
    lastAt: lastAt[stage.id] ?? null,
    running: (counts[stage.id] ?? 0) > 0,
  }));
}
import type { CoworkAgentProfile } from "@/lib/cowork";

/**
 * Economy mode: the graph and five pillars are paid for once, then one provider
 * call plays all agent roles. Deep mode keeps the original per-agent calls.
 */

const MARKER = /<<<AGENT:([a-zA-Z0-9_-]+)>>>\s*([\s\S]*?)<<<END>>>/g;

export type BatchedSourceFile = { path: string; text: string };

export function batchedPrompt(input: {
  question: string;
  scope: string;
  agents: CoworkAgentProfile[];
  pillarContexts: Partial<Record<string, string>>;
  sourceFiles: BatchedSourceFile[];
  extra?: string;
}) {
  const evidence = Object.entries(input.pillarContexts)
    .filter(([, value]) => Boolean(value))
    .map(([pillar, value]) => `[${pillar}]\n${value}`)
    .join("\n\n");
  const files = input.sourceFiles
    .map((file) => `[${file.path}]\n${file.text}`)
    .join("\n\n");
  const agents = input.agents
    .map(
      (agent, index) =>
        `${index + 1}. id=${agent.id} name=${agent.name} pillars=${agent.pillars.join(",")}\n   task: ${agent.task}`,
    )
    .join("\n");
  return [
    "You are Napier Co Work in ECONOMY mode.",
    "The repository evidence below is supplied once. Use it for EVERY agent; do not restate it in full.",
    "Produce ONE short, evidence-backed report for EACH agent. Never invent facts or citations.",
    input.extra ? `Perspective: ${input.extra}` : "",
    `USER TASK: ${input.question}`,
    `GRAPH SCOPE: ${input.scope}`,
    `SHARED EVIDENCE:\n${evidence || "No pillar evidence supplied."}`,
    `SOURCE FILES:\n${files || "No source files supplied."}`,
    `AGENTS:\n${agents}`,
    "Return each report between exact markers, one per agent, in this format:",
    "<<<AGENT:agent-id>>>\nreport\n<<<END>>>",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function parseBatchedReports(text: string, agents: CoworkAgentProfile[]) {
  const valid = new Set(agents.map((agent) => agent.id));
  const reports = new Map<string, string>();
  for (const match of text.matchAll(MARKER)) {
    const id = match[1];
    if (id && valid.has(id) && !reports.has(id)) reports.set(id, match[2]!.trim());
  }
  return reports;
}

export function economySynthesis(
  agents: CoworkAgentProfile[],
  reports: Map<string, string>,
) {
  const lines = agents
    .filter((agent) => reports.has(agent.id))
    .map((agent) => {
      const summary = reports
        .get(agent.id)!
        .split(/\n+/)
        .filter(Boolean)
        .slice(0, 2)
        .join(" ")
        .slice(0, 240);
      return `- ${agent.name}: ${summary}`;
    });
  return [
    `Economy synthesis from ${lines.length} agent report(s). No additional model call was used.`,
    ...lines,
    "Verify cited evidence in the graph before acting.",
  ].join("\n");
}

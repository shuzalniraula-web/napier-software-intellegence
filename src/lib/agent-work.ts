/**
 * Per-agent answer + work file.
 *
 * Agents stay prose-first. The work file is built only from evidence, source
 * paths and code the agent actually produced — it never claims a change that
 * did not happen.
 */

export type WorkEvidence = { pillar: string; summary: string };
export type AgentWorkArtifact = {
  agentId: string;
  agentName: string;
  pillars: string[];
  evidence: WorkEvidence[];
  sources: string[];
  unavailable: string[];
  code: string[];
  changedFiles: string[];
  repository: string | null;
  targetPath: string | null;
  note: string;
};

const PILLAR_LABELS: Record<string, string> = {
  code_analysis: "Code",
  architecture: "Architecture",
  impact: "Impact",
  history: "History",
  memory: "Memory",
};

function trim(value: string, max: number) {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Turns a model report into a readable answer without markdown scaffolding. */
export function plainEnglish(report: string, max = 2400) {
  const cleaned = report
    .replace(/```[a-zA-Z0-9_-]*\n[\s\S]*?```/g, "")
    .replace(/<<<[^>]*>>>/g, "")
    .split("\n")
    .map((line) => line.replace(/^\s{0,3}#{1,6}\s*/, "").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max).trimEnd()}…` : cleaned;
}

function summarizeContext(value: string) {
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return trim(value, 180);
    const parts: string[] = [];
    for (const [key, entry] of Object.entries(parsed)) {
      if (Array.isArray(entry)) parts.push(`${key}: ${entry.length}`);
      else if (typeof entry === "number") parts.push(`${key}: ${entry}`);
      else if (typeof entry === "string" && parts.length < 4) parts.push(trim(entry, 90));
    }
    return trim(parts.join(" · ") || "no structured evidence", 220);
  } catch {
    return trim(value, 180);
  }
}

function sourcePaths(paths: unknown) {
  if (!Array.isArray(paths)) return [];
  return paths
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        return typeof record["path"] === "string"
          ? record["path"]
          : typeof record["repository"] === "string" && typeof record["path"] === "string"
            ? `${record["repository"]}:${record["path"]}`
            : "";
      }
      return "";
    })
    .filter(Boolean)
    .slice(0, 24);
}

function codeBlocks(report: string) {
  return [...report.matchAll(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g)]
    .map((match) => match[1]!.trim())
    .filter(Boolean)
    .slice(0, 2)
    .map((block) => (block.length > 4000 ? `${block.slice(0, 4000)}…` : block));
}

/** Builds the bounded work file shown under an agent's answer. */
export function buildAgentWorkArtifact(args: {
  agentId: string;
  agentName: string;
  pillars: string[];
  answer: string;
  pillarContexts?: Partial<Record<string, string>> | undefined;
  sourcePaths?: unknown;
  unavailable?: unknown;
  repository?: string | null;
}): AgentWorkArtifact {
  const evidence = args.pillars
    .map((pillar) => {
      const context = args.pillarContexts?.[pillar];
      if (!context) return null;
      return {
        pillar: PILLAR_LABELS[pillar] ?? pillar,
        summary: summarizeContext(context),
      };
    })
    .filter((item): item is WorkEvidence => item !== null)
    .slice(0, 5);

  const code = codeBlocks(args.answer);
  const firstSource = sourcePaths(args.sourcePaths)[0] ?? "";
  return {
    agentId: args.agentId,
    agentName: args.agentName,
    repository: args.repository ?? null,
    targetPath: firstSource.replace(/^[^/]+\/[^/]+:/, "") || null,
    pillars: args.pillars.map((pillar) => PILLAR_LABELS[pillar] ?? pillar),
    evidence,
    sources: sourcePaths(args.sourcePaths),
    unavailable: sourcePaths(args.unavailable).slice(0, 8),
    code,
    changedFiles: [],
    note: code.length
      ? "Code shown below was proposed in the answer. No repository file was written by this run."
      : "Read-only analysis from connected evidence. No repository file was written by this run.",
  };
}

/** Plain-text file the user can copy or download. */
export function workFileText(artifact: AgentWorkArtifact, answer: string) {
  const lines = [
    `${artifact.agentName} — work file`,
    "",
    "ANSWER",
    plainEnglish(answer),
    "",
    "WHAT THIS AGENT USED",
    ...(artifact.evidence.length
      ? artifact.evidence.map((item) => `- ${item.pillar}: ${item.summary}`)
      : ["- No structured evidence was supplied to this agent."]),
    "",
    "SOURCE FILES",
    ...(artifact.sources.length ? artifact.sources.map((path) => `- ${path}`) : ["- None verified."]),
    ...(artifact.code.length ? ["", "CODE", ...artifact.code] : []),
    "",
    artifact.note,
  ];
  return lines.join("\n");
}

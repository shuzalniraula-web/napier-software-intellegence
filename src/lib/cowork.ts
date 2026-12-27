export const COWORK_PILLARS = [
  { id: "code_analysis", label: "Code Analysis" },
  { id: "architecture", label: "Architecture" },
  { id: "impact", label: "Impact" },
  { id: "history", label: "History" },
  { id: "memory", label: "Memory" },
] as const;

export type CoworkPillarId = (typeof COWORK_PILLARS)[number]["id"];
export type CoworkAgentProfile = {
  id: string;
  name: string;
  task: string;
  pillars: CoworkPillarId[];
};

/**
 * Agent fan-out is user-driven: there is no product-imposed agent count limit.
 * The practical bound is the request body size enforced by each API route.
 */
export const COWORK_MAX_AGENTS = Number.MAX_SAFE_INTEGER;
export const COWORK_MAX_TASK_CHARS = 1400;
export const COWORK_MAX_CONTEXT_CHARS = 90_000;

/**
 * Baseline parallelism. Large rosters scale up to keep a 1000-agent run
 * practical; small rosters stay gentle on the user's provider quota.
 */
export const COWORK_AGENT_CONCURRENCY = 6;
export const COWORK_MAX_CONCURRENCY = 32;

export function coworkConcurrency(agentCount: number) {
  return Math.max(
    1,
    Math.min(COWORK_MAX_CONCURRENCY, Math.max(COWORK_AGENT_CONCURRENCY, Math.ceil(agentCount / 8))),
  );
}

/** Longest wall-clock budget a single Co Work run may take. */
export const COWORK_RUN_DEADLINE_CEILING_MS = 1_800_000;

/**
 * Every agent gets its own time budget. There is no magic "four agents"
 * threshold and no roster cap — a 1000-agent run simply gets a longer budget.
 */
export function coworkRunDeadlineMs(agentCount: number, baseMs = 90_000) {
  const perAgentMs = Math.max(0, agentCount) * 6_000;
  return Math.min(COWORK_RUN_DEADLINE_CEILING_MS, baseMs + perAgentMs);
}

/**
 * Runs an async worker over items with a bounded number of in-flight tasks.
 * Used so an unlimited agent roster executes in waves instead of opening a
 * provider call for every agent simultaneously.
 */
export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const lanes = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await worker(items[index]!, index);
      }
    }),
  );
}

export const DEFAULT_COWORK_AGENTS: CoworkAgentProfile[] = [
  {
    id: "system-archaeologist",
    name: "System Archaeologist",
    task: "Trace the system's documented design intent, historical constraints, and architectural boundaries. Separate what the repository proves from what remains unknown.",
    pillars: ["architecture", "history", "memory"],
  },
  {
    id: "defect-hunter",
    name: "Defect Hunter",
    task: "Look for concrete logic defects, risky code paths, broken assumptions, and missing tests in the selected scope. Only report issues that have direct evidence; include path and line references when available.",
    pillars: ["code_analysis", "impact", "history"],
  },
  {
    id: "solution-architect",
    name: "Solution Architect",
    task: "Recommend the smallest safe, testable solution to the user's request. Explain affected modules, tests to run, and any rollout or compatibility risks grounded in the supplied evidence.",
    pillars: ["code_analysis", "architecture", "impact", "history", "memory"],
  },
];

export type CoworkRunMode = "economy" | "deep";

type CoworkRequest = {
  question: string;
  repositoryFullName: string;
  nodeId: string;
  relatedNodeIds: string[];
  agents: CoworkAgentProfile[];
  memoryTurns: { q: string; a: string }[];
  mode: CoworkRunMode;
  /** Jarvis coordinator synthesis after the agents report. Defaults on. */
  synthesize: boolean;
};

type ValidationResult = { ok: true; value: CoworkRequest } | { ok: false; error: string };

export type TeamCoworkRequest = {
  question: string;
  repositoryNames: string[];
  agents: CoworkAgentProfile[];
  mode: CoworkRunMode;
  /** Jarvis coordinator synthesis after the agents report. Defaults on. */
  synthesize: boolean;
};

type TeamValidationResult = { ok: true; value: TeamCoworkRequest } | { ok: false; error: string };

const PILLAR_IDS = new Set<string>(COWORK_PILLARS.map((pillar) => pillar.id));
const AGENT_ID = /^[a-zA-Z0-9_-]{1,48}$/;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._@/-]{1,300}$/;
const REPOSITORY_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function isSafeCoworkSourcePath(path: string) {
  return (
    SAFE_PATH.test(path) &&
    !path.split("/").some((part) => part.startsWith(".env")) &&
    !/(^|\/)(?:secrets?|credentials?)(?:\/|\.|$)|\.(?:pem|key)$/i.test(path) &&
    !/(^|\/)(?:\.npmrc|\.netrc|\.pypirc|id_rsa|id_dsa|id_ecdsa|id_ed25519|service-account\.json)$/i.test(
      path,
    )
  );
}

export function validateCoworkRequest(input: unknown): ValidationResult {
  if (!isRecord(input)) return { ok: false, error: "Invalid Co Work request." };

  const question = cleanText(input["question"], 4000);
  const mode: CoworkRunMode = input["mode"] === "economy" ? "economy" : "deep";
  const synthesize = input["synthesize"] !== false;
  const repositoryFullName = cleanText(input["repositoryFullName"], 220);
  const nodeId = cleanText(input["nodeId"], 4096);
  if (!question) return { ok: false, error: "Write a task for the agents first." };
  if (!REPOSITORY_NAME.test(repositoryFullName) || !nodeId)
    return { ok: false, error: "A connected repository and selected graph node are required." };

  const rawAgents = input["agents"];
  if (!Array.isArray(rawAgents) || rawAgents.length < 1)
    return { ok: false, error: "Choose at least one agent." };

  const agents: CoworkAgentProfile[] = [];
  const seenIds = new Set<string>();
  for (const rawAgent of rawAgents) {
    if (!isRecord(rawAgent)) return { ok: false, error: "Each agent needs a valid profile." };
    const id = cleanText(rawAgent["id"], 48);
    const name = cleanText(rawAgent["name"], 48);
    const task = cleanText(rawAgent["task"], COWORK_MAX_TASK_CHARS);
    const rawPillars = rawAgent["pillars"];
    if (!AGENT_ID.test(id) || seenIds.has(id))
      return {
        ok: false,
        error: "Agent IDs must be unique and contain only letters, numbers, _ or -.",
      };
    if (!name || !task) return { ok: false, error: "Every agent needs a name and a task." };
    if (!Array.isArray(rawPillars))
      return { ok: false, error: "Choose at least one intelligence pillar for every agent." };
    const pillars = [
      ...new Set(
        rawPillars.filter(
          (pillar): pillar is CoworkPillarId =>
            typeof pillar === "string" && PILLAR_IDS.has(pillar),
        ),
      ),
    ];
    if (!pillars.length)
      return { ok: false, error: "Choose at least one valid intelligence pillar for every agent." };
    seenIds.add(id);
    agents.push({ id, name, task, pillars });
  }

  const rawRelated = input["relatedNodeIds"];
  if (!Array.isArray(rawRelated) || rawRelated.length > 30)
    return {
      ok: false,
      error: "The selected graph scope is invalid. Refresh the graph and try again.",
    };
  const relatedNodeIds: string[] = [];
  for (const value of rawRelated) {
    const id = cleanText(value, 4096);
    if (!id || relatedNodeIds.includes(id))
      return {
        ok: false,
        error: "The selected graph scope is invalid. Refresh the graph and try again.",
      };
    relatedNodeIds.push(id);
  }

  const rawMemory = input["memoryTurns"];
  if (!Array.isArray(rawMemory) || rawMemory.length > 6)
    return { ok: false, error: "Co Work memory must contain at most 6 recent turns." };
  const memoryTurns: { q: string; a: string }[] = [];
  let memoryChars = 0;
  for (const value of rawMemory) {
    if (!isRecord(value)) return { ok: false, error: "Co Work memory is invalid." };
    const q = cleanText(value["q"], 600);
    const a = cleanText(value["a"], 1200);
    memoryChars += q.length + a.length;
    if (memoryChars > 10_000) return { ok: false, error: "Selected Co Work memory is too large." };
    memoryTurns.push({ q, a });
  }

  return {
    ok: true,
    value: { question, repositoryFullName, nodeId, relatedNodeIds, agents, memoryTurns, mode, synthesize },
  };
}

/** Validates a company-wide run while reusing the single-repository agent rules. */
export function validateTeamCoworkRequest(input: unknown): TeamValidationResult {
  if (!isRecord(input)) return { ok: false, error: "Invalid workspace Co Work request." };
  const question = cleanText(input["question"], 4000);
  const mode: CoworkRunMode = input["mode"] === "economy" ? "economy" : "deep";
  const synthesize = input["synthesize"] !== false;
  if (!question) return { ok: false, error: "Write a task for the agents first." };
  const rawRepositories = input["repositoryNames"];
  const MAX_TEAM_COWORK_REPOSITORIES = 100;
  if (
    !Array.isArray(rawRepositories) ||
    rawRepositories.length < 1 ||
    rawRepositories.length > MAX_TEAM_COWORK_REPOSITORIES
  )
    return {
      ok: false,
      error: `Choose between 1 and ${MAX_TEAM_COWORK_REPOSITORIES} shared repositories for this run.`,
    };
  const repositoryNames: string[] = [];
  for (const value of rawRepositories) {
    const name = cleanText(value, 220);
    if (!REPOSITORY_NAME.test(name) || repositoryNames.includes(name))
      return { ok: false, error: "Choose unique, valid shared repository names." };
    repositoryNames.push(name);
  }
  const validatedAgents = validateCoworkRequest({
    question,
    repositoryFullName: repositoryNames[0],
    nodeId: "workspace",
    relatedNodeIds: [],
    agents: input["agents"],
    memoryTurns: [],
  });
  if (!validatedAgents.ok) return validatedAgents;
  return {
    ok: true,
    value: { question, repositoryNames, agents: validatedAgents.value.agents, mode, synthesize },
  };
}

/** Keeps browser-persisted agent settings small and strips every unrecognized field. */
export function normalizeCoworkProfiles(input: unknown): CoworkAgentProfile[] {
  if (!Array.isArray(input))
    return DEFAULT_COWORK_AGENTS.map((agent) => ({ ...agent, pillars: [...agent.pillars] }));
  const profiles: CoworkAgentProfile[] = [];
  const ids = new Set<string>();
  for (const value of input) {
    if (!isRecord(value)) continue;
    const id = cleanText(value["id"], 48);
    const name = cleanText(value["name"], 48);
    const task = cleanText(value["task"], COWORK_MAX_TASK_CHARS);
    const rawPillars = Array.isArray(value["pillars"]) ? value["pillars"] : [];
    const pillars = [
      ...new Set(
        rawPillars.filter(
          (pillar): pillar is CoworkPillarId =>
            typeof pillar === "string" && PILLAR_IDS.has(pillar),
        ),
      ),
    ];
    if (!AGENT_ID.test(id) || ids.has(id) || !name || !task || !pillars.length) continue;
    ids.add(id);
    profiles.push({ id, name, task, pillars });
  }
  return profiles.length
    ? profiles
    : DEFAULT_COWORK_AGENTS.map((agent) => ({ ...agent, pillars: [...agent.pillars] }));
}

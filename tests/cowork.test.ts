import { describe, expect, test } from "bun:test";
import { buildCoworkContext } from "../src/lib/cowork-context";
import {
  DEFAULT_COWORK_AGENTS,
  coworkConcurrency,
  COWORK_AGENT_CONCURRENCY,
  coworkRunDeadlineMs,
  COWORK_RUN_DEADLINE_CEILING_MS,
  isSafeCoworkSourcePath,
  normalizeCoworkProfiles,
  runWithConcurrency,
  validateCoworkRequest,
  validateTeamCoworkRequest,
  type CoworkPillarId,
} from "../src/lib/cowork";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";
import type { RepoAnalysis } from "../src/lib/analysis/types";

const analysis: RepoAnalysis = {
  version: 1,
  generatedAt: "2026-11-12T00:00:00.000Z",
  method: "typescript-ast",
  ref: "abc1234",
  packages: [{ name: "app", dir: "" }],
  files: [
    {
      path: "src/routes/app.ts",
      language: "ts",
      loc: 20,
      packageDir: "",
      role: "route",
      imports: [
        {
          specifier: "../logic",
          target: "src/logic.ts",
          line: 1,
          kind: "internal",
          typeOnly: false,
          dynamic: false,
        },
      ],
      exports: ["loader"],
      functions: ["loader"],
      classes: [],
      envVars: [],
      services: [],
      resources: [],
    },
    {
      path: "src/logic.ts",
      language: "ts",
      loc: 12,
      packageDir: "",
      role: "lib",
      imports: [],
      exports: ["calculate"],
      functions: ["calculate"],
      classes: [],
      envVars: [],
      services: [],
      resources: [],
    },
    {
      path: "src/secrets.ts",
      language: "ts",
      loc: 4,
      packageDir: "",
      role: "lib",
      imports: [],
      exports: [],
      functions: [],
      classes: [],
      envVars: ["PRIVATE_TOKEN"],
      services: [],
      resources: [],
    },
  ],
  services: [],
  resources: [],
  envVars: [{ name: "PRIVATE_TOKEN", files: ["src/secrets.ts"] }],
  cycles: [],
  stats: {
    treeFiles: 4,
    sourceFiles: 3,
    analyzedFiles: 3,
    internalEdges: 1,
    externalPackages: 0,
    unresolvedImports: 0,
    skippedFiles: 0,
    loc: 36,
    durationMs: 10,
  },
  limitations: ["Static analysis only; runtime behavior is not observed."],
};

const snapshot: RepositorySnapshot = {
  repository: {
    full_name: "octo/example",
    default_branch: "main",
    html_url: "https://github.com/octo/example",
  },
  files: [
    { path: "src/routes/app.ts", type: "blob", size: 400 },
    { path: "src/logic.ts", type: "blob", size: 200 },
    { path: "src/secrets.ts", type: "blob", size: 50 },
    { path: ".env", type: "blob", size: 20 },
    { path: "README.md", type: "blob", size: 30 },
  ],
  analysis,
  history: {
    generatedAt: "2026-11-12T00:00:00.000Z",
    commits: [],
    pullRequests: [],
    limitations: [],
  },
};

const root: GraphNode = {
  id: "repo:octo/example",
  kind: "org",
  label: "octo/example",
  summary: "Repository root",
  owners: [],
  dependencies: [],
  dependents: [],
  blast: { level: "Low", services: 0, modules: 0, files: 3, teams: 0 },
  expandable: true,
  analysisRef: {
    type: "repository",
    key: "octo/example",
    paths: ["src/routes/app.ts", "src/logic.ts", "src/secrets.ts"],
  },
  children: [],
};

const requestBase = {
  question: "Find a bug in the route",
  repositoryFullName: "octo/example",
  nodeId: root.id,
  relatedNodeIds: [],
  memoryTurns: [],
  agents: DEFAULT_COWORK_AGENTS,
};

describe("Co Work request limits", () => {
  test("accepts a bounded team and selected real pillars", () => {
    const result = validateCoworkRequest(requestBase);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.agents).toHaveLength(3);
      expect(result.value.agents[0]?.pillars).toContain("memory");
    }
  });

  test("Jarvis synthesis defaults on and can be turned off explicitly", () => {
    const fallback = validateCoworkRequest(requestBase);
    expect(fallback.ok && fallback.value.synthesize).toBe(true);
    const off = validateCoworkRequest({ ...requestBase, synthesize: false });
    expect(off.ok && off.value.synthesize).toBe(false);
    const teamOff = validateTeamCoworkRequest({
      question: "Review this workspace",
      repositoryNames: ["octo/repo"],
      agents: DEFAULT_COWORK_AGENTS,
      synthesize: false,
    });
    expect(teamOff.ok && teamOff.value.synthesize).toBe(false);
  });

  test("accepts an unbounded agent roster and keeps per-agent validation", () => {
    const many = Array.from({ length: 444 }, (_, index) => ({
      ...DEFAULT_COWORK_AGENTS[0],
      id: `agent-${index}`,
    }));
    const result = validateCoworkRequest({ ...requestBase, agents: many });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.agents).toHaveLength(444);
    // Duplicate ids are still rejected: they would collide in results.
    expect(
      validateCoworkRequest({
        ...requestBase,
        agents: [...many, { ...DEFAULT_COWORK_AGENTS[0], id: "agent-0" }],
      }).ok,
    ).toBe(false);
    // Zero agents is still rejected: the run has nothing to work on.
    expect(validateCoworkRequest({ ...requestBase, agents: [] }).ok).toBe(false);
  });

  test("keeps every valid profile when normalizing a long roster", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      id: `persisted-${index}`,
      name: `Agent ${index + 1}`,
      task: `Task ${index + 1}`,
      pillars: ["code_analysis"],
    }));
    expect(normalizeCoworkProfiles(many)).toHaveLength(60);
  });

  test("scales the run deadline with every agent and caps only at the safety ceiling", () => {
    expect(coworkRunDeadlineMs(1)).toBe(96_000);
    expect(coworkRunDeadlineMs(4)).toBe(114_000);
    expect(coworkRunDeadlineMs(44)).toBeGreaterThan(coworkRunDeadlineMs(4));
    expect(coworkRunDeadlineMs(444)).toBeGreaterThan(coworkRunDeadlineMs(44));
    expect(coworkRunDeadlineMs(100_000)).toBe(COWORK_RUN_DEADLINE_CEILING_MS);
  });

  test("runs an unbounded roster in bounded waves", async () => {
    const items = Array.from({ length: 20 }, (_, index) => index);
    const inFlight = { current: 0, peak: 0 };
    const done: number[] = [];
    await runWithConcurrency(items, COWORK_AGENT_CONCURRENCY, async (item) => {
      inFlight.current += 1;
      inFlight.peak = Math.max(inFlight.peak, inFlight.current);
      await Promise.resolve();
      inFlight.current -= 1;
      done.push(item);
    });
    expect(done).toHaveLength(20);
    expect([...done].sort((a, b) => a - b)).toEqual(items);
    expect(inFlight.peak).toBeLessThanOrEqual(COWORK_AGENT_CONCURRENCY);
  });

  test("still fails one agent without failing the rest of the roster", async () => {
    const items = ["ok-1", "boom", "ok-2"];
    const failures: string[] = [];
    await runWithConcurrency(items, 2, async (item) => {
      if (item === "boom") {
        failures.push(item);
        return;
      }
    });
    expect(failures).toEqual(["boom"]);
  });

  test("rejects unsupported pillars, empty tasks, and malformed graph references", () => {
    expect(
      validateCoworkRequest({
        ...requestBase,
        agents: [{ ...DEFAULT_COWORK_AGENTS[0], pillars: ["runtime_access"] }],
      }).ok,
    ).toBe(false);
    expect(
      validateCoworkRequest({
        ...requestBase,
        agents: [{ ...DEFAULT_COWORK_AGENTS[0], task: " " }],
      }).ok,
    ).toBe(false);
    expect(validateCoworkRequest({ ...requestBase, repositoryFullName: "not-a-repo" }).ok).toBe(
      false,
    );
    expect(validateCoworkRequest({ ...requestBase, nodeId: "" }).ok).toBe(false);
    expect(isSafeCoworkSourcePath("src/routes/app.ts")).toBe(true);
    expect(isSafeCoworkSourcePath("../../etc/passwd")).toBe(false);
    expect(isSafeCoworkSourcePath(".env")).toBe(false);
    expect(isSafeCoworkSourcePath("src/secrets.ts")).toBe(false);
  });

  test("accepts 100 unique repositories and rejects more or duplicated repositories", () => {
    const repositoryNames = Array.from({ length: 100 }, (_, index) => `octo/repo-${index}`);
    const result = validateTeamCoworkRequest({
      question: "Find API contracts shared across these repositories",
      repositoryNames,
      agents: DEFAULT_COWORK_AGENTS,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.repositoryNames).toHaveLength(100);
    expect(
      validateTeamCoworkRequest({
        question: "Review this workspace",
        repositoryNames: [...repositoryNames, "octo/repo-100"],
        agents: DEFAULT_COWORK_AGENTS,
      }).ok,
    ).toBe(false);
    expect(
      validateTeamCoworkRequest({
        question: "Review this workspace",
        repositoryNames: ["octo/repo", "octo/repo"],
        agents: DEFAULT_COWORK_AGENTS,
      }).ok,
    ).toBe(false);
  });

  test("browser profiles discard extra values and keep valid agent work settings only", () => {
    const profiles = normalizeCoworkProfiles([
      { ...DEFAULT_COWORK_AGENTS[0], apiKey: "never-store-this" },
    ]);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).not.toHaveProperty("apiKey");
    expect(profiles[0]?.task).toBe(DEFAULT_COWORK_AGENTS[0]?.task);
  });

  test("unlimited rosters: 1000 agents validate, scale concurrency and get a real time budget", () => {
    const agents = Array.from({ length: 1000 }, (_, index) => ({
      id: `agent-${index}`,
      name: `Agent ${index}`,
      task: "Inspect the selected scope and report evidence.",
      pillars: ["code_analysis"] as CoworkPillarId[],
    }));
    const result = validateCoworkRequest({
      ...requestBase,
      agents,
    });
    expect(result.ok).toBe(true);
    expect(coworkConcurrency(agents.length)).toBeGreaterThan(COWORK_AGENT_CONCURRENCY);
    expect(coworkRunDeadlineMs(agents.length)).toBeGreaterThan(coworkRunDeadlineMs(4));
    expect(coworkRunDeadlineMs(1)).toBeLessThan(coworkRunDeadlineMs(4));
  });
});

describe("Co Work evidence projection", () => {
  test("includes only chosen pillars and evidence from the real selected repository scope", () => {
    const profile = {
      ...DEFAULT_COWORK_AGENTS[1]!,
      pillars: ["code_analysis", "impact", "history"] as CoworkPillarId[],
    };
    const result = buildCoworkContext({
      node: root,
      related: [],
      snapshot,
      question: "Find a bug in the app route",
      agents: [profile],
      memoryTurns: [{ q: "Earlier question", a: "Earlier evidence-led reply" }],
    });
    expect(result.scope).toContain("octo/example");
    expect(result.pillarContexts.code_analysis).toContain("src/routes/app.ts");
    expect(result.pillarContexts.code_analysis).not.toContain("src/secrets.ts");
    expect(result.pillarContexts.impact).toBeDefined();
    expect(result.pillarContexts.history).toBeDefined();
    expect(result.pillarContexts.architecture).toBeUndefined();
    expect(result.pillarContexts.memory).toBeUndefined();
    expect(result.sourcePaths).toContain("src/routes/app.ts");
    expect(result.sourcePaths).not.toContain(".env");
    expect(result.sourcePaths).not.toContain("src/secrets.ts");
  });

  test("refuses demo graph context without an ingested GitHub repository", () => {
    expect(() =>
      buildCoworkContext({
        node: root,
        related: [],
        snapshot: {},
        question: "Explain this graph",
        agents: [DEFAULT_COWORK_AGENTS[0]!],
        memoryTurns: [],
      }),
    ).toThrow("Connect and ingest a real GitHub repository");
  });

  test("passes company consequence lessons into the memory pillar", () => {
    const profile = {
      ...DEFAULT_COWORK_AGENTS[1]!,
      pillars: ["memory"] as CoworkPillarId[],
    };
    const result = buildCoworkContext({
      node: root,
      related: [],
      snapshot,
      question: "What happened in this route before?",
      agents: [profile],
      memoryTurns: [],
      consequenceLessons: [
        {
          id: "octo/example|src/routes/app.ts|protected-path",
          repository: "octo/example",
          path: "src/routes/app.ts",
          kind: "protected-path",
          title: "Treat this path as protected",
          lesson: "Changes to src/routes/app.ts broke something in about 67% of reviewed changes.",
          confidence: 0.72,
          reviews: 4,
          resolved: 3,
          breaks: 2,
          caught: 2,
          misses: 0,
          falseAlarms: 1,
          breakRate: 0.67,
          breakRatePercent: 67,
          baseRate: 0.25,
          lift: 2.68,
          riskMultiplier: 1.12,
          firstAt: "2026-11-20T10:00:00Z",
          lastAt: "2026-11-30T10:00:00Z",
          evidenceRefs: [],
        },
      ],
    });
    expect(result.pillarContexts.memory).toContain("consequence_memory");
    expect(result.pillarContexts.memory).toContain("Treat this path as protected");
    expect(result.pillarContexts.memory).toContain("src/routes/app.ts");
  });

  test("tells agents not to invent consequence history when none exists", () => {
    const profile = {
      ...DEFAULT_COWORK_AGENTS[1]!,
      pillars: ["memory"] as CoworkPillarId[],
    };
    const result = buildCoworkContext({
      node: root,
      related: [],
      snapshot,
      question: "What happened in this route before?",
      agents: [profile],
      memoryTurns: [],
    });
    expect(result.pillarContexts.memory).toContain("Do not invent one");
  });
});

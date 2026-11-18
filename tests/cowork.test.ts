import { describe, expect, test } from "bun:test";
import { buildCoworkContext } from "../src/lib/cowork-context";
import {
  COWORK_MAX_AGENTS,
  DEFAULT_COWORK_AGENTS,
  isSafeCoworkSourcePath,
  normalizeCoworkProfiles,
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

  test("rejects agent fan-out beyond the fixed maximum", () => {
    const result = validateCoworkRequest({
      ...requestBase,
      agents: Array.from({ length: COWORK_MAX_AGENTS + 1 }, (_, index) => ({
        ...DEFAULT_COWORK_AGENTS[0],
        id: `agent-${index}`,
      })),
    });
    expect(result.ok).toBe(false);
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

  test("accepts 20 unique repositories and rejects more or duplicated repositories", () => {
    const repositoryNames = Array.from({ length: 20 }, (_, index) => `octo/repo-${index}`);
    const result = validateTeamCoworkRequest({
      question: "Find API contracts shared across these repositories",
      repositoryNames,
      agents: DEFAULT_COWORK_AGENTS,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.repositoryNames).toHaveLength(20);
    expect(
      validateTeamCoworkRequest({
        question: "Review this workspace",
        repositoryNames: [...repositoryNames, "octo/repo-20"],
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
});

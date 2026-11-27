import { describe, expect, test } from "bun:test";
import { nodePaths, scopeSnapshotToNode } from "../src/lib/node-evidence";
import { buildCoreAiEvidence } from "../src/lib/core-ai";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const snapshot = {
  repository: { full_name: "octo/shop", default_branch: "main" },
  files: [{ path: "src/checkout/retry.ts" }, { path: "src/ads/banner.ts" }],
  commits: [
    { sha: "aaa1111", message: "Scope checkout retry", files: [{ filename: "src/checkout/retry.ts" }] },
    { sha: "bbb2222", message: "Unrelated ads change", files: [{ filename: "src/ads/banner.ts" }] },
  ],
  pull_requests: [
    { number: 11, title: "Decide retry policy", state: "merged", mergedAt: "2026-01-02", files: ["src/checkout/retry.ts"] },
    { number: 12, title: "Ads experiment", state: "merged", mergedAt: "2026-01-03", files: ["src/ads/banner.ts"] },
  ],
  history: {
    generatedAt: "2026-01-04",
    commits: [
      { sha: "aaa1111", message: "Scope checkout retry", author: "a", date: "2026-01-01", files: ["src/checkout/retry.ts"] },
      { sha: "bbb2222", message: "Unrelated ads change", author: "b", date: "2026-01-02", files: ["src/ads/banner.ts"] },
    ],
    pullRequests: [
      { number: 11, title: "Decide retry policy", author: "a", state: "merged", mergedAt: "2026-01-02", files: ["src/checkout/retry.ts"], closes: [] },
      { number: 12, title: "Ads experiment", author: "b", state: "merged", mergedAt: "2026-01-03", files: ["src/ads/banner.ts"], closes: [] },
    ],
    limitations: [],
  },
  dependency_graph: {
    edges: [
      { from: "src/checkout/retry.ts", to: "src/checkout/client.ts", kind: "internal" },
      { from: "src/ads/banner.ts", to: "src/ads/api.ts", kind: "internal" },
    ],
  },
  analysis: {
    version: 1,
    generatedAt: "2026-01-04",
    method: "typescript-ast",
    ref: "main",
    packages: [],
    files: [
      { path: "src/checkout/retry.ts", language: "ts", loc: 20, packageDir: "", role: "lib", imports: [], exports: [], functions: [], classes: [], envVars: [], services: [], resources: [], symbols: [] },
      { path: "src/checkout/client.ts", language: "ts", loc: 10, packageDir: "", role: "lib", imports: [], exports: [], functions: [], classes: [], envVars: [], services: [], resources: [], symbols: [] },
      { path: "src/ads/banner.ts", language: "ts", loc: 5, packageDir: "", role: "component", imports: [], exports: [], functions: [], classes: [], envVars: [], services: [], resources: [], symbols: [] },
    ],
    services: [],
    resources: [],
    envVars: [],
    cycles: [],
    stats: { treeFiles: 3, sourceFiles: 3, analyzedFiles: 3, internalEdges: 2, externalPackages: 0, unresolvedImports: 0, skippedFiles: 0, loc: 35, durationMs: 1 },
    limitations: [],
    symbolRelations: [],
    dataFlows: [],
  },
} as unknown as RepositorySnapshot;

function node(overrides: Partial<GraphNode>): GraphNode {
  return {
    id: "node",
    kind: "domain",
    label: "Checkout",
    summary: "",
    owners: [],
    dependencies: [],
    dependents: [],
    blast: { level: "Low", services: 0, modules: 0, files: 0, teams: 0 },
    expandable: true,
    ...overrides,
  };
}

const checkout = node({
  id: "checkout",
  analysisRef: { type: "directory", key: "src/checkout", paths: ["src/checkout/retry.ts"] },
});

describe("node-scoped pillar evidence", () => {
  test("collects and normalizes a node's real paths", () => {
    expect(
      nodePaths(
        node({
          analysisRef: { type: "directory", key: "k", paths: ["src\\a.ts", "./src/a.ts", "src/b.ts"] },
          detail: { path: "src/a.ts", language: "TypeScript", loc: 1, classes: [], functions: [], tests: [], history: [] },
        }),
      ),
    ).toEqual(["src/a.ts", "src/b.ts"]);
    expect(nodePaths(checkout)).toEqual(["src/checkout/retry.ts"]);
  });

  test("keeps a pathless node's snapshot untouched", () => {
    expect(scopeSnapshotToNode(snapshot, node({ id: "pathless" }))).toBe(snapshot);
  });

  test("filters tree, commits, PRs, edges and analysis to the node's paths", () => {
    const scoped = scopeSnapshotToNode(snapshot, checkout);
    expect(scoped.files?.map((file) => file.path)).toEqual(["src/checkout/retry.ts"]);
    expect(scoped.commits?.map((commit) => String(commit["message"]))).toEqual(["Scope checkout retry"]);
    expect(scoped.pull_requests?.map((pull) => pull["number"])).toEqual([11]);
    expect(scoped.dependency_graph?.edges).toHaveLength(1);
    expect(scoped.analysis?.files?.map((file) => file.path)).toEqual(["src/checkout/retry.ts"]);
    expect(scoped.analysis?.stats.analyzedFiles).toBe(1);
    expect(scoped.history?.commits?.map((commit) => commit.message)).toEqual(["Scope checkout retry"]);
    expect(scoped.history?.pullRequests?.map((pull) => pull.number)).toEqual([11]);
  });

  test("Core AI evidence built from a scoped snapshot never cites another area's history", () => {
    const scoped = scopeSnapshotToNode(snapshot, checkout);
    const bundle = buildCoreAiEvidence({
      node: checkout,
      snapshot: scoped,
      question: "Why does this exist?",
      pillar: "history",
    });
    const labels = bundle.sources.map((source) => source.label).join(" ");
    expect(labels).toContain("Scope checkout retry");
    expect(labels).not.toContain("Unrelated ads change");
  });
});

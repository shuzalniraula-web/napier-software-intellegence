import { describe, expect, test } from "bun:test";
import { buildNodeMemory } from "../src/lib/node-memory";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const node: GraphNode = {
  id: "checkout",
  kind: "domain",
  label: "Checkout",
  summary: "",
  owners: [],
  dependencies: [],
  dependents: [],
  blast: { level: "Low", services: 0, modules: 0, files: 0, teams: 0 },
  expandable: true,
  analysisRef: { type: "directory", key: "src/checkout", paths: ["src/checkout/retry.ts"] },
};

const snapshot = {
  repository: { full_name: "octo/shop", html_url: "https://github.com/octo/shop" },
  issues: [{ title: "Retries double-charge", body: "src/checkout/retry.ts" }],
  history: {
    generatedAt: "2026-01-10",
    limitations: [],
    commits: [
      { sha: "aaa1111", message: "Add checkout retry", author: "ada", date: "2025-12-01", files: ["src/checkout/retry.ts"] },
      { sha: "bbb2222", message: "Fix retry backoff", author: "lin", date: "2026-01-02", files: ["src/checkout/retry.ts"] },
      { sha: "ccc3333", message: "Revert retry backoff", author: "ada", date: "2026-01-04", files: ["src/checkout/retry.ts"] },
      { sha: "ddd4444", message: "Ads experiment", author: "bob", date: "2026-01-05", files: ["src/ads/banner.ts"] },
    ],
    pullRequests: [
      { number: 11, title: "Decide retry policy", author: "ada", state: "merged", mergedAt: "2026-01-03", files: ["src/checkout/retry.ts"], closes: [] },
      { number: 12, title: "Experiment", author: "bob", state: "merged", mergedAt: "2026-01-06", files: ["src/ads/banner.ts"], closes: [] },
    ],
  },
} as unknown as RepositorySnapshot;

describe("node memory depth", () => {
  test("reports no memory without a connected repository", () => {
    const memory = buildNodeMemory({ node, snapshot: null, answers: [] });
    expect(memory.depth).toBe("thin");
    expect(memory.entries).toEqual([]);
  });

  test("builds a proven, node-scoped timeline with people and links", () => {
    const memory = buildNodeMemory({
      node,
      snapshot,
      answers: [{ question: "Why does this retry?", createdAt: Date.parse("2026-01-08"), pillar: "memory" }],
    });
    expect(memory.counts.commits).toBe(3);
    expect(memory.counts.reverts).toBe(1);
    expect(memory.counts.fixes).toBe(1);
    expect(memory.counts.decisions).toBe(1);
    expect(memory.counts.people).toBe(2);
    expect(memory.people[0]).toEqual({ actor: "ada", count: 2 });
    const kinds = memory.entries.map((entry) => entry.kind);
    expect(kinds).toContain("origin");
    expect(kinds).toContain("decision");
    expect(kinds).toContain("revert");
    expect(kinds).toContain("answer");
    const origin = memory.entries.find((entry) => entry.kind === "origin");
    expect(origin?.url).toBe("https://github.com/octo/shop/commit/aaa1111");
    expect(memory.entries.some((entry) => entry.title === "Ads experiment")).toBe(false);
    expect(memory.depth).not.toBe("thin");
  });
});

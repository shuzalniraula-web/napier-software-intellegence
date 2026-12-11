import { describe, expect, test } from "bun:test";
import { issueDepth } from "../src/lib/issue-depth";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const node = {
  label: "src/lib",
  kind: "module",
  blast: { level: "High", services: 2, modules: 3, files: 4, teams: 1 },
  detail: { path: "src/lib/a.ts" },
} as unknown as GraphNode;

function snapshotWithHistory(): RepositorySnapshot {
  return {
    repository: { full_name: "example/repo" },
    dependency_graph: {
      edges: [{ from: "src/lib/b.ts", to: "src/lib/a.ts", kind: "internal" }],
    },
    analysis: {
      files: [
        {
          path: "src/lib/a.ts",
          language: "ts",
          loc: 10,
          packageDir: "",
          role: "lib",
          imports: [],
          exports: ["foo"],
          functions: ["foo"],
          classes: [],
          envVars: [],
          services: [],
          resources: [],
          symbols: [],
        },
      ],
    },
    history: {
      commits: [
        {
          sha: "old1111aaaa",
          message: "initial a",
          author: "dev",
          date: "2026-01-01T00:00:00.000Z",
          files: ["src/lib/a.ts"],
        },
        {
          sha: "new2222bbbb",
          message: "break a signature",
          author: "dev",
          date: "2026-06-01T00:00:00.000Z",
          files: ["src/lib/a.ts", "src/lib/b.ts"],
          url: "https://github.com/example/repo/commit/new2222bbbb",
        },
        {
          sha: "nope3333cccc",
          message: "unrelated change",
          author: "dev",
          date: "2026-07-01T00:00:00.000Z",
          files: ["src/other.ts"],
        },
      ],
    },
    issues: [
      {
        title: "Crash in foo",
        body: "stack mentions src/lib/a.ts",
        state: "closed",
      },
    ],
  } as unknown as RepositorySnapshot;
}

describe("issueDepth history", () => {
  test("surfaces only commits touching the affected files, newest first", () => {
    const depth = issueDepth({
      issue: {
        id: "1",
        title: "Crash in foo",
        area: "src/lib",
        evidence: "detector evidence",
        likelyFiles: ["src/lib/a.ts"],
      },
      node,
      snapshot: snapshotWithHistory(),
    });
    expect(depth.history.map((c) => c.sha)).toEqual(["new2222bbbb", "old1111aaaa"]);
    expect(depth.history[0]?.message).toBe("break a signature");
    expect(depth.history[0]?.url).toContain("new2222bbbb");
    expect(depth.failure.incidents).toEqual(["Crash in foo"]);
    expect(depth.dependencies.direct[0]?.path).toBe("src/lib/b.ts");
  });

  test("history is empty (not invented) when no commit touches the files", () => {
    const depth = issueDepth({
      issue: {
        id: "2",
        title: "Other issue",
        area: "src/lib",
        evidence: "",
        likelyFiles: ["src/lib/missing.ts"],
      },
      node,
      snapshot: snapshotWithHistory(),
    });
    expect(depth.history).toEqual([]);
  });
});

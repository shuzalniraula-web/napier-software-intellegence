import { describe, expect, test } from "bun:test";
import { enrichLiveIssueFiles, issueDepth } from "../src/lib/issue-depth";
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

describe("enrichLiveIssueFiles", () => {
  const snapshotIssues = [
    { id: "42", likelyFiles: ["src/lib/a.ts"], evidence: "snapshot evidence" },
  ];
  const analyzed = [{ path: "src/lib/a.ts" }, { path: "src/lib/b.ts" }];

  test("same-id snapshot problem supplies the live row's files", () => {
    const live = [
      { id: "42", title: "Crash in foo", likelyFiles: [] as string[], evidence: "live body" },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, analyzed);
    expect(enriched[0]?.likelyFiles).toEqual(["src/lib/a.ts"]);
    expect(enriched[0]?.evidence).toBe("live body");
  });

  test("title naming an analyzed file matches by keyword evidence", () => {
    const live = [
      {
        id: "7",
        title: "checkout crashes on empty cart",
        likelyFiles: [] as string[],
        evidence: "",
      },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, [{ path: "src/lib/checkout.ts" }]);
    expect(enriched[0]?.likelyFiles).toEqual(["src/lib/checkout.ts"]);
  });

  test("no match stays empty — depth says so instead of guessing", () => {
    const live = [
      {
        id: "9",
        title: "Something unrelated broke",
        likelyFiles: [] as string[],
        evidence: "no file named here",
      },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, analyzed);
    expect(enriched[0]?.likelyFiles).toEqual([]);
  });
});

describe("issueDepth deep fields", () => {
  function deepSnapshot(): RepositorySnapshot {
    return {
      repository: { full_name: "example/repo" },
      dependency_graph: {
        edges: [
          { from: "src/lib/b.ts", to: "src/lib/a.ts", kind: "internal" },
          { from: "src/lib/c.ts", to: "src/lib/b.ts", kind: "internal" },
        ],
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
        cycles: [["src/lib/a.ts", "src/lib/b.ts"]],
      },
      history: {
        commits: [
          {
            sha: "old1111aaaa",
            message: "initial a",
            author: "dev",
            date: "2024-03-01T00:00:00.000Z",
            files: ["src/lib/a.ts"],
          },
          {
            sha: "mid2222bbbb",
            message: "change a and b",
            author: "dev",
            date: "2025-01-01T00:00:00.000Z",
            files: ["src/lib/a.ts", "src/lib/b.ts"],
          },
          {
            sha: "new3333cccc",
            message: "change a and b again",
            author: "dev",
            date: "2026-06-01T00:00:00.000Z",
            files: ["src/lib/a.ts", "src/lib/b.ts"],
          },
        ],
        pullRequests: [
          {
            number: 12,
            title: "Fix a signature",
            author: "dev",
            state: "closed",
            mergedAt: "2026-06-02T00:00:00.000Z",
            files: ["src/lib/a.ts"],
            closes: [],
          },
          {
            number: 13,
            title: "Unrelated docs",
            author: "dev",
            state: "open",
            mergedAt: null,
            files: ["docs/readme.md"],
            closes: [],
          },
        ],
      },
      issues: [
        { title: "Crash in foo", body: "src/lib/a.ts exploded", state: "closed" },
        { title: "Another crash", body: "src/lib/a.ts again", state: "closed" },
      ],
    } as unknown as RepositorySnapshot;
  }

  test("legacy: first seen, churn count and co-change partners", () => {
    const depth = issueDepth({
      issue: {
        id: "1",
        title: "Crash",
        area: "src/lib",
        evidence: "e",
        likelyFiles: ["src/lib/a.ts"],
      },
      node,
      snapshot: deepSnapshot(),
    });
    expect(depth.legacy.firstSeen).toBe("2024-03-01T00:00:00.000Z");
    expect(depth.legacy.commitsTouching).toBe(3);
    expect(depth.legacy.coChanged).toEqual([{ path: "src/lib/b.ts", count: 2 }]);
  });

  test("pull requests: only those touching the files, with GitHub URLs", () => {
    const depth = issueDepth({
      issue: {
        id: "1",
        title: "Crash",
        area: "src/lib",
        evidence: "e",
        likelyFiles: ["src/lib/a.ts"],
      },
      node,
      snapshot: deepSnapshot(),
    });
    expect(depth.pullRequests).toHaveLength(1);
    expect(depth.pullRequests[0]?.number).toBe(12);
    expect(depth.pullRequests[0]?.url).toBe("https://github.com/example/repo/pull/12");
  });

  test("transitive hop-2, cycles, architecture layer and recurrence count", () => {
    const depth = issueDepth({
      issue: {
        id: "1",
        title: "Crash",
        area: "src/lib",
        evidence: "e",
        likelyFiles: ["src/lib/a.ts"],
      },
      node,
      snapshot: deepSnapshot(),
    });
    expect(depth.dependencies.transitive).toContainEqual({
      path: "src/lib/c.ts",
      via: "src/lib/b.ts",
    });
    expect(depth.dependencies.cycles).toEqual([["src/lib/a.ts", "src/lib/b.ts"]]);
    expect(depth.architecture).toEqual([{ path: "src/lib/a.ts", layer: "service" }]);
    expect(depth.failure.recurrences).toBe(2);
  });
});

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

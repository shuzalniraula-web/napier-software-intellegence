import { describe, expect, test } from "bun:test";
import {
  buildClassifyRequest,
  buildDepthRequest,
  classifySeedPaths,
  depthRequestForIssue,
  fetchDepth,
  ISSUE_TABS,
  layerForRole,
} from "../src/lib/issue-intelligence";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

function nodeWithPath(path: string): GraphNode {
  return { detail: { path } } as unknown as GraphNode;
}

function snapshot(
  files: RepositorySnapshot["analysis"] extends { files: infer F } ? F : never,
): RepositorySnapshot {
  return {
    repository: { full_name: "example/repo" },
    analysis: {
      version: 1,
      generatedAt: "2026-12-11T00:00:00.000Z",
      method: "typescript-ast",
      ref: "main",
      packages: [],
      files: files as never,
      services: [],
      resources: [],
      envVars: [],
      cycles: [],
      stats: {
        treeFiles: 3,
        sourceFiles: 3,
        analyzedFiles: 3,
        internalEdges: 2,
        externalPackages: 0,
        unresolvedImports: 0,
        skippedFiles: 0,
        loc: 10,
        durationMs: 1,
      },
      limitations: [],
      symbolRelations: [],
      dataFlows: [],
    },
    history: {
      generatedAt: "2026-12-11T00:00:00.000Z",
      commits: [
        {
          sha: "abc1234deadbeef",
          message: "touch a",
          author: "dev",
          date: "2026-12-10T00:00:00.000Z",
          files: ["src/lib/a.ts"],
        },
      ],
      pullRequests: [],
      limitations: [],
    },
  } as RepositorySnapshot;
}

const baseFile = {
  language: "ts" as const,
  loc: 10,
  packageDir: "",
  exports: [] as string[],
  functions: [] as string[],
  classes: [] as string[],
  envVars: [] as string[],
  services: [] as string[],
  resources: [] as never[],
  symbols: [] as never[],
};

describe("layerForRole", () => {
  test("maps known roles and refuses to guess for the rest", () => {
    expect(layerForRole("component")).toBe("ui");
    expect(layerForRole("route")).toBe("ui");
    expect(layerForRole("api")).toBe("ui");
    expect(layerForRole("lib")).toBe("service");
    expect(layerForRole("server")).toBe("repo");
    expect(layerForRole("test")).toBeUndefined();
    expect(layerForRole("generated")).toBeUndefined();
    expect(layerForRole(undefined)).toBeUndefined();
  });
});

describe("buildClassifyRequest", () => {
  test("returns null without a stored analysis", () => {
    const request = buildClassifyRequest({
      repository: "example/repo",
      snapshot: { repository: { full_name: "example/repo" } },
      node: nodeWithPath("src/lib/a.ts"),
      openIssues: [],
    });
    expect(request).toBeNull();
  });

  test("builds deduped edges, layers and changed symbols from the analysis", () => {
    const snap = snapshot([
      {
        ...baseFile,
        path: "src/lib/a.ts",
        role: "lib",
        exports: ["foo", "bar"],
        imports: [],
      },
      {
        ...baseFile,
        path: "src/lib/b.ts",
        role: "lib",
        imports: [
          {
            specifier: "./a",
            line: 1,
            kind: "internal",
            target: "src/lib/a.ts",
            typeOnly: false,
            dynamic: false,
            names: ["foo"],
          },
          {
            specifier: "./a",
            line: 2,
            kind: "internal",
            target: "src/lib/a.ts",
            typeOnly: false,
            dynamic: false,
            names: ["foo"],
          },
          {
            specifier: "react",
            line: 3,
            kind: "external",
            target: "react",
            typeOnly: false,
            dynamic: false,
          },
        ],
      },
      {
        ...baseFile,
        path: "supabase/migrations/001_init.sql",
        role: "other",
        language: "sql" as never,
        imports: [],
      },
    ]);
    const request = buildClassifyRequest({
      repository: "example/repo",
      snapshot: snap,
      node: nodeWithPath("src/lib/a.ts"),
      openIssues: [
        { id: "1", title: "Crash", file: "src/lib/a.ts", severity: "High", evidence: "stack" },
      ],
    }) as {
      edges: Array<{ from: string; to: string }>;
      files: Array<{ path: string; layer?: string }>;
      changedSymbols: Array<{ file: string; symbol: string; changeType: string }>;
      orderedLayers: string[];
      originCommit?: string;
    };
    // Duplicate internal import collapses to one edge; external is excluded.
    expect(request.edges).toEqual([{ from: "src/lib/b.ts", to: "src/lib/a.ts" }]);
    expect(request.orderedLayers).toEqual(["ui", "service", "repo", "db"]);
    const aFile = request.files.find((f) => f.path === "src/lib/a.ts");
    expect(aFile?.layer).toBe("service");
    expect(request.changedSymbols).toContainEqual({
      file: "src/lib/a.ts",
      symbol: "foo",
      changeType: "signature_change",
    });
    expect(request.originCommit).toBe("abc1234deadbeef");
  });

  test("migration seeds become schema_migration changes", () => {
    const snap = snapshot([
      {
        ...baseFile,
        path: "supabase/migrations/001_init.sql",
        role: "other",
        language: "sql" as never,
        imports: [],
      },
    ]);
    const request = buildClassifyRequest({
      repository: "example/repo",
      snapshot: snap,
      node: nodeWithPath("supabase/migrations/001_init.sql"),
      openIssues: [],
    }) as { changedSymbols: Array<{ changeType: string }> };
    expect(request.changedSymbols[0]?.changeType).toBe("schema_migration");
  });
});

describe("classifySeedPaths + sources", () => {
  const files = [
    { ...baseFile, path: "src/lib/a.ts", role: "lib", exports: ["foo"], imports: [] },
    { ...baseFile, path: "src/lib/b.ts", role: "lib", imports: [] },
  ];

  test("seeds are open-issue files plus node paths, restricted to analyzed files", () => {
    const snap = snapshot(files);
    const seeds = classifySeedPaths({
      snapshot: snap,
      node: nodeWithPath("src/lib/b.ts"),
      openIssues: [{ file: "src/lib/a.ts" }, { file: "src/missing.ts" }, {}],
    });
    expect(seeds).toEqual(["src/lib/a.ts", "src/lib/b.ts"]);
  });

  test("supplied sources pass through into the classify request", () => {
    const snap = snapshot(files);
    const request = buildClassifyRequest({
      repository: "example/repo",
      snapshot: snap,
      node: nodeWithPath("src/lib/a.ts"),
      openIssues: [],
      sources: [{ path: "src/lib/a.ts", language: "typescript", content: "export const foo = 1;" }],
    }) as { sources: Array<{ path: string; language: string }> };
    expect(request.sources).toEqual([
      { path: "src/lib/a.ts", language: "typescript", content: "export const foo = 1;" },
    ]);
  });
});

describe("buildDepthRequest JSON safety", () => {
  test("sanitizes lone surrogates in live issue evidence before Rust deserializes", () => {
    const request = buildDepthRequest({
      repository: "example/repo",
      snapshot: snapshot([{ ...baseFile, path: "src/lib/a.ts", role: "lib", imports: [] }]),
      node: {
        label: "src/lib",
        blast: { level: "High", teams: 1, services: 2 },
        detail: { path: "src/lib/a.ts" },
      } as unknown as GraphNode,
      openIssues: [
        {
          id: "37",
          title: "emoji bug",
          evidence: "broken \ud83d preview",
          likelyFiles: ["src/lib/a.ts"],
        },
      ],
    });
    expect(request).not.toBeNull();
    const wire = JSON.stringify(request);
    expect(wire).not.toContain("\\ud83d");
    expect(wire).toContain("\uFFFD");
    expect(() => JSON.parse(wire)).not.toThrow();
  });

  test("prefilters the request to the subgraph the Rust engine reads", () => {
    const snap = snapshot([
      { ...baseFile, path: "src/lib/a.ts", role: "lib", imports: [] },
      { ...baseFile, path: "src/lib/b.ts", role: "lib", imports: [] },
      { ...baseFile, path: "src/lib/c.ts", role: "lib", imports: [] },
      { ...baseFile, path: "src/lib/unrelated.ts", role: "lib", imports: [] },
    ]);
    const mutable = snap as unknown as {
      dependency_graph?: unknown;
      issues?: unknown[];
      history: { commits: unknown[]; pullRequests: unknown[] };
    };
    mutable.dependency_graph = {
      edges: [
        { from: "src/lib/b.ts", to: "src/lib/a.ts", kind: "internal" },
        { from: "src/lib/c.ts", to: "src/lib/b.ts", kind: "internal" },
        { from: "src/lib/unrelated.ts", to: "src/lib/c.ts", kind: "internal" },
        { from: "src/other.ts", to: "src/lib/unrelated.ts", kind: "internal" },
      ],
    };
    mutable.issues = [
      { title: "Crash in a", body: "src/lib/a.ts exploded", state: "closed" },
      { title: "Unrelated", body: "nothing here", state: "closed" },
      { title: "Open mention", body: "src/lib/a.ts still open", state: "open" },
    ];
    mutable.history.commits = [
      { sha: "1", message: "m", author: "d", date: "2026-01-01T00:00:00Z", files: ["src/lib/a.ts"] },
      { sha: "2", message: "m", author: "d", date: "2026-01-02T00:00:00Z", files: ["src/lib/unrelated.ts"] },
    ];
    mutable.history.pullRequests = [
      { number: 1, title: "p1", state: "closed", mergedAt: "2026-01-03T00:00:00Z", files: ["src/lib/a.ts"], closes: [] },
      { number: 2, title: "p2", state: "closed", mergedAt: "2026-01-04T00:00:00Z", files: ["src/lib/unrelated.ts"], closes: [] },
    ];

    const request = buildDepthRequest({
      repository: "example/repo",
      snapshot: snap,
      node: {
        label: "src/lib",
        blast: { level: "High", teams: 1, services: 2 },
        detail: { path: "src/lib/a.ts" },
      } as unknown as GraphNode,
      openIssues: [{ id: "37", title: "bug", evidence: "ev", likelyFiles: ["src/lib/a.ts"] }],
    }) as unknown as {
      analyzedFiles: Array<{ path: string }>;
      dependencyEdges: Array<{ from: string; to: string }>;
      historyCommits: Array<{ sha: string }>;
      historyPrs: Array<{ number: number }>;
      snapshotIssues: Array<{ title: string }>;
    };

    // Likely file + direct importer survive in analyzedFiles (the
    // transitive importer's analyzed entry is never read — only its
    // edge below is); the unrelated file and everything that cannot
    // affect the Rust result for this issue is dropped. This is what
    // keeps the request inside the WASM worker's CPU budget on real
    // repositories.
    expect(request.analyzedFiles.map((f) => f.path)).toEqual(["src/lib/a.ts", "src/lib/b.ts"]);
    expect(request.dependencyEdges).toEqual([
      { from: "src/lib/b.ts", to: "src/lib/a.ts", kind: "internal" },
      { from: "src/lib/c.ts", to: "src/lib/b.ts", kind: "internal" },
    ]);
    expect(request.historyCommits.map((c) => c.sha)).toEqual(["1"]);
    expect(request.historyPrs.map((p) => p.number)).toEqual([1]);
    expect(request.snapshotIssues.map((i) => i.title)).toEqual(["Crash in a"]);
  });
});

describe("per-issue depth requests", () => {
  const request = {
    repository: "example/repo",
    analyzedFiles: [
      { path: "src/lib/a.ts" },
      { path: "src/lib/b.ts" },
      { path: "src/lib/c.ts" },
      { path: "src/lib/unrelated.ts" },
    ],
    servicesCatalog: [],
    dependencyEdges: [
      { from: "src/lib/b.ts", to: "src/lib/a.ts", kind: "internal" },
      { from: "src/lib/c.ts", to: "src/lib/b.ts", kind: "internal" },
      { from: "src/lib/unrelated.ts", to: "src/lib/c.ts", kind: "internal" },
    ],
    historyCommits: [
      { sha: "1", files: ["src/lib/a.ts"] },
      { sha: "2", files: ["src/lib/unrelated.ts"] },
    ],
    historyPrs: [{ number: 1, files: ["src/lib/a.ts"] }],
    snapshotIssues: [
      { title: "Crash", body: "src/lib/a.ts exploded", state: "closed" },
      { title: "Other", body: "nothing", state: "closed" },
    ],
    teamRepositories: [],
    openIssues: [
      { id: "1", likelyFiles: ["src/lib/a.ts"] },
      { id: "2", likelyFiles: ["src/lib/b.ts"] },
    ],
  } as unknown as Record<string, unknown>;

  test("depthRequestForIssue keeps only that issue's subgraph", () => {
    const sub = depthRequestForIssue(request, { id: "1", likelyFiles: ["src/lib/a.ts"] }) as {
      analyzedFiles: Array<{ path: string }>;
      dependencyEdges: Array<{ from: string }>;
      historyCommits: Array<{ sha: string }>;
      snapshotIssues: Array<{ title: string }>;
      openIssues: Array<{ id: string }>;
    };
    expect(sub.openIssues.map((i) => i.id)).toEqual(["1"]);
    expect(sub.analyzedFiles.map((f) => f.path)).toEqual(["src/lib/a.ts", "src/lib/b.ts"]);
    expect(sub.dependencyEdges.map((e) => e.from)).toEqual(["src/lib/b.ts", "src/lib/c.ts"]);
    expect(sub.historyCommits.map((c) => c.sha)).toEqual(["1"]);
    expect(sub.snapshotIssues.map((i) => i.title)).toEqual(["Crash"]);
  });

  test("fetchDepth splits per issue and isolates a failing issue", async () => {
    const original = globalThis.fetch;
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      const id = String((body["openIssues"] as Array<{ id: string }>)[0]?.id ?? "");
      if (id === "2")
        return new Response(JSON.stringify({ error: "down" }), { status: 503 });
      return new Response(
        JSON.stringify({
          repository: "example/repo",
          generatedAt: "2026-12-18T00:00:00Z",
          depths: [{ issueId: id, depth: {} }],
          limitations: [`note-${id}`],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const multi = {
        ...request,
        openIssues: [
          { id: "1", likelyFiles: ["src/lib/a.ts"] },
          { id: "2", likelyFiles: ["src/lib/b.ts"] },
          { id: "3", likelyFiles: ["src/lib/a.ts"] },
        ],
      };
      const result = await fetchDepth(multi);
      expect(bodies).toHaveLength(3);
      expect(bodies.every((b) => (b["openIssues"] as unknown[]).length === 1)).toBe(true);
      expect(result.depths.map((d) => d.issueId)).toEqual(["1", "3"]);
      expect(result.limitations).toEqual(["note-1", "note-3"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("ISSUE_TABS", () => {
  test("keeps the sticky horizontal order: Open, Blast Risk, Silent Drift, Ready & Blocked", () => {
    expect(ISSUE_TABS.map((tab) => tab.id)).toEqual(["open", "blast", "drift", "ready"]);
    expect(ISSUE_TABS[1]?.description).toContain("break next");
    expect(ISSUE_TABS[2]?.description).toContain("200 OK");
    expect(ISSUE_TABS[3]?.description).toContain("human architectural decision");
  });
});

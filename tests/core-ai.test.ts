import { describe, expect, test } from "bun:test";
import {
  buildCoreAiEvidence,
  extractGroundedCitations,
  unsupportedCoreAiCitations,
  type CoreAiFileEvidence,
} from "../src/lib/core-ai";
import { normalizeCoreAiMemory } from "../src/lib/core-ai-memory";
import { COWORK_MAX_CONTEXT_CHARS } from "../src/lib/cowork";
import { redactSource } from "../src/lib/source-redaction";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

const snapshot: RepositorySnapshot = {
  repository: {
    full_name: "octo/example",
    default_branch: "main",
    html_url: "https://github.com/octo/example",
  },
  files: [
    { path: "src/app.ts", type: "blob", size: 120 },
    { path: "README.md", type: "blob", size: 80 },
  ],
  commits: [],
  pull_requests: [],
  issues: [],
};

const node: GraphNode = {
  id: "octo/example/file:src/app.ts",
  kind: "file",
  label: "app.ts",
  summary: "Application entry point",
  owners: [],
  dependencies: [],
  dependents: [],
  blast: { level: "Low", services: 0, modules: 0, files: 1, teams: 0 },
  expandable: false,
  detail: {
    path: "src/app.ts",
    language: "TypeScript",
    loc: 4,
    classes: [],
    functions: [],
    tests: [],
    history: [],
  },
  analysisRef: {
    type: "file",
    key: "src/app.ts",
    paths: ["src/app.ts"],
  },
};

const fileEvidence: CoreAiFileEvidence = {
  path: "src/app.ts",
  content: "export function start() {\n  return true;\n}",
  sha: "abc1234",
  legacyVersions: [],
  imports: [],
  dependents: [],
  commits: [{ sha: "abc1234", message: "Start the application" }],
  pullRequests: [],
  coChange: [],
  blindSpots: [],
};

describe("Core 5 AI evidence", () => {
  test("builds a bounded repository-backed envelope with exact source", () => {
    const result = buildCoreAiEvidence({
      node,
      snapshot,
      fileEvidence,
      question: "What does the entry point do?",
    });

    expect(result.repository).toBe("octo/example");
    expect(result.exactSourceCount).toBe(1);
    expect(result.sources[0]?.path).toBe("src/app.ts");
    expect(result.sources[0]?.strength).toBe("exact");
    expect(result.context).toContain("live_repository");
    expect(result.context).toContain("src/app.ts");
    expect(result.context).toContain("1: export function start()");
    expect(result.context).not.toContain("Retry storm during partner degradation");
    expect(result.sources[0]?.url).toContain("/blob/main/");
    expect(result.context.length).toBeLessThanOrEqual(COWORK_MAX_CONTEXT_CHARS);
  });

  test("keeps oversized evidence metadata within the request budget", () => {
    const large: CoreAiFileEvidence = {
      ...fileEvidence,
      content: "export const value = 1;\n".repeat(2_000),
      imports: Array.from({ length: 80 }, (_, index) => ({
        target: `./module-${index}`,
        line: index + 1,
        resolved: true,
      })),
      dependents: Array.from({ length: 80 }, (_, index) => ({
        path: `src/dependent-${index}.ts`,
        line: index + 1,
        commitSha: "abc1234",
      })),
      commits: Array.from({ length: 12 }, (_, index) => ({
        sha: `commit${index}`,
        message: "x".repeat(2_000),
      })),
      pullRequests: Array.from({ length: 8 }, (_, index) => ({
        number: index + 1,
        title: "y".repeat(500),
      })),
      coChange: Array.from({ length: 20 }, (_, index) => ({
        path: `src/co-${index}.ts`,
        count: index + 1,
      })),
      blindSpots: Array.from({ length: 20 }, () => "z".repeat(1_000)),
      legacyVersions: Array.from({ length: 8 }, (_, index) => ({
        sha: `legacy${index}`,
        date: "2026-01-01",
        author: "author",
        message: "m".repeat(1_000),
        content: "",
      })),
    };
    const result = buildCoreAiEvidence({
      node,
      snapshot,
      fileEvidence: large,
      question: "Explain everything",
    });
    expect(result.context.length).toBeLessThanOrEqual(COWORK_MAX_CONTEXT_CHARS);
  });

  test("redacts secrets and excludes unsafe source paths", () => {
    const secretEvidence: CoreAiFileEvidence = {
      ...fileEvidence,
      content: 'const apiKey = "ghp_123456789012345678901234567890123456";',
    };
    const safe = buildCoreAiEvidence({
      node,
      snapshot,
      fileEvidence: secretEvidence,
      question: "Explain the configuration",
    });
    expect(safe.context).toContain("[REDACTED_SECRET]");
    expect(safe.context).not.toContain("ghp_123456789012345678901234567890123456");

    const unsafe = buildCoreAiEvidence({
      node,
      snapshot,
      fileEvidence: { ...fileEvidence, path: ".env.production" },
      question: "Explain the configuration",
    });
    expect(unsafe.exactSourceCount).toBe(0);
    expect(unsafe.context).not.toContain("export function start()");
  });

  test("keeps only citations that resolve to supplied evidence", () => {
    const sources = buildCoreAiEvidence({
      node,
      snapshot,
      fileEvidence,
      question: "Explain the source",
    }).sources;

    const cited = extractGroundedCitations(
      "The entry point returns true [S1]. A separate claim cites [S99].",
      sources,
    );

    expect(cited.map((source) => source.id)).toContain("S1");
    expect(cited.map((source) => source.id)).not.toContain("S99");
    expect(unsupportedCoreAiCitations("The entry point returns true [S1]. [S99]", sources)).toEqual(
      ["S99"],
    );
  });
});

describe("Core 5 AI memory", () => {
  test("normalizes malformed browser memory and keeps only valid findings", () => {
    const items = normalizeCoreAiMemory([
      {
        id: "valid",
        question: "What changed?",
        answer: "The file changed in commit abc1234.",
        createdAt: 20,
        repository: "octo/example",
        nodeId: node.id,
        nodeLabel: "app.ts",
        pillar: "history",
        sources: [],
        pinned: true,
      },
      { id: "missing-answer", question: "Broken" },
      { id: "valid", question: "Duplicate", answer: "Duplicate" },
      "not-an-object",
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("valid");
    expect(items[0]?.pillar).toBe("history");
    expect(items[0]?.pinned).toBe(true);
  });

  test("sanitizes persisted sources and rejects unsafe memory paths", () => {
    const items = normalizeCoreAiMemory([
      {
        id: "safe",
        question: "What is in the file?",
        answer: "It returns true.",
        createdAt: 10,
        repository: "octo/example",
        nodeId: node.id,
        nodeLabel: "app.ts",
        filePath: "src/app.ts",
        pillar: "code",
        sources: [
          {
            id: "S1",
            kind: "file",
            label: "src/app.ts",
            strength: "exact",
            path: "src/app.ts",
            url: "javascript:alert(1)",
          },
          { id: "S1", kind: "file", label: "duplicate", strength: "exact" },
          { id: "S2", kind: "file", label: ".env", strength: "exact", path: ".env" },
        ],
        pinned: false,
      },
      {
        id: "unsafe",
        question: "Secrets?",
        answer: "No.",
        createdAt: 20,
        repository: "octo/example",
        nodeId: node.id,
        nodeLabel: "app.ts",
        filePath: ".env",
        pillar: "code",
        sources: [],
        pinned: false,
      },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]?.sources).toHaveLength(1);
    expect(items[0]?.sources[0]?.url).toBeUndefined();
  });
});

describe("source redaction", () => {
  test("removes common credential shapes before provider use", () => {
    expect(redactSource('token = "ghp_123456789012345678901234567890123456"')).toContain(
      "[REDACTED_SECRET]",
    );
    expect(redactSource("const key = 'sk-123456789012345678901234567890'")).not.toContain(
      "sk-123456789012345678901234567890",
    );
    expect(redactSource("AIzaSyD-1234567890123456789012345678901234")).toContain(
      "[REDACTED_SECRET]",
    );
    expect(redactSource("github_pat_123456789012345678901234567890123456")).toContain(
      "[REDACTED_SECRET]",
    );
    expect(redactSource('{"apiKey": "abcdefghijklmnopqrstuvwx"}')).toContain("[REDACTED_SECRET]");
  });
});

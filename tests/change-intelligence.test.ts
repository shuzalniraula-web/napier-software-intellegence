import { describe, expect, test } from "bun:test";
import {
  buildPreWritePacket,
  buildPromotionPrediction,
  parseBlastChanges,
  repairDecision,
  scoreFit,
  type LoopAnalysis,
} from "../src/lib/change-intelligence.server";
import type { BlastReport } from "../src/lib/blast-radius";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";
import type { RepoAnalysis } from "../src/lib/analysis/types";

const file = (path: string, extra: Record<string, unknown> = {}) => ({
  path,
  language: "typescript",
  loc: 10,
  packageDir: "",
  role: "module",
  imports: [],
  exports: ["getA"],
  functions: [],
  classes: [],
  envVars: [],
  services: [],
  resources: [],
  symbols: [],
  httpCalls: [],
  routes: [],
  queueUses: [],
  ...extra,
});
const internal = (target: string) => ({ kind: "internal", target, line: 1, typeOnly: false });

const apiAnalysis = {
  files: [
    file("src/a.ts"),
    file("src/b.ts", { imports: [internal("src/a.ts")] }),
    file("src/e.ts", { imports: [internal("src/b.ts")] }),
    file("src/c.ts", { httpCalls: [{ method: "POST", path: "/api/orders", line: 1 }] }),
    file("src/d.ts", { routes: [{ method: "POST", path: "/api/orders", line: 1 }] }),
    file("src/schema.graphql", {
      graphqlFields: [
        { operation: "query", typeName: "Query", field: "user", path: "Query.user", returnType: "User", line: 1 },
        { typeName: "User", field: "posts", path: "User.posts", returnType: "Post", line: 2 },
      ],
    }),
    file("src/resolvers.ts", {
      graphqlFields: [{ typeName: "User", field: "posts", path: "User.posts", handler: "getPosts", line: 1 }],
    }),
  ],
  services: [],
  resources: [],
  ref: "abc123",
} as unknown as RepoAnalysis;

const webAnalysis = {
  files: [
    file("src/pages/feed.tsx", {
      graphqlOperations: [
        { operation: "query", name: "Feed", fields: ["user"], selections: ["user", "user.posts"], line: 1 },
      ],
    }),
  ],
  services: [],
  resources: [],
  ref: "def456",
} as unknown as RepoAnalysis;

const analyses: LoopAnalysis[] = [{ repository: "acme/api", analysis: apiAnalysis }];
const teamAnalyses: LoopAnalysis[] = [
  { repository: "acme/api", analysis: apiAnalysis },
  { repository: "acme/web", analysis: webAnalysis },
];

const lesson = {
  id: "acme/api|src/a.ts|protected-path",
  repository: "acme/api",
  path: "src/a.ts",
  kind: "protected-path",
  title: "Changes here broke things often",
  lesson: "2 of 5 checked changes broke; slow down here.",
  confidence: 0.6,
  reviews: 5,
  resolved: 5,
  breaks: 2,
  caught: 1,
  misses: 1,
  falseAlarms: 0,
  breakRate: 0.4,
  breakRatePercent: 40,
  baseRate: 0.1,
  lift: 4,
  riskMultiplier: 2,
  firstAt: "2026-12-01T00:00:00Z",
  lastAt: "2026-12-20T00:00:00Z",
  evidenceRefs: [],
  calibration: {},
} as unknown as ConsequenceLesson;

const report = (verdict: "clear" | "warn" | "block", breaks: BlastReport["breaks"] = []) =>
  ({
    verdict,
    reasons: verdict === "clear" ? [] : ["gate reason"],
    changes: [],
    breaks,
    impact: { level: "Low", runtimeDependents: 0, typeOnlyDependents: 0, entrypoints: [], tests: [] },
    crossRepo: { importers: [], contractsTouched: 0, crossRepoConsumers: [], services: [], resources: [] },
    consequence: null,
    verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    needsReanalysis: false,
    limitations: [],
  }) as unknown as BlastReport;

describe("pre-write packet", () => {
  test("blast radius follows transitive imports; memory hits and invariants are recorded; id is deterministic", () => {
    const input = { repository: "acme/api", targets: ["src/a.ts"], analyses, lessons: [lesson] };
    const packet = buildPreWritePacket(input);
    const again = buildPreWritePacket(input);
    expect(packet.packetId).toBe(again.packetId);
    expect(packet.packetId.startsWith("packet-")).toBe(true);
    const dependentPaths = packet.blast.dependents.map((d) => d.path);
    expect(dependentPaths).toContain("src/b.ts");
    expect(dependentPaths).toContain("src/e.ts");
    expect(packet.memory.hits).toHaveLength(1);
    expect(packet.memory.hits[0]).toMatchObject({ kind: "protected-path", path: "src/a.ts" });
    expect(packet.invariants.some((i) => i.includes("protected-path"))).toBe(true);
    expect(packet.guardrails.allowedPaths).toContain("src/b.ts");
    expect(packet.guardrails.maxAttempts).toBe(2);
  });

  test("cross-repository GraphQL dependents appear with their repository", () => {
    const packet = buildPreWritePacket({
      repository: "acme/api",
      targets: ["src/schema.graphql"],
      analyses: teamAnalyses,
      lessons: [],
    });
    const feed = packet.blast.dependents.find((d) => d.path === "src/pages/feed.tsx");
    expect(feed).toBeDefined();
    expect(feed!.repository).toBe("acme/web");
  });

  test("no recorded lesson is reported as unmeasured, never as safe", () => {
    const packet = buildPreWritePacket({
      repository: "acme/api",
      targets: ["src/a.ts"],
      analyses,
      lessons: [],
    });
    expect(packet.memory.hits).toEqual([]);
    expect(packet.memory.headline).toContain("unmeasured");
  });
});

describe("fit scoring", () => {
  const packet = buildPreWritePacket({
    repository: "acme/api",
    targets: ["src/a.ts"],
    analyses,
    lessons: [lesson],
  });

  test("clear gate + in-guardrail change fits, with the recorded lesson costing memory alignment", () => {
    const fit = scoreFit({
      packet,
      changes: [{ path: "src/a.ts", before: "export const getA = 1", after: "export const getA = 2" }],
      blastReport: report("clear"),
      lessons: [lesson],
      attempt: 0,
      fitSeed: "t1",
    });
    expect(fit.scores.dependencyFit).toBe(100);
    expect(fit.scores.memoryAlignment).toBe(80);
    expect(fit.overall).toBe(95);
    expect(fit.status).toBe("fit");
    expect(fit.partial).toBe(false);
  });

  test("blocked gate drops dependency fit and names the exact exports to restore", () => {
    const fit = scoreFit({
      packet,
      changes: [{ path: "src/a.ts", before: "export const getA = 1", after: "export const other = 2" }],
      blastReport: report("block", [
        {
          path: "src/b.ts",
          role: "module",
          importing: "src/a.ts",
          line: 1,
          certainty: "certain",
          exports: ["getA"],
          note: "removed",
        } as BlastReport["breaks"][number],
      ]),
      lessons: [],
      attempt: 0,
      fitSeed: "t2",
    });
    expect(fit.scores.dependencyFit).toBe(7);
    expect(fit.status).not.toBe("fit");
    expect(fit.repairInstructions.some((r) => r.includes("getA") && r.includes("src/b.ts"))).toBe(true);
  });

  test("changes outside the guardrail cost invariant and containment, and are named", () => {
    const fit = scoreFit({
      packet,
      changes: [{ path: "src/outside.ts", before: "a", after: "b" }],
      blastReport: report("clear"),
      lessons: [],
      attempt: 0,
      fitSeed: "t3",
    });
    expect(fit.unexpectedPaths).toEqual(["src/outside.ts"]);
    expect(fit.scores.invariantCompliance).toBe(85);
    expect(fit.scores.blastRadiusContainment).toBe(80);
    expect(fit.repairInstructions.some((r) => r.includes("src/outside.ts"))).toBe(true);
  });

  test("paths-only verification is partial: dependency fit unmeasured, never a silent pass", () => {
    const fit = scoreFit({
      packet,
      changes: [{ path: "src/a.ts" }],
      blastReport: null,
      lessons: [],
      attempt: 0,
      fitSeed: "t4",
    });
    expect(fit.scores.dependencyFit).toBeNull();
    expect(fit.partial).toBe(true);
    expect(fit.limits.some((l) => l.includes("unmeasured"))).toBe(true);
  });

  test("unsafe change paths are rejected by the parser", () => {
    const changes = parseBlastChanges([
      { path: "../escape.ts", before: "a", after: "b" },
      { path: "/abs.ts", before: "a", after: "b" },
      { path: "src/ok.ts", before: "a", after: "b" },
    ]);
    expect(changes.map((c) => c.path)).toEqual(["src/ok.ts"]);
  });
});

describe("what-if promotion", () => {
  test("promotion record carries the landing ref, dedupe-stable session, and predicted-break from the fit score", () => {
    const low = buildPromotionPrediction({
      repository: "acme/api",
      fitId: "fit-abc",
      packetId: "packet-xyz",
      changedPaths: ["src/a.ts"],
      overall: 40,
      verdict: "warn",
      ref: "deadbeef",
    });
    expect(low.sessionId.startsWith("loop-")).toBe(true);
    expect(low.props).toMatchObject({
      repository: "acme/api",
      path: "src/a.ts",
      ref: "deadbeef",
      predictedBreak: true,
      score: 40,
      verdict: "warn",
      source: "change-loop-promoted",
    });
    const again = buildPromotionPrediction({
      repository: "acme/api",
      fitId: "fit-abc",
      packetId: "packet-xyz",
      changedPaths: ["src/a.ts"],
      overall: 40,
      verdict: "warn",
      ref: "deadbeef",
    });
    expect(again.sessionId).toBe(low.sessionId);

    const byPr = buildPromotionPrediction({
      repository: "acme/api",
      fitId: "fit-def",
      packetId: "packet-xyz",
      changedPaths: ["src/a.ts"],
      overall: 95,
      verdict: null,
      prNumber: 482,
    });
    expect(byPr.props).toMatchObject({ prNumber: 482, predictedBreak: false, verdict: "clear" });
  });
});

describe("bounded repair", () => {
  test("repairing → escalated at the attempt bound; reaching threshold resolves", () => {
    const first = repairDecision({
      previous: { fitId: "fit-1", overall: 40, attempt: 0 },
      nextOverall: 55,
      maxAttempts: 2,
    });
    expect(first).toMatchObject({ status: "repairing", attempt: 1, scoreBefore: 40, scoreAfter: 55 });

    const second = repairDecision({
      previous: { fitId: "fit-2", overall: 55, attempt: 1 },
      nextOverall: 60,
      maxAttempts: 2,
    });
    expect(second).toMatchObject({ status: "escalated", attempt: 2 });

    const resolved = repairDecision({
      previous: { fitId: "fit-1", overall: 40, attempt: 0 },
      nextOverall: 85,
      maxAttempts: 2,
    });
    expect(resolved).toMatchObject({ status: "resolved", attempt: 1 });
  });
});

import { describe, expect, test } from "bun:test";
import {
  deriveContractRisks,
  deriveMemoryHits,
  deriveRecurrences,
  type ActivitySignal,
} from "../src/lib/deep-activity";
import { classifyBoundaries } from "../src/lib/org-boundary";
import type { RepositorySnapshot } from "../src/lib/repository-graph";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";

const sig = (over: Partial<ActivitySignal>): ActivitySignal => ({
  source: "github",
  repositoryFullName: "acme/billing",
  path: "src/charge.ts",
  actor: "amy",
  severity: "info",
  title: "Change chargeCard",
  occurredAt: "2026-12-13T10:00:00Z",
  ...over,
});

const snap = (repo: string, files: Array<Record<string, unknown>>): RepositorySnapshot => ({
  repository: { full_name: repo },
  analysis: { files } as RepositorySnapshot["analysis"],
});

const boundary = classifyBoundaries(
  [
    snap("acme/billing", [{ path: "src/charge.ts", exports: ["chargeCard"], imports: [] }]),
    snap("acme/store", [
      { path: "src/checkout.ts", exports: ["checkout"], imports: [{ target: "src/charge.ts" }] },
    ]),
  ],
  (repo) => (repo === "acme/billing" ? "pod:payments" : "pod:checkout"),
);

describe("contract risks (derived, nobody else computes this join)", () => {
  test("a signal touching a public contract names the downstream pod", () => {
    const risks = deriveContractRisks(
      [sig({}), sig({ path: "README.md", title: "docs" })],
      boundary,
    );
    expect(risks.length).toBe(1);
    expect(risks[0]!.contracts[0]!.name).toBe("chargeCard");
    expect(risks[0]!.contracts[0]!.externalUnitIds).toContain("pod:checkout");
  });

  test("signals without path or repo produce nothing", () => {
    expect(
      deriveContractRisks([sig({ path: null }), sig({ repositoryFullName: null })], boundary),
    ).toEqual([]);
  });
});

describe("recurrences", () => {
  test("attention signals on the same path group; single sightings do not", () => {
    const recurrences = deriveRecurrences([
      sig({ severity: "error", occurredAt: "2026-12-10T10:00:00Z", title: "CI failed A" }),
      sig({ severity: "critical", occurredAt: "2026-12-12T10:00:00Z", title: "CI failed B" }),
      sig({ severity: "error", path: "src/other.ts", title: "One-off" }),
      sig({ severity: "info", title: "Routine commit" }),
    ]);
    expect(recurrences.length).toBe(1);
    expect(recurrences[0]!.count).toBe(2);
    expect(recurrences[0]!.path).toBe("src/charge.ts");
    expect(recurrences[0]!.firstAt).toBe("2026-12-10T10:00:00Z");
  });

  test("repeated title groups when path is absent", () => {
    const recurrences = deriveRecurrences([
      sig({ severity: "error", path: null, title: "build failed" }),
      sig({
        severity: "warning",
        path: null,
        title: "build failed",
        occurredAt: "2026-12-13T11:00:00Z",
      }),
    ]);
    expect(recurrences.length).toBe(1);
    expect(recurrences[0]!.path).toBeNull();
  });
});

describe("memory hits (consequence ledger joined to live activity)", () => {
  const lesson = (over: Partial<ConsequenceLesson>): ConsequenceLesson =>
    ({
      id: "l1",
      repository: "acme/billing",
      path: "src/charge.ts",
      kind: "protected-path",
      title: "charge.ts breaks often",
      lesson: "Changes here broke CI 4 times.",
      confidence: 0.8,
      reviews: 10,
      resolved: 9,
      breaks: 4,
      caught: 3,
      misses: 1,
      falseAlarms: 1,
      breakRate: 0.44,
      breakRatePercent: 44,
      baseRate: 0.1,
      lift: 4.4,
      riskMultiplier: 1.5,
      firstAt: "2026-11-01T00:00:00Z",
      lastAt: "2026-12-01T00:00:00Z",
      evidenceRefs: [],
      calibration: {} as ConsequenceLesson["calibration"],
      ...over,
    }) as ConsequenceLesson;

  test("a lesson with break evidence attaches to signals touching its path", () => {
    const hits = deriveMemoryHits([sig({})], [lesson({})]);
    expect(hits.length).toBe(1);
    expect(hits[0]!.breakRatePercent).toBe(44);
    expect(hits[0]!.matchedSignalTitles).toEqual(["Change chargeCard"]);
  });

  test("lessons without break evidence never attach", () => {
    const hits = deriveMemoryHits([sig({})], [lesson({ breaks: 0, lift: 1, kind: "stable-path" })]);
    expect(hits).toEqual([]);
  });

  test("lessons for other repos or untouched paths do not attach", () => {
    expect(deriveMemoryHits([sig({})], [lesson({ repository: "acme/other" })])).toEqual([]);
    expect(deriveMemoryHits([sig({ path: "src/unrelated.ts" })], [lesson({})])).toEqual([]);
  });
});

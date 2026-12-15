import { describe, expect, test } from "bun:test";
import {
  buildPreflight,
  deriveHandoffs,
  deriveRadar,
  findCollisions,
  type OpenPr,
} from "../src/lib/cross-changes";
import { classifyBoundaries } from "../src/lib/org-boundary";
import type { RepositorySnapshot } from "../src/lib/repository-graph";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";

const snap = (repo: string, files: Array<Record<string, unknown>>): RepositorySnapshot => ({
  repository: { full_name: repo },
  analysis: { files } as RepositorySnapshot["analysis"],
});

const boundary = classifyBoundaries(
  [
    snap("acme/billing", [
      { path: "src/charge.ts", exports: ["chargeCard"], imports: [] },
      { path: "src/internal.ts", exports: ["helper"], imports: [{ target: "src/charge.ts" }] },
    ]),
    snap("acme/store", [
      { path: "src/checkout.ts", exports: ["checkout"], imports: [{ target: "src/charge.ts" }] },
    ]),
  ],
  (repo) => (repo === "acme/billing" ? "pod:payments" : "pod:checkout"),
);

const pr = (over: Partial<OpenPr>): OpenPr => ({
  repositoryFullName: "acme/billing",
  number: "1",
  title: "Change",
  unitId: "pod:payments",
  touchedPaths: [],
  ...over,
});

describe("cross-team collisions (pre-merge, semantic)", () => {
  test("two PRs touching the same public contract collide", () => {
    const collisions = findCollisions(
      [
        pr({ number: "88", touchedPaths: ["src/charge.ts"] }),
        pr({ number: "91", touchedPaths: ["src/charge.ts"] }),
      ],
      boundary,
    );
    expect(collisions.length).toBe(1);
    expect(collisions[0]!.kind).toBe("shared-contract");
    expect(collisions[0]!.prs.map((p) => p.number)).toEqual(["88", "91"]);
    expect(collisions[0]!.verdict).toContain("same public contract");
  });

  test("contract change + downstream consumer change collide across pods", () => {
    const collisions = findCollisions(
      [
        pr({ number: "88", touchedPaths: ["src/charge.ts"] }),
        pr({
          repositoryFullName: "acme/store",
          unitId: "pod:checkout",
          number: "12",
          touchedPaths: ["src/checkout.ts"],
        }),
      ],
      boundary,
    );
    expect(collisions.length).toBe(1);
    expect(collisions[0]!.kind).toBe("downstream-break");
    expect(collisions[0]!.affectedUnitIds).toContain("pod:checkout");
    expect(collisions[0]!.affectedUnitIds).toContain("pod:payments");
  });

  test("a solo change is not a collision; internal-only changes never collide", () => {
    expect(findCollisions([pr({ touchedPaths: ["src/charge.ts"] })], boundary)).toEqual([]);
    expect(
      findCollisions(
        [
          pr({ number: "1", touchedPaths: ["src/internal.ts"] }),
          pr({ number: "2", touchedPaths: ["src/internal.ts"] }),
        ],
        boundary,
      ),
    ).toEqual([]);
  });
});

describe("pre-flight ground truth", () => {
  const lesson = {
    id: "l1",
    repository: "acme/billing",
    path: "src/charge.ts",
    kind: "protected-path",
    title: "Treat this path as protected",
    lesson: "broke often",
    confidence: 0.8,
    reviews: 10,
    resolved: 9,
    breaks: 4,
    caught: 3,
    misses: 1,
    falseAlarms: 0,
    breakRate: 0.44,
    breakRatePercent: 44,
    baseRate: 0.1,
    lift: 4.4,
    riskMultiplier: 1.5,
    firstAt: "2026-11-01T00:00:00Z",
    lastAt: "2026-12-01T00:00:00Z",
    evidenceRefs: [],
    calibration: {},
  } as ConsequenceLesson;

  test("shows downstream pods, active edits and the historical invariant", () => {
    const prA = pr({ number: "88", touchedPaths: ["src/charge.ts"] });
    const prB = pr({
      repositoryFullName: "acme/store",
      unitId: "pod:checkout",
      number: "12",
      touchedPaths: ["src/checkout.ts"],
    });
    const collisions = findCollisions([prA, prB], boundary);
    const entries = buildPreflight([prA, prB], boundary, [lesson], collisions);
    const entryA = entries.find((e) => e.pr.number === "88")!;
    expect(entryA.contracts.map((c) => c.name)).toEqual(["chargeCard"]);
    expect(entryA.contracts[0]!.externalUnitIds).toContain("pod:checkout");
    expect(entryA.activeEdits.map((p) => p.number)).toEqual(["12"]);
    expect(entryA.invariants[0]!.breakRatePercent).toBe(44);
  });

  test("same-repo consumers also trigger pre-flight (single-repo workspaces)", () => {
    const internalOnly = classifyBoundaries(
      [
        snap("acme/billing", [
          { path: "src/charge.ts", exports: ["chargeCard"], imports: [] },
          { path: "src/internal.ts", exports: ["helper"], imports: [{ target: "src/charge.ts" }] },
        ]),
      ],
      () => "pod:payments",
    );
    const charge = internalOnly.find((c) => c.name === "chargeCard")!;
    expect(charge.visibility).toBe("internal"); // no cross-repo consumer in fixture
    const entries = buildPreflight([pr({ touchedPaths: ["src/charge.ts"] })], internalOnly, [], []);
    expect(entries.length).toBe(1);
    expect(entries[0]!.contracts[0]!.name).toBe("chargeCard");
  });

  test("changes touching no public contract get no pre-flight entry", () => {
    expect(
      buildPreflight([pr({ touchedPaths: ["src/internal.ts"] })], boundary, [lesson], []),
    ).toEqual([]);
  });
});

describe("collision radar (live presence + boundary reviews)", () => {
  const units = [
    { id: "pod:payments", leadLogin: "amy" },
    { id: "pod:checkout", leadLogin: "cy" },
  ];

  test("two pods editing one contract simultaneously flag a collision", () => {
    const radar = deriveRadar(
      [
        pr({
          number: "88",
          touchedPaths: ["src/charge.ts"],
          authorLogin: "amy",
          updatedAt: "2026-12-14T09:00:00Z",
        }),
        pr({
          repositoryFullName: "acme/billing",
          unitId: "pod:checkout",
          number: "90",
          touchedPaths: ["src/charge.ts"],
          authorLogin: "cy",
          updatedAt: "2026-12-14T10:00:00Z",
        }),
      ],
      boundary,
      units,
    );
    expect(radar.presence.length).toBe(1);
    expect(radar.presence[0]!.collision).toBe(true);
    expect(radar.presence[0]!.ownerLeadLogin).toBe("amy");
    // Most recent edit first.
    expect(radar.presence[0]!.edits[0]!.pr.number).toBe("90");
    // The checkout-pod edit crosses the payments boundary -> review routed to amy.
    expect(radar.reviews.length).toBe(1);
    expect(radar.reviews[0]!.reviewByLeadLogin).toBe("amy");
    expect(radar.reviews[0]!.notifyUnitIds).toContain("pod:checkout");
  });

  test("single-pod edit is presence without collision or review", () => {
    const radar = deriveRadar(
      [pr({ touchedPaths: ["src/charge.ts"], authorLogin: "amy" })],
      boundary,
      units,
    );
    expect(radar.presence[0]!.collision).toBe(false);
    expect(radar.reviews).toEqual([]);
  });

  test("no boundary touches -> empty radar", () => {
    const radar = deriveRadar([pr({ touchedPaths: ["src/internal.ts"] })], boundary, units);
    expect(radar.presence).toEqual([]);
    expect(radar.reviews).toEqual([]);
  });
});

describe("handoffs + living invariants", () => {
  const lesson = {
    id: "l1",
    repository: "acme/billing",
    path: "src/charge.ts",
    kind: "protected-path",
    title: "Treat this path as protected",
    lesson: "Changes to src/charge.ts broke something in about 44% of reviewed changes.",
    confidence: 0.8,
    reviews: 10,
    resolved: 9,
    breaks: 4,
    caught: 3,
    misses: 1,
    falseAlarms: 0,
    breakRate: 0.44,
    breakRatePercent: 44,
    baseRate: 0.1,
    lift: 4.4,
    riskMultiplier: 1.5,
    firstAt: "2026-11-01T00:00:00Z",
    lastAt: "2026-12-01T00:00:00Z",
    evidenceRefs: [],
    calibration: {},
  } as unknown as ConsequenceLesson;

  test("in-flight upstream change signals downstream pods waiting on it", () => {
    const prA = pr({ number: "88", touchedPaths: ["src/charge.ts"], authorLogin: "amy" });
    const collisions = findCollisions([prA], boundary);
    const preflight = buildPreflight([prA], boundary, [lesson], collisions);
    const handoffs = deriveHandoffs({
      preflight,
      threads: [],
      boundary,
      lessons: [lesson],
      units: [],
    });
    expect(handoffs.lanes.length).toBe(1);
    expect(handoffs.lanes[0]!.status).toBe("in-flight");
    expect(handoffs.lanes[0]!.downstreamUnitIds).toContain("pod:checkout");
    expect(handoffs.lanes[0]!.signal).toContain("waiting on it");
    // The lesson attaches to the exact contract edge as a living invariant.
    expect(handoffs.invariants.length).toBe(1);
    expect(handoffs.invariants[0]!.contractName).toBe("chargeCard");
    expect(handoffs.invariants[0]!.breakRatePercent).toBe(44);
  });

  test("contained thread becomes an unblocked lane; unproven lessons never attach", () => {
    const handoffs = deriveHandoffs({
      preflight: [],
      threads: [
        {
          originRef: "commit:abc123",
          ownerUnitId: "pod:payments",
          unitIds: ["pod:payments", "pod:checkout"],
          state: "contained",
        },
        {
          originRef: "commit:open1",
          ownerUnitId: "pod:payments",
          unitIds: ["pod:payments", "pod:checkout"],
          state: "open",
        },
      ],
      boundary,
      lessons: [{ ...lesson, breaks: 0, lift: 1 } as ConsequenceLesson],
      units: [],
    });
    expect(handoffs.lanes.length).toBe(1);
    expect(handoffs.lanes[0]!.status).toBe("unblocked");
    expect(handoffs.lanes[0]!.downstreamUnitIds).toEqual(["pod:checkout"]);
    expect(handoffs.invariants).toEqual([]);
  });
});

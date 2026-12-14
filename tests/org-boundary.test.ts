import { describe, expect, test } from "bun:test";
import {
  classifyBoundaries,
  groupMergeBundles,
  groupRootThreads,
  type ThreadSymptom,
} from "../src/lib/org-boundary";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

function snapshot(repo: string, files: Array<Record<string, unknown>>): RepositorySnapshot {
  return {
    repository: { full_name: repo },
    analysis: { files } as RepositorySnapshot["analysis"],
  };
}

const billing = snapshot("acme/billing", [
  {
    path: "src/charge.ts",
    exports: ["chargeCard"],
    imports: [],
  },
  {
    path: "src/internal.ts",
    exports: ["helper"],
    imports: [{ target: "src/charge.ts" }],
  },
]);
const store = snapshot("acme/store", [
  {
    path: "src/checkout.ts",
    exports: ["checkout"],
    imports: [{ target: "src/charge.ts" }],
  },
]);
const units: Record<string, string> = {
  "acme/billing": "pod:payments",
  "acme/store": "pod:checkout",
};
const unitOf = (repo: string) => units[repo] ?? "org";

describe("boundary classification", () => {
  test("contract consumed from another pod is public; same-pod only is internal", () => {
    const boundary = classifyBoundaries([billing, store], unitOf);
    const charge = boundary.find((c) => c.name === "chargeCard")!;
    expect(charge.visibility).toBe("public");
    expect(charge.ownerUnitId).toBe("pod:payments");
    expect(charge.externalConsumers.map((c) => c.repository)).toContain("acme/store");

    const helper = boundary.find((c) => c.name === "helper")!;
    expect(helper.visibility).toBe("internal");
  });
});

describe("boundary visibility", () => {
  test("cross-repo consumer in the SAME unit still counts as public", () => {
    const both = classifyBoundaries(
      [
        snapshot("acme/billing", [{ path: "src/charge.ts", exports: ["chargeCard"], imports: [] }]),
        snapshot("acme/store", [
          {
            path: "src/checkout.ts",
            exports: ["checkout"],
            imports: [{ target: "src/charge.ts" }],
          },
        ]),
      ],
      () => "pod:only",
    );
    const charge = both.find((c) => c.name === "chargeCard")!;
    expect(charge.visibility).toBe("public");
  });

  test("consumers only in the owning repo stay internal", () => {
    const internal = classifyBoundaries(
      [
        snapshot("acme/billing", [
          { path: "src/charge.ts", exports: ["chargeCard"], imports: [] },
          { path: "src/internal.ts", exports: ["helper"], imports: [{ target: "src/charge.ts" }] },
        ]),
      ],
      () => "pod:only",
    );
    expect(internal.find((c) => c.name === "chargeCard")!.visibility).toBe("internal");
  });
});

describe("merge bundles", () => {
  const boundary = classifyBoundaries([billing, store], unitOf);

  test("PRs touching the same public contract bundle together; contained PRs do not", () => {
    const bundles = groupMergeBundles(
      [
        {
          repositoryFullName: "acme/billing",
          number: "88",
          title: "Change chargeCard signature",
          touchedPaths: ["src/charge.ts"],
        },
        {
          repositoryFullName: "acme/billing",
          number: "91",
          title: "Update chargeCard docs",
          touchedPaths: ["src/charge.ts", "README.md"],
        },
        {
          repositoryFullName: "acme/billing",
          number: "92",
          title: "Tidy internal helper",
          touchedPaths: ["src/internal.ts"],
        },
      ],
      boundary,
    );
    expect(bundles.length).toBe(1);
    expect(bundles[0]!.prs.map((p) => p.number)).toEqual(["88", "91"]);
    expect(bundles[0]!.verdict).toContain("pod:checkout");
    expect(bundles[0]!.contracts.map((c) => c.name)).toEqual(["chargeCard"]);
  });

  test("no public contracts touched -> no bundles", () => {
    expect(
      groupMergeBundles(
        [
          {
            repositoryFullName: "acme/billing",
            number: "92",
            title: "Tidy internal helper",
            touchedPaths: ["src/internal.ts"],
          },
        ],
        boundary,
      ),
    ).toEqual([]);
  });
});

describe("root-cause threads", () => {
  const symptom = (over: Partial<ThreadSymptom>): ThreadSymptom => ({
    kind: "issue",
    repositoryFullName: "acme/store",
    unitId: "pod:checkout",
    title: "Checkout fails",
    state: "open",
    originRefs: [],
    ...over,
  });

  test("symptoms sharing an origin commit collapse into one thread", () => {
    const threads = groupRootThreads([
      symptom({ title: "Checkout fails", originRefs: ["commit:abc123"] }),
      symptom({
        title: "Notify retry loop",
        repositoryFullName: "acme/notify",
        unitId: "pod:platform",
        originRefs: ["commit:abc123", "commit:def456"],
      }),
      symptom({ title: "Unrelated bug", originRefs: ["commit:xyz789"] }),
      symptom({ title: "No evidence", originRefs: [] }),
    ]);
    expect(threads.length).toBe(2);
    const main = threads.find((t) => t.originRef === "commit:abc123")!;
    expect(main.symptoms.length).toBe(2);
    expect(main.unitIds).toEqual(["pod:checkout", "pod:platform"]);
    expect(main.state).toBe("open");
  });

  test("thread is contained when every linked issue is closed", () => {
    const threads = groupRootThreads([
      symptom({ state: "closed", originRefs: ["commit:abc123"] }),
      symptom({ kind: "signal", state: "error", originRefs: ["commit:abc123"] }),
    ]);
    expect(threads.length).toBe(1);
    expect(threads[0]!.state).toBe("contained");
  });

  test("no origin refs anywhere -> no threads (never guessed)", () => {
    expect(groupRootThreads([symptom({}), symptom({ title: "x" })])).toEqual([]);
  });
});

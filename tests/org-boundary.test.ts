import { describe, expect, test } from "bun:test";
import { classifyBoundaries, groupMergeBundles } from "../src/lib/org-boundary";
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

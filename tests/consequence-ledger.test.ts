import { describe, expect, test } from "bun:test";
import { contractImpact, contractsForSnapshot } from "../src/lib/contracts";
import { joinOutcomes, ledgerAccuracy, outcomeBreak } from "../src/lib/consequence-ledger";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

function snapshot(repo: string, files: Array<Record<string, unknown>>): RepositorySnapshot {
  return {
    repository: { full_name: repo, default_branch: "main", description: null, html_url: "" },
    files: [],
    commits: [],
    branches: [],
    pull_requests: [],
    issues: [],
    contributors: [],
    dependency_graph: { generated_at: "", method: "", scanned_files: 0, edges: [] },
    validation_profile: { commands: ["npm test"] },
    analysis: {
      files,
      services: [],
      resources: [],
      cycles: [],
      stats: { treeFiles: 1, sourceFiles: 1, analyzedFiles: 1, internalEdges: 1, externalPackages: 0, unresolvedImports: 0, skippedFiles: 0, loc: 10, durationMs: 1 },
    },
  } as unknown as RepositorySnapshot;
}

const api = snapshot("acme/api", [
  {
    path: "src/routes/orders.ts",
    exports: ["placeOrder"],
    imports: [],
    envVars: [{ name: "DATABASE_URL", line: 2 }],
    services: [],
    resources: [],
  },
]);
const web = snapshot("acme/web", [
  {
    path: "src/checkout.ts",
    exports: ["checkout"],
    imports: [{ specifier: "./orders", target: "src/routes/orders.ts", line: 4 }],
    envVars: [],
    services: [],
    resources: [],
  },
]);

describe("contract registry", () => {
  test("extracts exports and env contracts from analysed files", () => {
    const contracts = contractsForSnapshot(api);
    expect(contracts.some((contract) => contract.kind === "export" && contract.name === "placeOrder")).toBe(true);
    expect(contracts.some((contract) => contract.kind === "env" && contract.name === "DATABASE_URL")).toBe(true);
  });

  test("detects a cross-repo consumer of a changed contract", () => {
    const impact = contractImpact([api, web], ["src/routes/orders.ts"], "acme/api");
    expect(impact.touched.some((contract) => contract.name === "placeOrder")).toBe(true);
    expect(impact.crossRepo.some((entry) => entry.consumer.startsWith("acme/web:"))).toBe(true);
  });
});

describe("consequence ledger", () => {
  test("classifies breaking outcomes from production signals", () => {
    expect(outcomeBreak(null)).toBeNull();
    expect(
      outcomeBreak({ repository: "acme/api", severity: "critical", eventType: "issues" }),
    ).toBe(true);
    expect(
      outcomeBreak({ repository: "acme/api", severity: "info", summary: "workflow passed" }),
    ).toBe(false);
  });

  test("scores predictions against outcomes in the same repository", () => {
    const base = "2026-11-26T10:00:00Z";
    const records = joinOutcomes(
      [
        { at: base, props: { repository: "acme/api", verdict: "risk" } },
        { at: base, props: { repository: "acme/web", verdict: "safe" } },
      ],
      [
        {
          at: "2026-11-26T11:00:00Z",
          props: { repository: "acme/api", severity: "critical", eventType: "issues" },
        },
        {
          at: "2026-11-26T11:30:00Z",
          props: { repository: "acme/web", severity: "info", summary: "workflow passed" },
        },
      ],
    );
    const accuracy = ledgerAccuracy(records);
    expect(accuracy.recorded).toBe(2);
    expect(accuracy.resolved).toBe(2);
    expect(accuracy.accuracy).toBe(100);
    expect(accuracy.breaks).toBe(1);
  });
});

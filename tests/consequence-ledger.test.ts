import { describe, expect, test } from "bun:test";
import { contractImpact, contractsForSnapshot } from "../src/lib/contracts";
import {
  joinOutcomes,
  ledgerAccuracy,
  outcomeBreak,
  outcomeTouchesPath,
} from "../src/lib/consequence-ledger";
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

  test("detects when an outcome touched the reviewed path", () => {
    expect(
      outcomeTouchesPath(
        { repository: "acme/api", paths: ["src/routes/orders.ts"] },
        "src/routes/orders.ts",
      ),
    ).toBe(true);
    expect(
      outcomeTouchesPath(
        { repository: "acme/api", paths: ["src/routes/orders.ts"] },
        "src/routes/users.ts",
      ),
    ).toBe(false);
    expect(outcomeTouchesPath({ repository: "acme/api" }, "src/routes/orders.ts")).toBe(false);
  });

  test("prefers a causal path match over a closer unrelated outcome", () => {
    const records = joinOutcomes(
      [{ at: "2026-11-26T10:00:00Z", props: { repository: "acme/api", path: "src/routes/orders.ts", verdict: "risk" } }],
      [
        {
          at: "2026-11-26T10:10:00Z",
          props: { repository: "acme/api", severity: "info", summary: "unrelated pass" },
        },
        {
          at: "2026-11-26T12:00:00Z",
          props: {
            repository: "acme/api",
            severity: "critical",
            eventType: "workflow_run",
            paths: ["src/routes/orders.ts"],
          },
        },
      ],
    );
    expect(records[0]?.attribution).toBe("path");
    expect(records[0]?.outcome?.severity).toBe("critical");
  });

  test("an exact reference beats everything else", () => {
    const records = joinOutcomes(
      [{ at: "2026-11-26T10:00:00Z", props: { repository: "acme/api", path: "src/a.ts", verdict: "safe", ref: "draft-1" } }],
      [
        {
          at: "2026-11-26T10:30:00Z",
          props: { repository: "acme/api", severity: "info", summary: "unrelated" },
        },
        {
          at: "2026-11-26T11:30:00Z",
          props: { repository: "acme/api", severity: "critical", eventType: "issues", ref: "draft-1" },
        },
      ],
    );
    expect(records[0]?.attribution).toBe("exact");
    expect(records[0]?.outcome?.severity).toBe("critical");
  });

  test("records no attribution when nothing matched", () => {
    const records = joinOutcomes(
      [{ at: "2026-11-26T10:00:00Z", props: { repository: "acme/api", verdict: "safe" } }],
      [],
    );
    expect(records[0]?.attribution).toBe("none");
    expect(records[0]?.outcome).toBeNull();
  });

  test("never resolves a review with an outcome for a different file", () => {
    const records = joinOutcomes(
      [
        {
          at: "2026-11-26T10:00:00Z",
          props: { repository: "acme/api", path: "src/checkout/retry.ts", verdict: "risk" },
        },
      ],
      [
        {
          at: "2026-11-26T11:00:00Z",
          props: {
            repository: "acme/api",
            eventType: "workflow_run",
            severity: "info",
            summary: "banner build passed",
            paths: ["src/ads/banner.ts"],
          },
        },
      ],
    );
    expect(records[0]?.attribution).toBe("none");
    expect(records[0]?.outcome).toBeNull();
  });

  test("still matches by repository when the outcome names no files", () => {
    const records = joinOutcomes(
      [
        {
          at: "2026-11-26T10:00:00Z",
          props: { repository: "acme/api", path: "src/checkout/retry.ts", verdict: "risk" },
        },
      ],
      [
        {
          at: "2026-11-26T11:00:00Z",
          props: { repository: "acme/api", eventType: "issues", severity: "critical" },
        },
      ],
    );
    expect(records[0]?.attribution).toBe("repository");
    expect(records[0]?.outcome?.severity).toBe("critical");
  });

  test("counts exact and causal matches separately", () => {
    const records = joinOutcomes(
      [{ at: "2026-11-26T10:00:00Z", props: { repository: "acme/api", path: "src/a.ts", verdict: "safe", ref: "d1" } }],
      [
        {
          at: "2026-11-26T11:00:00Z",
          props: { repository: "acme/api", severity: "info", summary: "passed", ref: "d1" },
        },
      ],
    );
    const accuracy = ledgerAccuracy(records);
    expect(accuracy.exact).toBe(1);
    expect(accuracy.causal).toBe(0);
  });
});

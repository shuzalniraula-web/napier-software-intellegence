import { describe, expect, test } from "bun:test";
import { buildEvidence, type PeerRepo } from "../src/lib/evidence";
import type { RepoAnalysis, RepoHistory } from "../src/lib/analysis/types";

/** Minimal but real-shaped analysis for one file, built from the shared shapes. */
function analysis(overrides: Partial<RepoAnalysis> = {}): RepoAnalysis {
  return {
    version: 1,
    generatedAt: "2026-12-01T00:00:00.000Z",
    method: "typescript-ast",
    ref: "abc123",
    packages: [],
    services: [
      {
        id: "supabase",
        name: "Supabase",
        category: "database",
        packages: ["@supabase/supabase-js"],
        envVars: ["SUPABASE_URL"],
        files: ["src/lib/billing.ts"],
        evidence: [{ path: "src/lib/billing.ts", reason: "import", line: 4 }],
      },
    ],
    resources: [
      {
        id: "table:subscriptions",
        kind: "table",
        name: "subscriptions",
        service: "supabase",
        definedIn: ["supabase/migrations/1.sql"],
        uses: [{ path: "src/lib/billing.ts", line: 12 }],
      },
    ],
    envVars: [{ name: "FEATURE_BILLING_V2", files: ["src/lib/billing.ts"] }],
    cycles: [["src/lib/billing.ts", "src/lib/payments.ts", "src/lib/billing.ts"]],
    stats: {
      treeFiles: 3,
      sourceFiles: 3,
      analyzedFiles: 3,
      internalEdges: 2,
      externalPackages: 7,
      unresolvedImports: 0,
      skippedFiles: 0,
      loc: 120,
      durationMs: 10,
    },
    limitations: [],
    symbolRelations: [],
    dataFlows: [],
    files: [
      {
        path: "src/lib/billing.ts",
        language: "ts",
        loc: 40,
        packageDir: "",
        role: "lib",
        imports: [
          {
            specifier: "@supabase/supabase-js",
            line: 1,
            kind: "external",
            target: "@supabase/supabase-js/createClient",
            typeOnly: false,
            dynamic: false,
          },
          {
            specifier: "./payments",
            line: 2,
            kind: "internal",
            target: "src/lib/payments.ts",
            typeOnly: false,
            dynamic: false,
          },
          { specifier: "./payments", line: 3, kind: "internal", target: "src/lib/payments.ts", typeOnly: false, dynamic: false },
        ],
        exports: ["chargeCard", "formatTotal"],
        functions: ["chargeCard"],
        classes: [],
        envVars: ["FEATURE_BILLING_V2"],
        services: ["supabase"],
        resources: [{ id: "table:subscriptions", line: 12 }],
        symbols: [],
      },
      {
        path: "src/lib/payments.ts",
        language: "ts",
        loc: 30,
        packageDir: "",
        role: "lib",
        imports: [],
        exports: ["charge"],
        functions: [],
        classes: [],
        envVars: [],
        services: [],
        resources: [],
        symbols: [],
      },
      {
        path: "src/app/page.tsx",
        language: "tsx",
        loc: 12,
        packageDir: "",
        role: "component",
        imports: [
          { specifier: "@/lib/billing", line: 1, kind: "internal", target: "src/lib/billing.ts", typeOnly: false, dynamic: false },
        ],
        exports: ["Page"],
        functions: [],
        classes: [],
        envVars: [],
        services: [],
        resources: [],
        symbols: [],
      },
      {
        path: "src/app/admin.tsx",
        language: "tsx",
        loc: 9,
        packageDir: "",
        role: "component",
        imports: [
          { specifier: "@/lib/billing", line: 2, kind: "internal", target: "src/lib/billing.ts", typeOnly: false, dynamic: false },
        ],
        exports: ["Admin"],
        functions: [],
        classes: [],
        envVars: [],
        services: [],
        resources: [],
        symbols: [],
      },
      {
        path: "tests/billing.test.ts",
        language: "ts",
        loc: 20,
        packageDir: "",
        role: "test",
        imports: [],
        exports: [],
        functions: [],
        classes: [],
        envVars: [],
        services: [],
        resources: [],
        symbols: [],
      },
    ],
    ...overrides,
  };
}

function history(overrides: Partial<RepoHistory> = {}): RepoHistory {
  return {
    generatedAt: "2026-12-02T00:00:00.000Z",
    commits: [
      {
        sha: "aaa111",
        message: "tune retries",
        author: "dev",
        date: "2026-12-01T10:00:00.000Z",
        files: ["src/lib/billing.ts", "src/lib/retries.ts"],
        url: "https://github.com/a/b/commit/aaa111",
      },
    ],
    pullRequests: [],
    limitations: [],
    ...overrides,
  };
}

function lines(report: { sections: Array<{ title: string; lines: Array<{ text: string }> }> }) {
  const found = new Map<string, string[]>();
  for (const section of report.sections) found.set(section.title, section.lines.map((l) => l.text));
  return found;
}

describe("evidence: cross-repository links an agent cannot see alone", () => {
  test("names the other repositories that share this contract", () => {
    const peers: PeerRepo[] = [
      {
        repository: "acme/checkout",
        services: ["supabase"],
        resources: ["table:subscriptions"],
        envVars: [],
        commits: [{ date: "2026-12-01T09:00:00.000Z", sha: "zzz" }],
      },
    ];
    const report = buildEvidence({
      repository: "acme/core",
      path: "src/lib/billing.ts",
      analysis: analysis(),
      history: history(),
      peers,
    });
    const contracts = lines(report).get("Contracts") ?? [];
    expect(contracts.some((line) => line.includes("Contract across repositories"))).toBe(true);
    expect(contracts.some((line) => line.includes("Shared data: table:subscriptions"))).toBe(true);
    // The same service is listed as a local contract too, with its evidence.
    expect(contracts.some((line) => line.includes("Uses supabase"))).toBe(true);
  });

  test("reports cross-repository co-shipping from real git dates", () => {
    const peers: PeerRepo[] = [
      {
        repository: "acme/checkout",
        services: [],
        resources: [],
        envVars: [],
        commits: [
          { date: "2026-12-01T09:30:00.000Z", sha: "zzz1" },
          { date: "2026-12-01T14:00:00.000Z", sha: "zzz2" },
          { date: "2026-11-20T09:00:00.000Z", sha: "zzz3" },
        ],
      },
    ];
    const report = buildEvidence({
      repository: "acme/core",
      path: "src/lib/billing.ts",
      analysis: analysis(),
      history: history(),
      peers,
    });
    const operations = lines(report).get("Operations") ?? [];
    const shipped = operations.find((line) => line.includes("Co-shipped with acme/checkout"));
    expect(shipped).toContain("2 commit(s)");
  });

  test("does not invent co-shipping when the days do not overlap", () => {
    const peers: PeerRepo[] = [
      {
        repository: "acme/checkout",
        services: [],
        resources: [],
        envVars: [],
        commits: [{ date: "2026-10-01T09:00:00.000Z", sha: "zzz" }],
      },
    ];
    const report = buildEvidence({
      repository: "acme/core",
      path: "src/lib/billing.ts",
      analysis: analysis(),
      history: history(),
      peers,
    });
    const operations = lines(report).get("Operations") ?? [];
    expect(operations.some((line) => line.includes("Co-shipped"))).toBe(false);
  });

  test("excludes the evidence's own repository from peer links", () => {
    const peers: PeerRepo[] = [
      {
        repository: "acme/core",
        services: ["supabase"],
        resources: ["table:subscriptions"],
        envVars: [],
        commits: [{ date: "2026-12-01T09:00:00.000Z", sha: "self" }],
      },
    ];
    const report = buildEvidence({
      repository: "acme/core",
      path: "src/lib/billing.ts",
      analysis: analysis(),
      history: history(),
      peers,
    });
    const contracts = lines(report).get("Contracts") ?? [];
    const operations = lines(report).get("Operations") ?? [];
    expect(contracts.some((line) => line.includes("Contract across repositories"))).toBe(false);
    expect(operations.some((line) => line.includes("Co-shipped"))).toBe(false);
  });

  test("still carries the structural constraint and dependency honesty without peers", () => {
    const report = buildEvidence({
      repository: "acme/core",
      path: "src/lib/billing.ts",
      analysis: analysis(),
      history: history(),
    });
    const structure = lines(report).get("Structure") ?? [];
    expect(structure.some((line) => line.includes("import cycle"))).toBe(true);
    expect(structure.some((line) => line.includes("Constraint: changing chargeCard means updating 2 place(s)"))).toBe(true);
    expect(structure.some((line) => line.includes("changed with this 1 time(s) but never imports it"))).toBe(true);
    const operations = lines(report).get("Operations") ?? [];
    expect(operations.some((line) => line.includes("1 external package(s) imported here"))).toBe(true);
    expect(operations.some((line) => line.includes("Traffic, error rates and cloud spend are not connected"))).toBe(true);
  });
});
import { describe, expect, test } from "bun:test";
import { reviewChange } from "../src/lib/change-intelligence";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";
import type { AnalyzedFile, RepoAnalysis, RepoHistory } from "../src/lib/analysis/types";

const TARGET = "src/orders/service.ts";

function makeNode(): GraphNode {
  return {
    id: "orders",
    label: "Orders",
    kind: "module",
    summary: "Order orchestration",
    owners: ["commerce"],
    dependencies: ["payments", "catalog"],
    dependents: ["checkout", "admin"],
    blast: { services: 2, modules: 3, files: 8, teams: 1, level: "Moderate" },
    expandable: true,
    analysisRef: { type: "module", key: "src/orders", paths: [TARGET] },
  };
}

function makeSnapshot(overrides: {
  files?: AnalyzedFile[];
  commits?: RepoHistory["commits"];
  issues?: unknown[];
  cycles?: string[][];
} = {}): RepositorySnapshot {
  const analysis = {
    stats: {
      analyzedFiles: 4,
      loc: 900,
      unresolvedImports: 0,
    },
    files: overrides.files ?? [
      {
        path: TARGET,
        role: "service",
        loc: 120,
        exports: ["placeOrder"],
        imports: [],
        services: ["postgres"],
        resources: [],
      },
      {
        path: "src/checkout/cart.ts",
        role: "route",
        loc: 60,
        exports: ["cart"],
        imports: [{ specifier: "./orders", target: TARGET, line: 3 }],
        services: [],
        resources: [],
      },
    ],
    packages: [{ name: "app", dir: "src" }],
    services: [{ id: "postgres", name: "Postgres", category: "database", files: [TARGET] }],
    resources: [{ id: "orders", kind: "table", name: "orders", service: "postgres", uses: [{ path: TARGET, line: 7 }] }],
    cycles: overrides.cycles ?? [],
    limitations: [],
  } as unknown as RepoAnalysis;
  return {
    repository: { full_name: "acme/shop" },
    analysis,
    history: {
      commits: overrides.commits ?? [
        { sha: "abc", message: "Add order retry", author: "sam", date: "2026-01-01", files: [TARGET] },
      ],
      pullRequests: [],
      limitations: [],
    },
    issues: overrides.issues ?? [],
  } as unknown as RepositorySnapshot;
}

const CLEAN = `export function placeOrder(input: unknown): unknown {
  return input;
}`;

describe("deterministic change review (no API key)", () => {
  test("a clean change is safe and deployable with all five pillars checked", () => {
    const review = reviewChange({ code: CLEAN, node: makeNode(), snapshot: makeSnapshot(), path: TARGET });
    expect(review.verdict).toBe("safe");
    expect(review.deployable).toBe(true);
    expect(review.prerequisites.map((p) => p.id)).toEqual([
      "code_analysis",
      "architecture",
      "impact",
      "history",
      "memory",
    ]);
    expect(review.prerequisites.every((p) => p.findings.length > 0)).toBe(true);
    expect(review.checks).toHaveLength(7);
    expect(review.checks.every((c) => c.passed)).toBe(true);
    expect(review.score).toBeGreaterThan(60);
    expect(review.limits.join(" ")).toContain("did not compile");
  });

  test("cross-boundary imports are breaking and block deploy, with a reason", () => {
    const review = reviewChange({
      code: `import { secret } from "@/other-team/private";\nexport const x = secret;`,
      node: makeNode(),
      snapshot: makeSnapshot(),
      path: TARGET,
    });
    expect(review.verdict).toBe("breaking");
    expect(review.deployable).toBe(false);
    expect(review.reasons.join(" ")).toContain("cross the boundary");
    expect(review.checks.find((c) => c.label.includes("Architecture"))?.passed).toBe(false);
  });

  test("unbounded loops and module-scope secret reads are breaking", () => {
    const review = reviewChange({
      code: `const key = process.env.SECRET;\nexport function run() { while (true) {} }`,
      node: makeNode(),
      snapshot: makeSnapshot(),
      path: TARGET,
    });
    expect(review.verdict).toBe("breaking");
    expect(review.reasons.join(" ")).toContain("Unbounded retry loop");
    expect(review.reasons.join(" ")).toContain("Secret read");
  });

  test("advisory-only findings produce a risk verdict, never a silent deploy", () => {
    const review = reviewChange({
      code: `export function parse(x: any) { return x; }`,
      node: makeNode(),
      snapshot: makeSnapshot(),
      path: TARGET,
    });
    expect(review.verdict).toBe("risk");
    expect(review.deployable).toBe(false);
    expect(review.reasons.join(" ")).toContain("Untyped value");
  });

  test("affected parts include importers, packages, services and resources with health", () => {
    const review = reviewChange({ code: CLEAN, node: makeNode(), snapshot: makeSnapshot(), path: TARGET });
    expect(review.affected).toContain(TARGET);
    expect(review.affected).toContain("src/checkout/cart.ts");
    expect(review.parts.some((p) => p.kind === "package")).toBe(true);
    expect(review.parts.some((p) => p.kind === "service")).toBe(true);
    expect(review.parts.some((p) => p.kind === "resource")).toBe(true);
    expect(review.parts.every((p) => p.health >= 0 && p.health <= 100)).toBe(true);
    expect(review.parts.every((p) => p.reason.length > 0)).toBe(true);
  });

  test("without a snapshot the review still runs but honestly reports limited evidence", () => {
    const review = reviewChange({ code: CLEAN, node: makeNode() });
    expect(review.verdict).not.toBe("breaking");
    expect(review.prerequisites.find((p) => p.id === "code_analysis")?.status).toBe("missing");
    expect(review.prerequisites.find((p) => p.id === "history")?.status).toBe("missing");
    expect(review.prerequisites.find((p) => p.id === "code_analysis")?.findings.join(" ")).toContain(
      "No compiler analysis in this snapshot",
    );
  });

  test("a production-severity incident on the target path blocks the deploy", () => {
    const review = reviewChange({
      code: CLEAN,
      node: makeNode(),
      snapshot: makeSnapshot({
        issues: [
          {
            number: 42,
            title: "service.ts outage in production",
            body: "orders service failed",
            labels: ["critical"],
          },
        ],
      }),
      path: TARGET,
    });
    expect(review.verdict).toBe("breaking");
    expect(review.reasons.join(" ")).toContain("Production-severity issue #42");
  });

  test("part health drops as history churn and linked issues accumulate", () => {
    const calm = reviewChange({ code: CLEAN, node: makeNode(), snapshot: makeSnapshot(), path: TARGET });
    const churned = reviewChange({
      code: CLEAN,
      node: makeNode(),
      snapshot: makeSnapshot({
        commits: Array.from({ length: 8 }, (_, i) => ({
          sha: String(i),
          message: `change ${i}`,
          author: "sam",
          date: "2026-01-01",
          files: [TARGET],
        })),
        issues: [{ number: 1, title: "service.ts flaky", body: "", labels: [] }],
      }),
      path: TARGET,
    });
    expect(churned.parts[0]!.health).toBeLessThan(calm.parts[0]!.health);
  });
});

import { describe, expect, it } from "bun:test";
import { buildDependencyModel } from "../src/lib/dependency-model";
import type { GraphNode } from "../src/lib/graph-data";

const file = (path: string, extra: Record<string, unknown> = {}) => ({
  path,
  language: "typescript",
  loc: 10,
  packageDir: "",
  role: "module",
  imports: [],
  exports: [],
  functions: [],
  classes: [],
  envVars: [],
  services: [],
  resources: [],
  symbols: [],
  ...extra,
});

const internal = (target: string) => ({ kind: "internal", target, line: 1, typeOnly: false });

const billingAnalysis = {
  files: [
    file("src/routes/api/payments.ts", {
      imports: [internal("src/lib/billing.ts")],
      services: ["supabase", "stripe"],
      resources: [{ id: "supabase:table:orders", line: 3 }],
    }),
    file("src/routes/api/refunds.ts", {
      imports: [internal("src/routes/api/payments.ts")],
    }),
    file("src/lib/billing.ts"),
  ],
  services: [
    { id: "supabase", name: "Supabase", category: "database", packages: [], envVars: [], files: [], evidence: [] },
    { id: "stripe", name: "Stripe", category: "payments", packages: [], envVars: [], files: [], evidence: [] },
  ],
  resources: [
    { id: "supabase:table:orders", kind: "table", name: "orders", service: "supabase", definedIn: [], uses: [] },
  ],
};

const authAnalysis = {
  files: [
    file("src/lib/session.ts", {
      services: ["supabase"],
      resources: [{ id: "supabase:table:users", line: 2 }],
    }),
  ],
  services: [
    { id: "supabase", name: "Supabase", category: "database", packages: [], envVars: [], files: [], evidence: [] },
  ],
  resources: [
    { id: "supabase:table:users", kind: "table", name: "users", service: "supabase", definedIn: [], uses: [] },
  ],
};

const rows = [
  { repository_full_name: "acme/billing", context: { analysis: billingAnalysis } },
  { repository_full_name: "acme/auth-service", context: { analysis: authAnalysis } },
];

const node = (extra: Record<string, unknown>) =>
  ({
    id: "n1",
    label: "billing",
    kind: "service",
    summary: "",
    owners: [],
    dependencies: [],
    dependents: [],
    blast: { services: 0, modules: 0, files: 0, teams: 0, level: "Low" },
    expandable: true,
    ...extra,
  }) as unknown as GraphNode;

describe("dependency model (real edges only)", () => {
  it("repo node: services/resources grouped, cross-repo shown as connected with shared surfaces", () => {
    const model = buildDependencyModel(node({ repo: "acme/billing" }), { contextRows: rows });
    expect(model.hasAnalysis).toBe(true);
    expect(model.groups.map((g) => g.label)).toEqual(["Data tables", "Databases", "Payments"]);
    expect(model.groups[0]!.items.map((i) => i.label)).toEqual(["orders"]);
    expect(model.total).toBe(3);
    expect(model.usedByTitle).toBe("Connected repositories");
    expect(model.usedBy).toHaveLength(1);
    expect(model.usedBy[0]!.label).toBe("auth-service");
    expect(model.usedBy[0]!.sub).toContain("Supabase");
    expect(model.usedBy[0]!.repoFull).toBe("acme/auth-service");
  });

  it("file node: internal imports and real importers, no invented edges", () => {
    const model = buildDependencyModel(
      node({
        id: "f1",
        label: "payments.ts",
        kind: "file",
        repo: "acme/billing",
        detail: { path: "src/routes/api/payments.ts" },
      }),
      { contextRows: rows },
    );
    const internalGroup = model.groups.find((g) => g.label === "Internal files");
    expect(internalGroup?.items.map((i) => i.label)).toEqual(["src/lib/billing.ts"]);
    expect(model.usedByTitle).toBe("Used by");
    expect(model.usedBy.map((i) => i.label)).toEqual(["src/routes/api/refunds.ts"]);
    // services/resources of that one file are still real detected uses
    expect(model.groups.map((g) => g.label)).toContain("Data tables");
    expect(model.groups.map((g) => g.label)).toContain("Databases");
  });

  it("no analysis: falls back to stored graph edges only, never invents", () => {
    const x = node({ id: "x1", label: "X service" });
    const y = node({ id: "y1", label: "Y service" });
    const model = buildDependencyModel(
      node({ dependencies: ["x1"], dependents: ["y1"] }),
      { allNodes: new Map([["x1", x], ["y1", y]]) },
    );
    expect(model.hasAnalysis).toBe(false);
    expect(model.groups).toHaveLength(1);
    expect(model.groups[0]!.items.map((i) => i.label)).toEqual(["X service"]);
    expect(model.usedBy.map((i) => i.label)).toEqual(["Y service"]);
  });

  it("empty analysis produces empty groups, not fake dependencies", () => {
    const model = buildDependencyModel(node({ repo: "acme/billing" }), {
      contextRows: [{ repository_full_name: "acme/billing", context: { analysis: { files: [], services: [], resources: [] } } }],
    });
    expect(model.groups).toEqual([]);
    expect(model.total).toBe(0);
    expect(model.usedBy).toEqual([]);
  });
});

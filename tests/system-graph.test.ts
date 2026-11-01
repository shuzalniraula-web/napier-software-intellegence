import { describe, expect, test } from "bun:test";
import { buildSystemGraph } from "../src/lib/system-graph";
import type { AnalyzedFile, RepoAnalysis } from "../src/lib/analysis/types";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";

function sourceFile(
  path: string,
  role: AnalyzedFile["role"],
  imports: AnalyzedFile["imports"] = [],
): AnalyzedFile {
  const language = path.endsWith(".tsx")
    ? "tsx"
    : path.endsWith(".jsx")
      ? "jsx"
      : path.endsWith(".js")
        ? "js"
        : "ts";
  return {
    path,
    language,
    loc: 12,
    packageDir: "",
    role,
    imports,
    exports: ["default"],
    functions: [],
    classes: [],
    envVars: [],
    services: [],
    resources: [],
  };
}

function internalImport(target: string): AnalyzedFile["imports"][number] {
  return {
    specifier: target,
    line: 1,
    kind: "internal",
    target,
    typeOnly: false,
    dynamic: false,
  };
}

function makeAnalysis(files: AnalyzedFile[]): RepoAnalysis {
  const internalEdges = files.reduce(
    (count, file) => count + file.imports.filter((item) => item.kind === "internal").length,
    0,
  );
  return {
    version: 1,
    generatedAt: "2026-11-01T00:00:00.000Z",
    method: "typescript-ast",
    ref: "abcdef1234567890",
    packages: [],
    files,
    services: [],
    resources: [],
    envVars: [],
    cycles: [],
    stats: {
      treeFiles: files.length,
      sourceFiles: files.length,
      analyzedFiles: files.length,
      internalEdges,
      externalPackages: 0,
      unresolvedImports: 0,
      skippedFiles: 0,
      loc: files.reduce((count, file) => count + file.loc, 0),
      durationMs: 1,
    },
    limitations: [],
  };
}

function visitChildren(node: GraphNode) {
  for (const child of node.children ?? []) {
    expect(child.id.startsWith(node.id)).toBe(true);
    visitChildren(child);
  }
}

describe("buildSystemGraph", () => {
  test("derives route features, imported source areas and shared code from the analysis", () => {
    const files = [
      sourceFile("src/routes/checkout.tsx", "route", [
        internalImport("src/billing/invoice.ts"),
        internalImport("src/lib/shared.ts"),
      ]),
      sourceFile("src/routes/api.integrations.github.start.ts", "api", [
        internalImport("src/lib/shared.ts"),
      ]),
      sourceFile("src/billing/invoice.ts", "lib"),
      sourceFile("src/lib/shared.ts", "lib"),
      sourceFile("tests/checkout.test.ts", "test"),
    ];
    const snapshot = { analysis: makeAnalysis(files) } as unknown as RepositorySnapshot;
    const root = buildSystemGraph("acme/shop", snapshot);

    expect(root?.label).toBe("Shop");
    expect(root?.kind).toBe("org");
    expect(root?.children?.map((node) => node.label)).toContain("Checkout");
    expect(root?.children?.map((node) => node.label)).toContain("Integrations");

    const checkout = root?.children?.find((node) => node.label === "Checkout");
    expect(checkout?.analysisRef?.paths).toContain("src/routes/checkout.tsx");
    expect(checkout?.analysisRef?.paths).toContain("src/billing/invoice.ts");

    const shared = root?.children?.find((node) => node.label === "Shared modules");
    expect(shared?.analysisRef?.paths).toContain("src/lib/shared.ts");
    expect(root?.children?.every((node) => Boolean(node.analysisRef))).toBe(true);
    if (root) visitChildren(root);
  });

  test("uses actual source folders when no route/API entry points exist", () => {
    const snapshot = {
      analysis: makeAnalysis([sourceFile("src/lib/format.ts", "lib")]),
    } as unknown as RepositorySnapshot;
    const root = buildSystemGraph("acme/formatter", snapshot);

    expect(root?.children?.map((node) => node.label)).toEqual(["Lib"]);
    expect(root?.children?.[0]?.analysisRef?.paths).toEqual(["src/lib/format.ts"]);
  });

  test("does not create a system map without compiler-derived repository analysis", () => {
    expect(buildSystemGraph("acme/shop", {} as RepositorySnapshot)).toBeNull();
  });
});

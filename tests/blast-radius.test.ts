import { beforeAll, describe, expect, test } from "bun:test";
import { blastRadiusCheck, gateSummary } from "../src/lib/blast-radius";
import { loadParser, parseSource } from "../src/lib/analysis/parse";
import type { AnalyzedFile, RepoAnalysis } from "../src/lib/analysis/types";

beforeAll(async () => {
  await loadParser();
});

const UTIL = "src/lib/util.ts";
const NAMED_IMPORTER = "src/routes/api/checkout.ts";
const LEGACY_IMPORTER = "src/routes/api/refund.ts";

function file(path: string, imports: AnalyzedFile["imports"]): AnalyzedFile {
  return {
    path,
    language: "ts",
    loc: 12,
    packageDir: "",
    role: path.includes("/api/") ? "api" : "lib",
    imports,
    exports: [],
    functions: [],
    classes: [],
    envVars: [],
    services: [],
    resources: [],
    symbols: [],
  };
}

function analysis(overrides: Partial<RepoAnalysis> = {}): RepoAnalysis {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    method: "typescript-ast",
    ref: "main",
    packages: [],
    services: [],
    resources: [],
    envVars: [],
    cycles: [],
    stats: {
      treeFiles: 3,
      sourceFiles: 3,
      analyzedFiles: 3,
      internalEdges: 2,
      externalPackages: 0,
      unresolvedImports: 0,
      skippedFiles: 0,
      loc: 36,
      durationMs: 1,
    },
    limitations: [],
    symbolRelations: [],
    dataFlows: [],
    ...overrides,
    files: overrides.files ?? [],
  };
}

const BEFORE_UTIL = [
  "export function formatTotal(cents: number) {",
  "  return `$${cents / 100}`;",
  "}",
  "export interface Options { locale: string }",
  "export const VERSION = 1;",
].join("\n");

const AFTER_UTIL_NO_FORMAT = ["export interface Options { locale: string }", "export const VERSION = 1;"].join("\n");

const AFTER_UTIL_UNCHANGED = BEFORE_UTIL;

const NAMED_IMPORT = {
  specifier: "../lib/util",
  line: 2,
  kind: "internal" as const,
  target: UTIL,
  typeOnly: false,
  dynamic: false,
  names: ["formatTotal"],
};

const LEGACY_IMPORT = {
  specifier: "../lib/util",
  line: 5,
  kind: "internal" as const,
  target: UTIL,
  typeOnly: false,
  dynamic: false,
};

function repo(files: AnalyzedFile[]) {
  return analysis({
    files: [
      file(UTIL, []),
      file(NAMED_IMPORTER, [NAMED_IMPORT]),
      ...files,
    ],
  });
}

describe("blast-radius gate", () => {
  test("blocks when a runtime export a named importer uses is removed", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
    });
    expect(report.verdict).toBe("block");
    const certain = report.breaks.find((item) => item.certainty === "certain");
    expect(certain?.path).toBe(NAMED_IMPORTER);
    expect(certain?.line).toBe(2);
    expect(certain?.exports).toEqual(["formatTotal"]);
    expect(gateSummary(report)).toContain("Do not commit");
  });

  test("an importer without stored bindings is flagged possible, not certain", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [LEGACY_IMPORT])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
    });
    expect(report.verdict).toBe("block"); // the named importer is certain
    const possible = report.breaks.find((item) => item.path === LEGACY_IMPORTER);
    expect(possible?.certainty).toBe("possible");
    expect(possible?.note).toContain("named-import capture");
  });

  test("clears a change that removes nothing anyone imports", async () => {
    const report = await blastRadiusCheck({
      analysis: analysis({ files: [file(UTIL, [])] }),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_UNCHANGED }],
    });
    expect(report.verdict).toBe("clear");
    expect(report.breaks).toHaveLength(0);
    expect(gateSummary(report)).toContain("Safe to commit");
    expect(gateSummary(report)).toContain("CI still decides");
  });

  test("a deletion removes the whole export surface and blocks", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL }],
    });
    expect(report.verdict).toBe("block");
    const diff = report.changes[0]!;
    expect(diff.removed.map((fact) => fact.name)).toContain("formatTotal");
    expect(diff.removed.find((fact) => fact.name === "Options")?.kind).toBe("type");
  });

  test("removing a type export warns instead of blocking", async () => {
    const before = "export interface Options { locale: string }";
    const after = "export const VERSION = 2;";
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [LEGACY_IMPORT])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before, after }],
    });
    expect(report.verdict).toBe("warn");
    const typed = report.breaks.find((item) => item.certainty === "type-only");
    expect(typed).toBeDefined();
    expect(typed?.exports).toEqual(["Options"]);
  });

  test("cross-repo importers are reported separately", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
      teamRepos: [
        {
          repository: "acme/admin",
          analysis: analysis({
            files: [file("admin/billing.ts", [
              {
                specifier: "shop/src/lib/util",
                line: 3,
                kind: "internal",
                target: UTIL,
                typeOnly: false,
                dynamic: false,
                names: ["formatTotal"],
              },
            ])],
          }),
        },
      ],
    });
    expect(report.crossRepo.importers).toEqual([{ repository: "acme/admin", path: "admin/billing.ts" }]);
    expect(report.crossRepo.crossRepoConsumers[0]?.consumer).toContain("acme/admin");
    expect(report.verdict).toBe("block");
  });

  test("call evidence promotes an unknown-binding break to evidenced and blocks", async () => {
    const caller = file(LEGACY_IMPORTER, [LEGACY_IMPORT]);
    caller.symbols = [
      { id: `${LEGACY_IMPORTER}#renderTotal`, name: "renderTotal", kind: "function", line: 4, calls: ["formatTotal"] },
    ];
    const report = await blastRadiusCheck({
      analysis: repo([caller]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
    });
    expect(report.verdict).toBe("block");
    const evidence = report.breaks.find((item) => item.certainty === "evidenced");
    expect(evidence?.path).toBe(LEGACY_IMPORTER);
    expect(evidence?.usage?.[0]?.symbol).toBe("renderTotal");
    expect(report.verification.expectedFailures.join(" ")).toContain(LEGACY_IMPORTER);
  });

  test("no evidence leaves the break possible and asks for a re-analysis", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [LEGACY_IMPORT])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
    });
    expect(report.needsReanalysis).toBe(true);
    expect(report.breaks.find((item) => item.certainty === "possible")).toBeDefined();
  });

  test("the verification contract states what CI still has to decide", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [LEGACY_IMPORT])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_NO_FORMAT }],
    });
    expect(report.verification.notChecked.join(" ")).toContain("did not run tests");
    expect(report.verification.tests).toEqual([]);
    expect(report.verification.entrypoints).toContain(NAMED_IMPORTER);
  });

  test("paths without contents produce impact only, never a diff break", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([]),
      repository: "acme/shop",
      changes: [{ path: UTIL }],
    });
    expect(report.changes[0]!.parsed).toBe(false);
    expect(report.breaks).toHaveLength(0);
    expect(report.limitations.some((line) => line.includes("impact only"))).toBe(true);
  });

  test("consequence memory escalates a clean change to warn", async () => {
    const report = await blastRadiusCheck({
      analysis: repo([file(LEGACY_IMPORTER, [LEGACY_IMPORT])]),
      repository: "acme/shop",
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: AFTER_UTIL_UNCHANGED }],
      consequence: { headline: "4 of 6 changes here broke something", riskMultiplier: 1.4, confidence: 0.8 },
    });
    expect(report.verdict).toBe("warn");
    expect(report.reasons.join(" ")).toContain("consequence memory");
  });
});

describe("named-import capture", () => {
  test("the parser records bindings, namespaces and defaults", () => {
    const parsed = parseSource(
      "src/x.ts",
      [
        'import { a, b as c } from "./a";',
        'import type { T } from "./t";',
        'import * as ns from "./ns";',
        'import def from "./d";',
        'export function fn() {}',
        "export interface Shape { x: number }",
      ].join("\n"),
    );
    const plain = parsed.imports.find((imp) => imp.specifier === "./a")!;
    expect(plain.names).toEqual(["a", "b"]);
    expect(plain.namespace).toBe(false);
    const typeOnly = parsed.imports.find((imp) => imp.specifier === "./t")!;
    expect(typeOnly.typeOnly).toBe(true);
    expect(parsed.imports.find((imp) => imp.specifier === "./ns")!.namespace).toBe(true);
    expect(parsed.imports.find((imp) => imp.specifier === "./d")!.defaultName).toBe("def");
    expect(parsed.exportKinds["fn"]).toBe("value");
    expect(parsed.exportKinds["Shape"]).toBe("type");
  });
});
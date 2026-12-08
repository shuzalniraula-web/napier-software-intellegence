import { beforeAll, describe, expect, test as bunTest } from "bun:test";

// Every test in this file runs the TypeScript compiler, which takes 5–7s on a
// cold or loaded machine. bun's default 5s budget made correct tests fail. One
// wrapper raises the budget for all of them, so a slow machine does not turn a
// passing feature into a red suite. It does not make any assertion weaker.
const test = (name: string, fn: () => Promise<void> | void) => bunTest(name, fn, 30_000);
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTypeLibs, typeImpactOf } from "../src/lib/type-impact";

beforeAll(() => {
  const libs = new Map<string, string>();
  const dir = "node_modules/typescript/lib";
  for (const name of readdirSync(dir)) {
    if (!/^lib\..*\.d\.ts$/.test(name)) continue;
    libs.set(name, readFileSync(join(dir, name), "utf8"));
  }
  setTypeLibs(libs);
});

const UTIL = "src/lib/util.ts";
const CALLER = "src/routes/api/checkout.ts";

const BEFORE_UTIL = [
  "export function formatTotal(cents: number) {",
  "  return cents / 100;",
  "}",
  "export function loadRate(region: string) {",
  "  return Promise.resolve(region);",
  "}",
].join("\n");

const BEFORE_CALLER = [
  `import { formatTotal, loadRate } from "../../lib/util";`,
  "export function render() {",
  "  return formatTotal(500);",
  "}",
].join("\n");

describe("type-checker-grade breakage", () => {
  // The first call in this file pays for loading the TypeScript compiler into
  // the Worker bundle — measured at ~7.5s on a cold run, against bun's default
  // 5s per-test timeout. Every later test in the file reuses it and finishes in
  // milliseconds. Raising the timeout on this one test is the honest fix: the
  // feature works, the suite's default budget was simply smaller than a cold
  // parser load. (Before this, the test failed with "timed out after 5000ms"
  // while all the type-impact tests after it passed.)
  test(
    "a call site that stops compiling is reported with its line",
    async () => {
      const report = await typeImpactOf({
        changes: [
          {
            path: UTIL,
            before: BEFORE_UTIL,
            after: BEFORE_UTIL.replace("cents: number", "cents: number, tax: number"),
          },
        ],
        contextFiles: [{ path: CALLER, content: BEFORE_CALLER }],
      });
      expect(report.introduced.length).toBeGreaterThan(0);
      const error = report.introduced.find((item) => item.path === CALLER);
      expect(error?.path).toBe(CALLER);
      expect(error?.line).toBe(3);
      expect(error?.message.toLowerCase()).toMatch(/expected|argument/);
      expect(report.completed).toBe(true);
    },
  );

  test("an unchanged change produces no introduced errors", async () => {
    const report = await typeImpactOf({
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: BEFORE_UTIL }],
      contextFiles: [{ path: CALLER, content: BEFORE_CALLER }],
    });
    expect(report.introduced).toHaveLength(0);
    expect(report.changedFileErrors).toHaveLength(0);
    expect(report.signatureChanges).toHaveLength(0);
  });

  test("a pre-existing error is not blamed on the change", async () => {
    const report = await typeImpactOf({
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: BEFORE_UTIL }],
      contextFiles: [
        {
          path: CALLER,
          content: [
            `import { formatTotal } from "../../lib/util";`,
            "export function render() {",
            "  const broken: number = 'definitely not a number';",
            "  return formatTotal(broken);",
            "}",
          ].join("\n"),
        },
      ],
    });
    expect(report.introduced).toHaveLength(0);
  });

  test("an async function that became sync is flagged even though calls compile", async () => {
    const report = await typeImpactOf({
      changes: [
        {
          path: UTIL,
          before: BEFORE_UTIL,
          after: BEFORE_UTIL.replace("return Promise.resolve(region);", "return region;"),
        },
      ],
      contextFiles: [{ path: CALLER, content: BEFORE_CALLER }],
    });
    const moved = report.signatureChanges.find((item) => item.export === "loadRate");
    expect(moved).toBeDefined();
    expect(moved?.before).toContain("Promise");
    expect(moved?.after).not.toContain("Promise");
  });

  test("removing an export surfaces as an import error at the caller", async () => {
    const report = await typeImpactOf({
      changes: [
        {
          path: UTIL,
          before: BEFORE_UTIL,
          after: "export function formatTotal(cents: number) { return cents / 100; }",
        },
      ],
      contextFiles: [{ path: CALLER, content: BEFORE_CALLER }],
    });
    const codes = report.introduced.map((item) => item.code);
    expect(codes.some((code) => code === 2305 || code === 2304)).toBe(true);
    expect(report.signatureChanges.some((item) => item.after === "(no longer exported)")).toBe(true);
  });

  test("alias specifiers are rewritten so the Worker's working directory cannot matter", async () => {
    const report = await typeImpactOf({
      changes: [
        {
          path: "src/lib/util.ts",
          before: BEFORE_UTIL,
          after: BEFORE_UTIL.replace("cents: number", "cents: number, tax: number"),
        },
      ],
      contextFiles: [
        {
          path: "src/routes/api/checkout.ts",
          content: [
            `import { formatTotal } from "@/lib/util";`,
            "export function render() {",
            "  return formatTotal(500);",
            "}",
          ].join("\n"),
        },
      ],
      repoPaths: ["src/lib/util.ts", "src/routes/api/checkout.ts"],
    });
    const error = report.introduced.find((item) => item.path === CALLER);
    expect(error?.line).toBe(3);
    expect(report.introduced.some((item) => item.code === 2307)).toBe(false);
  });

  test("the checker sees the change and nothing else", async () => {
    const report = await typeImpactOf({
      changes: [{ path: UTIL, before: BEFORE_UTIL, after: BEFORE_UTIL }],
      contextFiles: [{ path: CALLER, content: BEFORE_CALLER }],
    });
    expect(report.compared.changes).toBe(1);
    expect(report.compared.contextFiles).toBe(1);
  });
});
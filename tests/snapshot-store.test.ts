import { describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/lib/analysis/engine.server";
import { normalizeAnalysis } from "../src/lib/snapshot-store.server";
import { focusedChildren } from "../src/lib/focused-graph";
import type { RepoAnalysis } from "../src/lib/analysis/types";

function fileSource(i: number): string {
  return [
    `import { value${i} } from "./lib${i}";`,
    `export const thing${i} = value${i};`,
  ].join("\n");
}

async function buildLibAnalysis(): Promise<RepoAnalysis> {
  const paths: string[] = [];
  const contents = new Map<string, string>();
  for (let i = 0; i < 97; i += 1) {
    paths.push(`src/lib/f${i}.ts`);
    contents.set(`src/lib/f${i}.ts`, fileSource(i));
    paths.push(`src/lib/lib${i}.ts`);
    contents.set(`src/lib/lib${i}.ts`, `export const value${i} = ${i};`);
  }
  // Hot files: many files import the same targets (high dependents => Critical).
  for (let h = 0; h < 5; h += 1) {
    paths.push(`src/hot/h${h}.ts`);
    contents.set(`src/hot/h${h}.ts`, "export const hot = 1;");
  }
  for (let i = 0; i < 30; i += 1) {
    paths.push(`src/users/u${i}.ts`);
    contents.set(
      `src/users/u${i}.ts`,
      [0, 1, 2, 3, 4].map((h) => `import { hot } from "../hot/h${h}";`).join("\n") + `\nexport const u${i} = hot;`,
    );
  }
  return analyzeRepository({ ref: "fixture-sha", paths, contents });
}

describe("normalized snapshot decomposition", () => {
  test("97-child src/lib folder: normalized rows feed the exact focused footer contract", async () => {
    const analysis = await buildLibAnalysis();
    const scope = { tenantId: "tenant-a", repoFullName: "acme/api", baseSha: "fixture-sha" };
    const normalized = normalizeAnalysis(scope, analysis);

    // One row per analyzed file, scoped to the tenant/repo/sha.
    expect(normalized.files.length).toBe(analysis.files.length);
    expect(normalized.files.every((f) => f.tenant_id === "tenant-a" && f.repo_full_name === "acme/api")).toBe(true);

    // Edges only for real internal imports, deduplicated.
    const keys = new Set(normalized.edges.map((e) => `${e.from_path}|${e.to_path}|${e.line_no}`));
    expect(keys.size).toBe(normalized.edges.length);
    expect(normalized.edges.length).toBeGreaterThan(0);

    // Parity with the blob path: rebuild GraphNodes from normalized rows the
    // same way focusedChildren consumes them, then check the exact footer math.
    const nodeOf = (row: (typeof normalized.files)[number]) => ({
      id: String(row.file_path),
      label: String(row.file_path),
      kind: "file" as const,
      summary: "",
      owners: [],
      dependencies: [],
      dependents: [],
      blast: {
        services: 0,
        modules: 0,
        files: 1,
        teams: 0,
        level: String(row.blast_level) as "Low",
      },
      expandable: false,
      analysisRef: { type: "file" as const, key: String(row.file_path), paths: [String(row.file_path)] },
    });
    const libNodes = normalized.files
      .filter((f) => String(f.file_path).startsWith("src/lib/"))
      .map(nodeOf);
    expect(libNodes).toHaveLength(194); // 97 modules + 97 targets in this fixture

    const focused = focusedChildren(libNodes as never[], 16);
    expect(focused.capped).toBe(true);
    expect(focused.total).toBe(194);
    expect(focused.groupedCount).toBe(194 - 16);
    const groups = focused.visible.filter((n) => n.id.startsWith("__group__:"));
    expect(groups.reduce((sum, g) => sum + g.blast.files, 0)).toBe(focused.groupedCount);
  });

  test("multi-tenant isolation: identical repo+sha under another tenant stays separate rows", async () => {
    const analysis = await buildLibAnalysis();
    const a = normalizeAnalysis(
      { tenantId: "tenant-a", repoFullName: "acme/api", baseSha: "fixture-sha" },
      analysis,
    );
    const b = normalizeAnalysis(
      { tenantId: "tenant-b", repoFullName: "acme/api", baseSha: "fixture-sha" },
      analysis,
    );
    expect(a.files.every((f) => f.tenant_id === "tenant-a")).toBe(true);
    expect(b.files.every((f) => f.tenant_id === "tenant-b")).toBe(true);
    // Same file_path, different primary key — a scoped query for tenant-a can
    // never return tenant-b rows (tenant_id is part of every key and filter).
    const aKeys = new Set(a.files.map((f) => `${f.tenant_id}|${f.repo_full_name}|${f.base_sha}|${f.file_path}`));
    const bKeys = new Set(b.files.map((f) => `${f.tenant_id}|${f.repo_full_name}|${f.base_sha}|${f.file_path}`));
    expect([...aKeys].some((k) => bKeys.has(k))).toBe(false);
  });

  test("idempotent normalization: re-running the same scope yields identical keys", async () => {
    const analysis = await buildLibAnalysis();
    const scope = { tenantId: "tenant-a", repoFullName: "acme/api", baseSha: "fixture-sha" };
    const first = normalizeAnalysis(scope, analysis);
    const second = normalizeAnalysis(scope, analysis);
    const keys = (rows: Record<string, unknown>[]) =>
      rows.map((r) => [r.tenant_id, r.repo_full_name, r.base_sha, r.file_path ?? r.from_path, r.to_path ?? r.symbol_name].join("|")).sort();
    expect(keys(second.files)).toEqual(keys(first.files));
    expect(keys(second.edges)).toEqual(keys(first.edges));
    // Blast levels are computed from real dependent counts.
    const hot = first.files.find((f) => f.file_path === "src/hot/h0.ts");
    expect(hot?.blast_level).toBe("Critical");
    expect(Number(hot?.dependent_count)).toBeGreaterThanOrEqual(25);
  });
});

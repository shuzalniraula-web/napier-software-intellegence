import { describe, expect, test } from "bun:test";
import { focusedChildren, FOCUSED_CANVAS_LIMIT } from "../src/lib/focused-graph";
import type { GraphNode } from "../src/lib/graph-data";

function node(id: string, path: string, dependents: number, level: GraphNode["blast"]["level"] = "Low"): GraphNode {
  return {
    id,
    label: id,
    kind: "file",
    summary: "",
    owners: [],
    dependencies: [],
    dependents: Array.from({ length: dependents }, (_, i) => `dep-${i}`),
    blast: { services: 0, modules: 0, files: 1, teams: 0, level },
    expandable: false,
    analysisRef: { type: "file", key: path, paths: [path] },
  };
}

describe("focusedChildren (huge-domain cap)", () => {
  test("under the limit: everything passes through untouched", () => {
    const kids = [node("a", "src/a.ts", 1), node("b", "src/b.ts", 2)];
    const f = focusedChildren(kids);
    expect(f.capped).toBe(false);
    expect(f.visible).toHaveLength(2);
    expect(f.total).toBe(2);
  });

  test("over the limit: top-ranked stay, overflow folds into folder groups with honest totals", () => {
    const kids: GraphNode[] = [];
    // 30 files in src/lib with rising dependent counts, 5 hot elsewhere.
    for (let i = 0; i < 30; i += 1) kids.push(node(`lib-${i}`, `src/lib/f${i}.ts`, i));
    for (let i = 0; i < 5; i += 1) kids.push(node(`hot-${i}`, `src/hot/f${i}.ts`, 100 + i, "Critical"));

    const f = focusedChildren(kids, FOCUSED_CANVAS_LIMIT);
    expect(f.capped).toBe(true);
    expect(f.total).toBe(35);
    expect(f.groupedCount).toBe(35 - FOCUSED_CANVAS_LIMIT);

    const real = f.visible.filter((n) => !n.id.startsWith("__group__:"));
    expect(real).toHaveLength(FOCUSED_CANVAS_LIMIT);
    // Highest-impact nodes survive: all 5 Criticals are in the kept set.
    expect(real.filter((n) => n.blast.level === "Critical")).toHaveLength(5);

    const groups = f.visible.filter((n) => n.id.startsWith("__group__:"));
    expect(groups.length).toBeGreaterThan(0);
    const groupedTotal = groups.reduce((sum, g) => sum + g.blast.files, 0);
    expect(groupedTotal).toBe(f.groupedCount);
    for (const g of groups) expect(g.label).toMatch(/^\+\d+ in /);
  });
});

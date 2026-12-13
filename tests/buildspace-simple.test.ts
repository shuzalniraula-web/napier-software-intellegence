import { describe, expect, test } from "bun:test";
import {
  directImportersOf,
  groupFilesByDirectory,
  type AnalyzedFileLike,
} from "../src/components/graph/BuildspaceSimple";

const file = (path: string): AnalyzedFileLike => ({
  path,
  role: "service",
  services: [],
  imports: [],
});

describe("groupFilesByDirectory", () => {
  test("groups files by directory, root files first, sorted", () => {
    const groups = groupFilesByDirectory([
      file("src/routes/pay.ts"),
      file("README.md"),
      file("src/lib/checkout.ts"),
      file("src/routes/cart.ts"),
    ]);
    expect(groups.map((g) => g.dir)).toEqual(["", "src/lib", "src/routes"]);
    expect(groups[2]!.files.map((f) => f.path)).toEqual([
      "src/routes/cart.ts",
      "src/routes/pay.ts",
    ]);
    expect(groups[0]!.files.map((f) => f.path)).toEqual(["README.md"]);
  });

  test("empty input yields no groups", () => {
    expect(groupFilesByDirectory([])).toEqual([]);
  });
});

describe("directImportersOf", () => {
  test("returns distinct direct importers, sorted, deterministic", () => {
    const edges = [
      { from: "src/routes/pay.ts", to: "src/lib/checkout.ts" },
      { from: "src/routes/pay.ts", to: "src/lib/checkout.ts" },
      { from: "src/lib/cart.ts", to: "src/lib/checkout.ts" },
      { from: "src/lib/checkout.ts", to: "src/lib/money.ts" },
    ];
    expect(directImportersOf(edges, "src/lib/checkout.ts")).toEqual([
      "src/lib/cart.ts",
      "src/routes/pay.ts",
    ]);
    expect(directImportersOf(edges, "src/routes/pay.ts")).toEqual([]);
  });
});

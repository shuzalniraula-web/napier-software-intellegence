import { describe, expect, test } from "bun:test";
import {
  buildFileTree,
  directImportersOf,
  languageOf,
  type AnalyzedFileLike,
} from "../src/components/graph/BuildspaceIde";

const file = (path: string): AnalyzedFileLike => ({
  path,
  role: "service",
  services: [],
  imports: [],
});

describe("buildFileTree", () => {
  test("groups files into nested folders by path segments", () => {
    const tree = buildFileTree([
      file("src/lib/checkout.ts"),
      file("src/routes/pay.ts"),
      file("src/routes/cart.ts"),
      file("README.md"),
      file("packages/core/index.ts"),
    ]);
    const src = tree.find((f) => f.name === "src");
    expect(src).toBeTruthy();
    expect(src!.folders.map((f) => f.name)).toEqual(["lib", "routes"]);
    expect(src!.folders.find((f) => f.name === "routes")!.files.map((f) => f.path)).toEqual([
      "src/routes/cart.ts",
      "src/routes/pay.ts",
    ]);
    expect(tree.map((f) => f.name)).toContain("packages");
  });

  test("empty input yields an empty tree", () => {
    expect(buildFileTree([])).toEqual([]);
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

describe("languageOf", () => {
  test("maps extensions to display languages", () => {
    expect(languageOf("src/a.ts")).toBe("TypeScript");
    expect(languageOf("src/b.tsx")).toBe("TypeScript");
    expect(languageOf("x.py")).toBe("Python");
    expect(languageOf("go/main.go")).toBe("Go");
    expect(languageOf("README")).toBe("Text");
  });
});

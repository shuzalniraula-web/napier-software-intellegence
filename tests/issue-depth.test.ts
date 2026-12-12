import { describe, expect, test } from "bun:test";
import { enrichLiveIssueFiles } from "../src/lib/issue-depth";

// NOTE: depth computation itself moved to Rust (napier-core::depth,
// POST /depth) — its history/legacy/transitive/cycle/architecture tests
// live in crates/napier-core/src/depth.rs. This file covers only the
// TypeScript glue that remains: enriching live GitHub rows with file
// evidence before they are sent to the Rust engine.

describe("enrichLiveIssueFiles", () => {
  const snapshotIssues = [
    { id: "42", likelyFiles: ["src/lib/a.ts"], evidence: "snapshot evidence" },
  ];
  const analyzed = [{ path: "src/lib/a.ts" }, { path: "src/lib/b.ts" }];

  test("same-id snapshot problem supplies the live row's files", () => {
    const live = [
      { id: "42", title: "Crash in foo", likelyFiles: [] as string[], evidence: "live body" },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, analyzed);
    expect(enriched[0]?.likelyFiles).toEqual(["src/lib/a.ts"]);
    expect(enriched[0]?.evidence).toBe("live body");
  });

  test("title naming an analyzed file matches by keyword evidence", () => {
    const live = [
      {
        id: "7",
        title: "checkout crashes on empty cart",
        likelyFiles: [] as string[],
        evidence: "",
      },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, [{ path: "src/lib/checkout.ts" }]);
    expect(enriched[0]?.likelyFiles).toEqual(["src/lib/checkout.ts"]);
  });

  test("no match stays empty — depth says so instead of guessing", () => {
    const live = [
      {
        id: "9",
        title: "Something unrelated broke",
        likelyFiles: [] as string[],
        evidence: "no file named here",
      },
    ];
    const enriched = enrichLiveIssueFiles(live, snapshotIssues, analyzed);
    expect(enriched[0]?.likelyFiles).toEqual([]);
  });
});

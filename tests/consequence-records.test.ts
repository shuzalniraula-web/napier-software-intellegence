import { describe, expect, test } from "bun:test";
import {
  impactBreakdown,
  normalizeSignatureText,
  type AffectedItem,
} from "../src/lib/consequence-records";

describe("consequence record helpers", () => {
  test("signature text normalizes shas and numbers deterministically", () => {
    const a = normalizeSignatureText("Error at abc1234def5678 in 42ms on attempt 3");
    const b = normalizeSignatureText("error at 9999999aaaa in 7ms on attempt 9");
    expect(a).toBe(b);
    expect(a).toContain("<sha>");
    expect(a).toContain("<n>");
  });

  test("impact breakdown counts exactly the stored items", () => {
    const items: AffectedItem[] = [
      { type: "file", id: "r::a.ts", label: "a.ts", repo_id: "o/r", path: "a.ts", severity: "high" },
      { type: "file", id: "r::b.ts", label: "b.ts", repo_id: "o/r", path: "b.ts", severity: "high" },
      { type: "repo", id: "o/r2", label: "o/r2", repo_id: "o/r2", path: null, severity: "high" },
      { type: "workflow", id: "run:1", label: "CI", repo_id: "o/r", path: null, severity: "high" },
    ];
    const breakdown = impactBreakdown(items, 3);
    expect(breakdown.files).toBe(2);
    expect(breakdown.repos).toBe(1);
    expect(breakdown.ci_runs).toBe(3);
    expect(breakdown.modules).toBe(0);
    expect(breakdown.endpoints).toBe(0);
    expect(breakdown.prs).toBe(0);
  });
});

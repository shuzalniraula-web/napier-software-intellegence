import { describe, expect, test } from "bun:test";
import { buildGuardComment } from "../src/lib/pr-gate-comment";

/**
 * The comment is how Nykst reaches a reviewer who never opens Nykst. It must
 * stay short, name the breaking files, carry the company lesson when there is
 * one, and never claim it ran tests.
 */
describe("pull request comment", () => {
  test("names the breaking dependents on a block", () => {
    const body = buildGuardComment({
      verdict: "block",
      reasons: ["BLOCK · src/lib/billing.ts:12 removes a named import"],
      breaks: ["src/app/checkout.ts", "src/app/admin.ts", "src/lib/report.ts"],
      impact: { level: "High", runtimeDependents: 3, typeOnlyDependents: 0, entrypoints: [], tests: ["tests/billing.test.ts"] },
      consequence: null,
      verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    });
    expect(body).toContain("Do not merge yet");
    expect(body).toContain("src/app/checkout.ts");
    expect(body).toContain("src/app/admin.ts");
    expect(body).toContain("Tests to run: tests/billing.test.ts");
    expect(body).toContain("did not run your tests");
    expect(body).not.toContain("What happened here before");
  });

  test("carries the company lesson with its real numbers", () => {
    const body = buildGuardComment({
      verdict: "warn",
      reasons: ["WARN · blast level High: 12 runtime dependents."],
      breaks: [],
      impact: { level: "High", runtimeDependents: 12, typeOnlyDependents: 0, entrypoints: [], tests: [] },
      consequence: {
        headline: "Changes here break 31% ±3 of the time.",
        lesson: "Retries were added here after the 2026-09 outage.",
        breaks: 3,
        resolved: 11,
        confidence: 0.83,
      },
      verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    });
    expect(body).toContain("Worth knowing before you merge");
    expect(body).toContain("What happened here before");
    expect(body).toContain("3 of 11 changes broke something");
    expect(body).toContain("confidence 83%");
    expect(body).toContain("2026-09 outage");
  });

  test("stays quiet and honest when there is nothing to add", () => {
    const body = buildGuardComment({
      verdict: "clear",
      reasons: ["No dependent imports break."],
      breaks: [],
      impact: { level: "Low", runtimeDependents: 0, typeOnlyDependents: 0, entrypoints: [], tests: [] },
      consequence: null,
      verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    });
    expect(body).toContain("Worth knowing before you merge");
    expect(body).toContain("No dependent imports break.");
    expect(body).not.toContain("Do not merge");
  });

  test("caps the breaking list so the comment stays readable", () => {
    const many = Array.from({ length: 40 }, (_, i) => `src/file-${i}.ts`);
    const body = buildGuardComment({
      verdict: "block",
      reasons: ["BLOCK · many"],
      breaks: many,
      impact: { level: "High", runtimeDependents: 40, typeOnlyDependents: 0, entrypoints: [], tests: [] },
      consequence: null,
      verification: { tests: [], expectedFailures: [], entrypoints: [], notChecked: [] },
    });
    expect(body).toContain("src/file-0.ts");
    expect(body).toContain("src/file-4.ts");
    expect(body).not.toContain("src/file-6.ts");
    expect(body).toContain("…and 35 more");
  });
});
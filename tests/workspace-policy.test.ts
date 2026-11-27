import { describe, expect, test } from "bun:test";
import {
  DEFAULT_POLICY,
  evaluatePolicy,
  isProtected,
  ownerFor,
} from "../src/lib/workspace-policy";

describe("company operating policy", () => {
  test("protected paths are folder-aware", () => {
    const policy = { ...DEFAULT_POLICY, protectedPaths: ["src/payments"] };
    expect(isProtected(policy, "src/payments/retry.ts")).toBe(true);
    expect(isProtected(policy, "src/checkout/retry.ts")).toBe(false);
  });

  test("risk budget blocks low scores", () => {
    const verdict = evaluatePolicy(DEFAULT_POLICY, {
      path: "src/checkout/retry.ts",
      score: 42,
      verdict: "risk",
    });
    expect(verdict.blocked).toBe(true);
    expect(verdict.reasons[0]).toContain("risk budget");
  });

  test("owner overrides and high-blast review are applied", () => {
    const policy = {
      ...DEFAULT_POLICY,
      ownerOverrides: { "src/checkout": "@ada" },
      maxRiskScore: 0,
    };
    const verdict = evaluatePolicy(policy, {
      path: "src/checkout/retry.ts",
      score: 90,
      verdict: "risk",
      highBlast: true,
    });
    expect(ownerFor(policy, "src/checkout/retry.ts")).toBe("@ada");
    expect(verdict.blocked).toBe(false);
    expect(verdict.requiresReview).toBe(true);
  });
});

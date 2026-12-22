import { describe, expect, test } from "bun:test";
import { groupIssuesBySystem, systemIssueGroupId } from "../src/lib/issue-groups";

describe("system issue grouping (company language, real signals only)", () => {
  test("authentication by touched path and by label/title", () => {
    expect(
      systemIssueGroupId({ title: "Session expiry loop", touchedPaths: ["src/lib/session.ts"] }),
    ).toBe("auth");
    expect(
      systemIssueGroupId({ title: "OAuth callback fails", labels: ["auth"] }),
    ).toBe("auth");
  });

  test("payments by title and by path", () => {
    expect(
      systemIssueGroupId({
        title: "Payments endpoint rejects valid Amex cards",
        touchedPaths: ["src/routes/api/payments.ts"],
      }),
    ).toBe("payments");
  });

  test("infrastructure from launch/config signals, even with no touched files", () => {
    expect(systemIssueGroupId({ title: "Fly.io Launch config files" })).toBe("infra");
    expect(
      systemIssueGroupId({ title: "CI broken", touchedPaths: [".github/workflows/ci.yml"] }),
    ).toBe("infra");
  });

  test("frontend by component paths; features is the code default; unmatched is Other", () => {
    expect(
      systemIssueGroupId({ title: "Button alignment", touchedPaths: ["src/components/PayButton.tsx"] }),
    ).toBe("frontend");
    expect(
      systemIssueGroupId({ title: "Refactor invoice listing", touchedPaths: ["src/lib/ledger/core.ts"] }),
    ).toBe("payments");
    expect(
      systemIssueGroupId({ title: "Refactor cache layer", touchedPaths: ["src/lib/cache.ts"] }),
    ).toBe("features");
    expect(systemIssueGroupId({ title: "Something broke" })).toBe("other");
  });

  test("grouping preserves order, counts and empties are omitted", () => {
    const issues = [
      { n: 1, title: "Fly.io Launch config files" },
      { n: 2, title: "Login token refresh fails", touchedPaths: ["src/lib/session.ts"] },
      { n: 3, title: "Payments endpoint rejects valid Amex cards", touchedPaths: ["src/routes/api/payments.ts"] },
      { n: 4, title: "Something broke" },
    ];
    const groups = groupIssuesBySystem(issues, (i) => ({
      title: i.title,
      touchedPaths: (i as { touchedPaths?: string[] }).touchedPaths,
    }));
    expect(groups.map((g) => g.label)).toEqual([
      "Authentication",
      "Payments & orders",
      "Infrastructure & launch",
      "Other",
    ]);
    expect(groups.map((g) => g.issues.length)).toEqual([1, 1, 1, 1]);
    expect(groups[1]!.issues[0]!.n).toBe(3);
  });
});

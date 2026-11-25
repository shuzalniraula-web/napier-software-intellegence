import { describe, expect, test } from "bun:test";
import { reviewChange } from "../src/lib/change-intelligence";
import type { GraphNode } from "../src/lib/graph-data";
import type { RepositorySnapshot } from "../src/lib/repository-graph";
import {
  teamContextBrief,
  teamImpactForPaths,
  toTeamSnapshots,
  type TeamInfo,
} from "../src/lib/team-context";

const node: GraphNode = {
  id: "orders",
  label: "Orders",
  kind: "module",
  summary: "Orders service",
  owners: ["commerce"],
  dependencies: [],
  dependents: [],
  blast: { services: 1, modules: 1, files: 2, teams: 1, level: "Moderate" },
  expandable: true,
  analysisRef: { type: "module", key: "src/orders", paths: ["src/orders/service.ts"] },
};

const targetPath = "src/orders/service.ts";
const otherAnalysis = {
  files: [
    {
      path: "src/app/checkout.ts",
      imports: [{ specifier: "../orders/service", target: targetPath, line: 4 }],
      services: ["postgres"],
      resources: [{ id: "orders", line: 9 }],
    },
  ],
  services: [{ name: "postgres", category: "database", files: ["src/app/checkout.ts"] }],
  resources: [{ name: "orders", kind: "table", service: "postgres", uses: [] }],
  stats: { sourceFiles: 1, internalEdges: 1 },
};

const teams: TeamInfo[] = [
  {
    workspaceId: "ws-1",
    name: "Platform",
    role: "team_lead",
    teamLead: true,
    repositories: [
      { repository_full_name: "acme/orders", context: {} },
      {
        repository_full_name: "acme/web",
        contributor_github_login: "sam",
        context: { analysis: otherAnalysis },
      },
    ],
  },
];

describe("dual repository + team context", () => {
  test("converts shared context into snapshots and excludes the current repo", () => {
    const snapshots = toTeamSnapshots(teams, "acme/orders");
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.repository.full_name).toBe("acme/web");
  });

  test("detects cross-repo importers from the team's repositories", () => {
    const impact = teamImpactForPaths(toTeamSnapshots(teams, "acme/orders"), [targetPath]);
    expect(impact.importers).toContainEqual({
      repository: "acme/web",
      path: "src/app/checkout.ts",
    });
    expect(teamContextBrief(teams, "acme/orders")).toContain("acme/web");
  });

  test("Virtual Coding safety verdict sees the team blast radius", () => {
    const review = reviewChange({
      code: "export function placeOrder() { return true; }",
      node,
      path: targetPath,
      teamSnapshots: toTeamSnapshots(teams, "acme/orders"),
    });
    expect(review.checks.some((check) => check.label === "Team blast radius understood")).toBe(true);
    expect(review.reasons.join(" ")).toContain("Cross-repo impact");
    expect(review.parts.some((part) => part.part.startsWith("acme/web:"))).toBe(true);
  });
});

import { describe, expect, it } from "bun:test";
import {
  getTeamPerspective,
  isTeamPerspectiveId,
  TEAM_PERSPECTIVES,
} from "../src/lib/team-perspectives";

describe("company workspace perspectives", () => {
  it("lists company roles from top to down", () => {
    expect(TEAM_PERSPECTIVES.map((role) => role.name)).toEqual([
      "CTO",
      "Engineering Director",
      "Team Lead",
      "Developer",
    ]);
  });

  it("provides evidence-view defaults for Graph and Issues", () => {
    expect(TEAM_PERSPECTIVES.map((role) => [role.id, role.graphView, role.issueType])).toEqual([
      ["cto", "system", "all"],
      ["engineering_director", "system", "pull_requests"],
      ["team_lead", "repo", "issues"],
      ["developer", "repo", "pull_requests"],
    ]);
  });

  it("accepts only known perspective IDs and defaults unknown values to CTO", () => {
    expect(isTeamPerspectiveId("developer")).toBe(true);
    expect(isTeamPerspectiveId("workspace_owner")).toBe(false);
    expect(getTeamPerspective("unknown").id).toBe("cto");
  });
});

import { describe, expect, it } from "bun:test";
import {
  getTeamPerspective,
  isTeamPerspectiveId,
  normalizeTeamPerspectiveId,
  TEAM_PERSPECTIVES,
} from "../src/lib/team-perspectives";

describe("company workspace perspectives", () => {
  it("lists company roles from top to down", () => {
    expect(TEAM_PERSPECTIVES.map((role) => role.name)).toEqual([
      "CTO",
      "Engineering Director",
      "Staff Architect",
      "Team Lead",
    ]);
  });

  it("provides evidence-view defaults for Graph and Issues", () => {
    expect(TEAM_PERSPECTIVES.map((role) => [role.id, role.graphView, role.issueType])).toEqual([
      ["cto", "system", "all"],
      ["engineering_director", "system", "pull_requests"],
      ["staff_architect", "system", "pull_requests"],
      ["team_lead", "repo", "issues"],
    ]);
  });

  it("accepts only known perspective IDs and defaults unknown values to CTO", () => {
    expect(isTeamPerspectiveId("staff_architect")).toBe(true);
    expect(isTeamPerspectiveId("developer")).toBe(false);
    expect(isTeamPerspectiveId("workspace_owner")).toBe(false);
    expect(normalizeTeamPerspectiveId("developer")).toBe("staff_architect");
    expect(getTeamPerspective("developer").id).toBe("staff_architect");
    expect(normalizeTeamPerspectiveId("unknown")).toBeNull();
    expect(getTeamPerspective("unknown").id).toBe("cto");
  });
});

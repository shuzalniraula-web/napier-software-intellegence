import { describe, expect, it } from "bun:test";
import {
  getTeamPerspective,
  isTeamPerspectiveId,
  normalizeTeamPerspectiveId,
  perspectiveForRole,
  TEAM_PERSPECTIVES,
} from "../src/lib/team-perspectives";

describe("company workspace perspectives", () => {
  it("lists company roles from top to down", () => {
    expect(TEAM_PERSPECTIVES.map((role) => role.name)).toEqual([
      "CEO",
      "CTO",
      "Chief Engineer",
      "VP Engineering",
      "Engineering Director",
      "Principal Engineer",
      "Staff Architect",
      "Team Lead",
    ]);
  });

  it("provides evidence-view defaults for Graph and Issues", () => {
    expect(TEAM_PERSPECTIVES.map((role) => [role.id, role.graphView, role.issueType])).toEqual([
      ["ceo", "system", "all"],
      ["cto", "system", "all"],
      ["chief_engineer", "system", "all"],
      ["vp_engineering", "system", "pull_requests"],
      ["engineering_director", "system", "pull_requests"],
      ["principal_engineer", "system", "pull_requests"],
      ["staff_architect", "system", "pull_requests"],
      ["team_lead", "repo", "issues"],
    ]);
  });

  it("opens workspace in the lens matching the member's role", () => {
    expect(perspectiveForRole("owner")).toBe("ceo");
    expect(perspectiveForRole("cto")).toBe("cto");
    expect(perspectiveForRole("vp_engineering")).toBe("vp_engineering");
    expect(perspectiveForRole("principal_engineer")).toBe("principal_engineer");
    expect(perspectiveForRole("staff_engineer")).toBe("staff_architect");
    expect(perspectiveForRole("junior_engineer")).toBe("team_lead");
  });

  it("accepts only known perspective IDs and defaults unknown values to CTO", () => {
    expect(isTeamPerspectiveId("staff_architect")).toBe(true);
    expect(isTeamPerspectiveId("ceo")).toBe(true);
    expect(isTeamPerspectiveId("developer")).toBe(false);
    expect(isTeamPerspectiveId("workspace_owner")).toBe(false);
    expect(normalizeTeamPerspectiveId("developer")).toBe("staff_architect");
    expect(getTeamPerspective("developer").id).toBe("staff_architect");
    expect(normalizeTeamPerspectiveId("unknown")).toBeNull();
    expect(getTeamPerspective("unknown").id).toBe("cto");
  });
});

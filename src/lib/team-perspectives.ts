export type TeamGraphView = "repo" | "system";
export type TeamIssueType = "all" | "issues" | "pull_requests";

export const TEAM_PERSPECTIVES = [
  {
    id: "cto",
    name: "CTO",
    level: "Company-wide",
    focus: "System health, shared services, and the highest-impact work across the company.",
    graphView: "system",
    issueType: "all",
    issueFocus: "All open issues and pull requests across every shared repository.",
    coWorkFocus:
      "Evaluate cross-repository risk, systemic dependencies, company-level tradeoffs, and evidence-backed priorities.",
  },
  {
    id: "engineering_director",
    name: "Engineering Director",
    level: "Engineering organization",
    focus: "Architecture, integrations, release paths, and dependencies between repositories.",
    graphView: "system",
    issueType: "pull_requests",
    issueFocus: "Open pull requests across the workspace, with repository source context.",
    coWorkFocus:
      "Trace architecture, integration contracts, release paths, and change dependencies across the selected repositories.",
  },
  {
    id: "staff_architect",
    name: "Staff Architect",
    level: "Architecture-wide",
    focus: "Cross-repository architecture, system boundaries, and long-term technical direction.",
    graphView: "system",
    issueType: "pull_requests",
    issueFocus:
      "Pull requests that change shared contracts, system boundaries, or architecture across the workspace.",
    coWorkFocus:
      "Assess cross-repository architecture, system boundaries, standards, and long-term risk from selected code evidence.",
  },
  {
    id: "team_lead",
    name: "Team Lead",
    level: "Team and delivery",
    focus: "Repository-level work, active issues, and coordination points for delivery.",
    graphView: "repo",
    issueType: "issues",
    issueFocus: "Open GitHub issues across the workspace; narrow to a repository for a team slice.",
    coWorkFocus:
      "Find cross-repository blockers, risky handoffs, test gaps, and concrete next actions across the selected repositories.",
  },
] as const;

export type TeamPerspective = (typeof TEAM_PERSPECTIVES)[number];
export type TeamPerspectiveId = TeamPerspective["id"];

export function isTeamPerspectiveId(value: unknown): value is TeamPerspectiveId {
  return (
    typeof value === "string" && TEAM_PERSPECTIVES.some((perspective) => perspective.id === value)
  );
}

export function normalizeTeamPerspectiveId(value: unknown): TeamPerspectiveId | null {
  if (value === "developer") return "staff_architect";
  return isTeamPerspectiveId(value) ? value : null;
}

export function getTeamPerspective(value: unknown): TeamPerspective {
  const id = normalizeTeamPerspectiveId(value) ?? "cto";
  return TEAM_PERSPECTIVES.find((perspective) => perspective.id === id) ?? TEAM_PERSPECTIVES[0]!;
}

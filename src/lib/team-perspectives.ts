export type TeamGraphView = "repo" | "system";
export type TeamIssueType = "all" | "issues" | "pull_requests";

/**
 * Company operating-system lenses. Every lens reads the SAME one company graph;
 * it changes the default view, the issue feed, and the Co Work focus — not access.
 */
export const TEAM_PERSPECTIVES = [
  {
    id: "ceo",
    name: "CEO",
    level: "Company",
    focus: "Company outcomes, organization-wide risk, and the work that moves the business.",
    graphView: "system",
    issueType: "all",
    issueFocus: "Company-wide work across every connected repository and team.",
    coWorkFocus:
      "Assess company-wide outcomes, organization-level risk, and cross-team dependencies from the evidence across every connected repository.",
  },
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
    id: "chief_engineer",
    name: "Chief Engineer",
    level: "Engineering craft",
    focus: "Engineering quality, architecture consistency, delivery health, and technical standards.",
    graphView: "system",
    issueType: "all",
    issueFocus: "Engineering-wide work: quality, reliability, and cross-team delivery signals.",
    coWorkFocus:
      "Evaluate engineering quality, architecture consistency, reliability signals, and standards across every connected repository.",
  },
  {
    id: "vp_engineering",
    name: "VP Engineering",
    level: "Engineering portfolio",
    focus: "Portfolio health, delivery capacity, and dependencies between teams and repositories.",
    graphView: "system",
    issueType: "pull_requests",
    issueFocus: "Pull requests and delivery signals across the whole engineering portfolio.",
    coWorkFocus:
      "Review engineering portfolio health, team dependencies, delivery bottlenecks, and release risk across the workspace.",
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
    id: "principal_engineer",
    name: "Principal Engineer",
    level: "Technical strategy",
    focus: "Cross-system design, technical strategy, and the hardest shared engineering problems.",
    graphView: "system",
    issueType: "pull_requests",
    issueFocus: "Pull requests touching shared systems, contracts, and high-risk architecture.",
    coWorkFocus:
      "Analyze cross-system design, shared contracts, technical strategy, and the highest-risk changes across the workspace.",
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

/** Opens the workspace in the lens that matches the member's actual role. */
export function perspectiveForRole(role: string): TeamPerspectiveId {
  switch (role) {
    case "owner":
      return "ceo";
    case "cto":
      return "cto";
    case "chief_engineer":
      return "chief_engineer";
    case "vp_engineering":
      return "vp_engineering";
    case "engineering_director":
      return "engineering_director";
    case "principal_engineer":
      return "principal_engineer";
    case "staff_engineer":
      return "staff_architect";
    default:
      return "team_lead";
  }
}

export function getTeamPerspective(value: unknown): TeamPerspective {
  const id = normalizeTeamPerspectiveId(value) ?? "cto";
  return TEAM_PERSPECTIVES.find((perspective) => perspective.id === id) ?? TEAM_PERSPECTIVES[0]!;
}

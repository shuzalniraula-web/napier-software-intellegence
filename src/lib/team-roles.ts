export const TEAM_ROLES = [
  "owner",
  "cto",
  "vp_engineering",
  "engineering_director",
  "engineering_manager",
  "team_lead",
  "principal_engineer",
  "staff_engineer",
  "senior_engineer",
  "mid_engineer",
  "junior_engineer",
  "member",
] as const;

export type TeamRole = (typeof TEAM_ROLES)[number];

export type TeamCapability =
  | "canManageMembers"
  | "canManageRepositories"
  | "canUseVirtualCoding"
  | "canSeeCrossTeamArchitecture"
  | "canSeeTeamWorkload";

export const TEAM_ROLE_LABELS: Record<TeamRole, string> = {
  owner: "Workspace owner",
  cto: "CTO",
  vp_engineering: "VP of Engineering",
  engineering_director: "Engineering Director",
  engineering_manager: "Engineering Manager",
  team_lead: "Team Lead",
  principal_engineer: "Principal Engineer",
  staff_engineer: "Staff Engineer",
  senior_engineer: "Senior Engineer",
  mid_engineer: "Mid-level Engineer",
  junior_engineer: "Junior Engineer",
  member: "Team member",
};

export const TEAM_ROLE_FOCUS: Record<TeamRole, string> = {
  owner: "Govern workspace access, accountability, and operating policy.",
  cto: "Organization-wide architecture, critical risk, and engineering outcomes.",
  vp_engineering: "Cross-team initiatives, dependencies, and delivery health.",
  engineering_director: "Multiple teams, architecture evolution, and delivery risks.",
  engineering_manager: "Team workload, blockers, ownership, and execution plans.",
  team_lead: "Team workstreams, technical ownership, and shared dependencies.",
  principal_engineer: "System-wide architecture, technical strategy, and blast radius.",
  staff_engineer: "Cross-team architecture, shared components, and technical risks.",
  senior_engineer: "Domain architecture, complex issues, and change impact.",
  mid_engineer: "Feature work, dependencies, implementation, and verification.",
  junior_engineer: "Assigned work, relevant components, dependencies, and guidance.",
  member: "The repositories, issues, and work shared with you by the team.",
};

export const TEAM_ROLE_ACTIONS: Record<TeamRole, string[]> = {
  owner: ["Set workspace policy", "Assign team accountability", "Review governed changes"],
  cto: [
    "Review strategic risks",
    "Track architecture evolution",
    "Prioritize critical initiatives",
  ],
  vp_engineering: [
    "Coordinate cross-team work",
    "Resolve shared dependencies",
    "Review delivery health",
  ],
  engineering_director: [
    "Manage multi-team risks",
    "Align architecture changes",
    "Unblock major workstreams",
  ],
  engineering_manager: ["Review team workload", "Assign ownership", "Track blockers and delivery"],
  team_lead: [
    "Coordinate the workstream",
    "Review technical ownership",
    "Resolve team dependencies",
  ],
  principal_engineer: [
    "Review system impact",
    "Lead architecture decisions",
    "Guide cross-repository changes",
  ],
  staff_engineer: [
    "Review shared components",
    "Trace cross-team dependencies",
    "Reduce technical risk",
  ],
  senior_engineer: [
    "Investigate complex issues",
    "Assess blast radius",
    "Prepare implementation plans",
  ],
  mid_engineer: ["Break down feature work", "Implement and verify changes", "Track dependencies"],
  junior_engineer: ["Work assigned tasks", "Trace relevant code", "Prepare tests with guidance"],
  member: ["Review shared issues", "Explore repository context", "Follow assigned work"],
};

export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
}

export function teamCapabilities(role: TeamRole) {
  return {
    canManageMembers: role === "owner",
    canManageRepositories:
      role === "owner" || role === "engineering_manager" || role === "team_lead",
    canUseVirtualCoding: [
      "owner",
      "engineering_manager",
      "team_lead",
      "principal_engineer",
      "staff_engineer",
      "senior_engineer",
      "mid_engineer",
      "junior_engineer",
    ].includes(role),
    canSeeCrossTeamArchitecture: [
      "owner",
      "cto",
      "vp_engineering",
      "engineering_director",
      "principal_engineer",
      "staff_engineer",
    ].includes(role),
    canSeeTeamWorkload: [
      "owner",
      "cto",
      "vp_engineering",
      "engineering_director",
      "engineering_manager",
      "team_lead",
      "principal_engineer",
      "staff_engineer",
    ].includes(role),
  };
}

export function canUseTeamTool(role: TeamRole, tool: "graph" | "issues" | "cowork" | "coding") {
  if (tool === "coding") return teamCapabilities(role).canUseVirtualCoding;
  return true;
}

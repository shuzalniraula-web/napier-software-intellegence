import { useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  Brain,
  Building2,
  Check,
  ChevronDown,
  Code2,
  FileText,
  Folder,
  GitBranch,
  GitPullRequest,
  Layers3,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import { TeamWorkspaceGraph } from "@/components/graph/TeamWorkspaceGraph";
import { WorkspaceCompany } from "@/components/team/WorkspaceCompany";
import { WorkspaceSignals, type Feed as SignalFeed } from "@/components/team/WorkspaceSignals";
import { WorkspaceCowork } from "@/components/team/WorkspaceCowork";
import { WorkspaceIssues } from "@/components/team/WorkspaceIssues";
import { WorkspacePolicy } from "@/components/team/WorkspacePolicy";
import { WorkspaceConsequence } from "@/components/team/WorkspaceConsequence";
import { WorkspaceReport } from "@/components/team/WorkspaceReport";
import { WorkspaceUpload } from "@/components/team/WorkspaceUpload";
import {
  getTeamPerspective,
  normalizeTeamPerspectiveId,
  perspectiveForRole,
  TEAM_PERSPECTIVES,
  type TeamPerspectiveId,
} from "@/lib/team-perspectives";
import { TEAM_ROLE_LABELS, teamCapabilities, type TeamRole } from "@/lib/team-roles";
import { track, trackOnce } from "@/lib/analytics";
import { SPRING_SHEET, SPRING_TACTILE } from "@/lib/motion";
import type { Phase2Snapshot } from "@/lib/phase2";

type Workspace = {
  id: string;
  name: string;
  role: TeamRole;
  created_by_github_login: string;
  created_at: string;
};
type SharedRepository = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
  added_at: string;
  updated_at: string;
};
type Member = { github_user_id: string; github_login: string; role: string; joined_at: string };
type SharedCollaborator = {
  github_user_id: string;
  github_login: string;
  role: string;
  team_name?: string | null;
  technical_lead?: boolean;
  source: "explicit" | "workspace";
};
type SharedRepositoryDetail = {
  repository: string;
  owner: string;
  ingestionId: string | null;
  collaborators: SharedCollaborator[];
};
type WorkspaceTab =
  | "company"
  | "graph"
  | "signals"
  | "issues"
  | "cowork"
  | "consequence"
  | "report"
  | "policy"
  | "files";

/**
 * Plain names and one-line explanations. Every tab answers one question
 * a person actually asks — no product vocabulary required.
 */
const TOOL_ITEMS = [
  {
    id: "company",
    label: "Company",
    blurb:
      "Who is in this system, what is being worked on, and what the company has already learned.",
    icon: Layers3,
  },
  {
    id: "graph",
    label: "The Map",
    blurb:
      "See how your code fits together — what connects to what, and what sits behind every change.",
    icon: GitBranch,
  },
  {
    id: "signals",
    label: "Activity",
    blurb:
      "One ordered record of what your team shipped, reviewed and fixed — with the code each event touched.",
    icon: Activity,
  },
  {
    id: "issues",
    label: "Issues & PRs",
    blurb: "The work that's open and what it touches in the code.",
    icon: GitPullRequest,
  },
  {
    id: "cowork",
    label: "Co Work",
    blurb:
      "Co Work agents answer questions from your company's real code, history and outcomes — no guesswork.",
    icon: UsersRound,
  },
    {
    id: "consequence",
    label: "Consequence Memory",
    blurb:
      "Verified lessons from what actually happened on each path — what broke, what held, and how the guard adjusted.",
    icon: Brain,
  },
  {
    id: "report",
    label: "The Scorecard",
    blurb: "How well your guard is really doing, measured against what CI went on to say.",
    icon: Building2,
  },
  {
    id: "policy",
    label: "Guard Policy",
    blurb: "The risk limits your team agreed on, and exactly when the guard will block a change.",
    icon: ShieldCheck,
  },
  {
    id: "files",
    label: "Upload files",
    blurb: "Bring your own code — zip it up and Napier analyzes it like any other repository.",
    icon: Folder,
  },
] as const;

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data as T;
}

export const Route = createFileRoute("/team/$workspaceId")({
  component: TeamWorkspaceDashboardPage,
});

function TeamWorkspaceDashboardPage() {
  const { workspaceId } = Route.useParams();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [repositories, setRepositories] = useState<SharedRepository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<WorkspaceTab>("company");
  // The workspace rail collapses with one click so the dashboard owns the
  // screen. The choice is remembered between visits.
  const [sidebarOpen, setSidebarOpen] = useState(
    () =>
      typeof window === "undefined" ||
      window.localStorage.getItem("nykst-workspace-sidebar") !== "closed",
  );
  useEffect(() => {
    window.localStorage.setItem("nykst-workspace-sidebar", sidebarOpen ? "open" : "closed");
  }, [sidebarOpen]);
  const [perspectiveId, setPerspectiveId] = useState<TeamPerspectiveId>("cto");
  const [sharedMode, setSharedMode] = useState(false);
  const [sharedDetail, setSharedDetail] = useState<SharedRepositoryDetail | null>(null);
  const [signalFeed, setSignalFeed] = useState<SignalFeed | null>(null);
  const [phase2, setPhase2] = useState<Phase2Snapshot | null>(null);
  const [perspectiveLoaded, setPerspectiveLoaded] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [inviteCopied, setInviteCopied] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const perspective = getTeamPerspective(perspectiveId);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [memberships, detail, repositoryResult, signalResult, phase2Result] = await Promise.all(
        [
          fetch("/api/team/workspaces").then((response) =>
            readResponse<{ workspaces: Workspace[] } & { user: { id: string; login: string } }>(
              response,
            ),
          ),
          fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}`).then((response) =>
            readResponse<{ workspace: Workspace; members: Member[] }>(response),
          ),
          fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/repositories`).then(
            (response) => readResponse<{ repositories: SharedRepository[] }>(response),
          ),
          fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals`)
            .then((response) => (response.ok ? (response.json() as Promise<SignalFeed>) : null))
            .catch(() => null),
          fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/phase2`)
            .then((response) => (response.ok ? (response.json() as Promise<Phase2Snapshot>) : null))
            .catch(() => null),
        ],
      );
      const listed = memberships.workspaces.find((item) => item.id === workspaceId);
      if (!listed) throw new Error("This workspace is not available to your GitHub account.");
      setWorkspace(detail.workspace);
      setMembers(detail.members);
      setRepositories(repositoryResult.repositories);
      setSignalFeed(signalResult);
      setPhase2(phase2Result);
      trackOnce(`workspace-${workspaceId}`, "workspace_opened", {
        workspaceId,
        repoCount: repositoryResult.repositories.length,
        memberCount: detail.members.length,
      });
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(`nykst.team.perspective.v1:${workspaceId}`);
      } catch {
        /* browser storage may be disabled */
      }
      if (!stored) setPerspectiveId(perspectiveForRole(detail.workspace.role));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this company workspace.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    setTab("company");
    setRepositories([]);
    void loadWorkspace();
  }, [loadWorkspace]);

    useEffect(() => {
    setSharedMode(repositories.length === 1);
  }, [repositories.length]);

  useEffect(() => {
    const repository = repositories[0]?.repository_full_name;
    if (!sharedMode || !repository) {
      setSharedDetail(null);
      return;
    }
    let active = true;
    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/shared-repository?repository=${encodeURIComponent(repository)}`,
    )
      .then(async (response) =>
        response.ok ? ((await response.json()) as SharedRepositoryDetail) : null,
      )
      .then((detail) => active && setSharedDetail(detail))
      .catch(() => active && setSharedDetail(null));
    return () => {
      active = false;
    };
  }, [sharedMode, repositories, workspaceId]);

  useEffect(() => {
    setPerspectiveLoaded(false);
    try {
      const stored = localStorage.getItem(`nykst.team.perspective.v1:${workspaceId}`);
      setPerspectiveId(normalizeTeamPerspectiveId(stored) ?? "cto");
    } catch {
      setPerspectiveId("cto");
    }
    setPerspectiveLoaded(true);
  }, [workspaceId]);

  useEffect(() => {
    if (!perspectiveLoaded) return;
    try {
      localStorage.setItem(`nykst.team.perspective.v1:${workspaceId}`, perspectiveId);
    } catch {
      /* browser storage may be disabled */
    }
  }, [perspectiveId, perspectiveLoaded, workspaceId]);

  async function createInvite() {
    setCreatingInvite(true);
    setInviteError("");
    setInviteCopied(false);
    try {
      const data = await readResponse<{ inviteUrl: string }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
      setInviteUrl(data.inviteUrl);
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : "Could not create an invite.");
    } finally {
      setCreatingInvite(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
    } catch {
      setInviteError("Could not copy the invite link. Select and copy it manually.");
    }
  }

  // "Make a Change" used to be a separate tab that duplicated Co Work's
  // review-and-change flow. Keeping one tab means one place to do the job.
  const visibleTools = TOOL_ITEMS;
  const activeTool = visibleTools.find((item) => item.id === tab) ?? visibleTools[0]!;
  const ActiveIcon = activeTool.icon;

  return (
    <main className="nykst-surface min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside
          className={`${sidebarOpen ? "flex" : "hidden"} shrink-0 flex-col border-b border-border bg-card/50 md:min-h-screen md:w-[288px] md:border-b-0 md:border-r`}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-4 md:px-5">
            <div className="min-w-0">
              <Link
                to="/"
                className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.2em] uppercase"
              >
                <span className="size-2 rounded-full bg-primary shadow-[0_0_14px_var(--primary)]" />
                Napier
              </Link>
              <p className="mt-2 truncate text-sm font-semibold">
                {workspace?.name ?? "Company workspace"}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {repositories.length} / 1000 repositories · {members.length} members
              </p>
            </div>
            <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-background text-primary">
              <Building2 className="size-4" />
            </div>
          </div>

          <section className="border-t border-border px-3 py-2 md:px-4">
            <button
              type="button"
              onClick={() => setRolesOpen((open) => !open)}
              aria-expanded={rolesOpen}
              className="border-border bg-background/60 flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors hover:border-primary/40"
            >
              <span className="text-muted-foreground text-[10px]">View as</span>
              <span className="truncate text-xs font-semibold">{perspective.name}</span>
              <ChevronDown
                className={`text-muted-foreground ml-auto size-3.5 shrink-0 transition-transform ${rolesOpen ? "rotate-180" : ""}`}
              />
            </button>
            {rolesOpen && (
              <div
                className="mt-1.5 grid grid-cols-2 gap-1 md:grid-cols-1"
                role="group"
                aria-label="Company role perspective"
              >
                {TEAM_PERSPECTIVES.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    aria-pressed={perspectiveId === role.id}
                    onClick={() => {
                      setPerspectiveId(role.id);
                      setRolesOpen(false);
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                      perspectiveId === role.id
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-transparent text-muted-foreground hover:border-border hover:bg-background/70 hover:text-foreground"
                    }`}
                  >
                    {role.name}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1.5 text-[9px] leading-relaxed text-muted-foreground">
              Just a lens on the same evidence. Nothing here changes your permissions.
            </p>
          </section>

          <nav
            aria-label="Company workspace tools"
            className="flex gap-1 overflow-x-auto border-t border-border px-2 py-2 md:flex-1 md:flex-col md:overflow-visible md:px-3 md:py-4"
          >
            <p className="hidden px-2 pb-1 text-[10px] font-semibold tracking-normal text-muted-foreground md:block">
              Workspace
            </p>
            {visibleTools.map(({ id, label, icon: Icon }) => (
              <motion.button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => setTab(id)}
                data-motion-tactile=""
                whileTap={{ scale: 0.97 }}
                transition={SPRING_TACTILE}
                className={`relative inline-flex shrink-0 rounded-xl px-3 py-2.5 text-left text-xs font-medium md:w-full ${tab === id ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {tab === id && (
                  <motion.span
                    layoutId="workspace-tab-indicator"
                    className="bg-primary absolute inset-0 rounded-xl shadow-sm"
                    transition={SPRING_SHEET}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5">
                  <Icon className="size-4" /> {label}
                </span>
              </motion.button>
            ))}
          </nav>

          <div className="flex flex-wrap gap-2 border-t border-border p-3 md:mt-auto md:flex-col md:p-4">
            {workspace && (
              <Link
                to="/team"
                search={{ workspaceId }}
                className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <Settings2 className="size-3.5" /> Manage repositories
              </Link>
            )}
            <Link
              to="/team"
              search={{ workspaceId: undefined }}
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" /> All workspaces
            </Link>
            <Link
              to="/company"
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              <GitBranch className="size-3.5" /> Company graph
            </Link>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {/* The company-system numbers live in the Company tab and nowhere
              else — one place for the core facts about the company, so the map
              and every other tab stay about their own work. */}
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen((open) => !open)}
                aria-label={sidebarOpen ? "Hide workspace sidebar" : "Show workspace sidebar"}
                title={sidebarOpen ? "Hide workspace sidebar" : "Show workspace sidebar"}
                className="border-border bg-card hover:border-primary/40 grid size-9 shrink-0 place-items-center rounded-xl border transition-colors"
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="text-muted-foreground size-4" />
                ) : (
                  <PanelLeftOpen className="text-primary size-4" />
                )}
              </button>
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <ActiveIcon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold tracking-normal text-primary">
                  Viewing as {perspective.name} · this changes what you see, not what you can do
                </p>
                <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">
                  {activeTool.label}
                </h1>
                <p className="text-muted-foreground mt-1 max-w-2xl text-xs leading-relaxed">
                  {activeTool.blurb}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {workspace?.role === "owner" && (
                <button
                  type="button"
                  onClick={() => {
                    setInviteOpen(true);
                    setInviteUrl("");
                    setInviteError("");
                    setInviteCopied(false);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium transition-colors hover:border-primary/40"
                >
                  <UsersRound className="size-3.5" /> Invite teammates
                </button>
              )}
              <span className="hidden rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                {workspace ? TEAM_ROLE_LABELS[workspace.role] : "Workspace member"}
              </span>
            </div>
          </header>

          <div className="mx-auto max-w-[1600px] space-y-4 px-3 py-4 sm:px-5 sm:py-5 lg:px-8 lg:py-7">
            {loading && (
              <div className="flex items-center gap-2 rounded-xl border border-border bg-card/50 px-4 py-8 text-sm text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" /> Connecting to your system…
              </div>
            )}
            {!loading && error && (
              <section className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void loadWorkspace()}
                    className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-background"
                  >
                    Try again
                  </button>
                  <Link
                    to="/team"
                    search={{ workspaceId: undefined }}
                    className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
                  >
                    Return to workspaces
                  </Link>
                </div>
              </section>
            )}
            {!loading && !error && workspace && repositories.length === 0 && (
              <section className="flex flex-col items-center justify-center gap-6 p-8 sm:p-12 max-w-2xl mx-auto">
                <div className="flex items-center justify-center w-full">
                  <div className="bg-primary/10 rounded-2xl p-4">
                    <Layers3 className="size-8 text-primary" />
                  </div>
                </div>
                <h1 className="text-3xl font-bold tracking-tight text-center text-foreground sm:text-4xl">
                  Your workspace is ready
                </h1>
                <p className="text-muted-foreground text-center text-sm leading-relaxed max-w-md sm:text-base">
                  Add repositories to populate the company system model, Issues feed, and
                  cross-repository Co Work. Teammates won't see anything until you add it.
                </p>

                <div className="grid w-full gap-3 sm:grid-cols-3 sm:max-w-md sm:mx-auto">
                  {teamCapabilities(workspace.role).canManageRepositories ? (
                    <>
                      <Link
                        to="/team"
                        search={{ workspaceId }}
                        className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                      >
                        <Layers3 className="size-5 text-primary" />
                        <span className="font-semibold">Add repositories</span>
                        <span className="text-[10px] text-muted-foreground">
                          Connect GitHub repositories
                        </span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => setTab("files")}
                        className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                      >
                        <Folder className="size-5 text-primary" />
                        <span className="font-semibold">Upload files</span>
                        <span className="text-[10px] text-muted-foreground">
                          Zip your code and analyze it
                        </span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="flex flex-col items-center gap-2 rounded-xl border border-border bg-background/50 px-4 py-4 text-left"
                    >
                      <Layers3 className="size-5 text-muted-foreground" />
                      <span className="font-semibold text-muted-foreground">Add repositories</span>
                      <span className="text-[10px] text-muted-foreground">
                        Ask a workspace manager
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setTab("files");
                    }}
                    className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                  >
                    <FileText className="size-5 text-primary" />
                    <span className="font-semibold">Upload files</span>
                    <span className="text-[10px] text-muted-foreground">
                      Zip your code and analyze it
                    </span>
                  </button>
                </div>
              </section>
            )}
            {!loading && !error && workspace && repositories.length > 0 && (
              <div key={tab} className="animate-page-in">
                {tab === "company" && (
                  <WorkspaceCompany
                    workspaceId={workspaceId}
                    signals={signalFeed?.signals ?? []}
                    members={members}
                    repositories={repositories}
                  />
                )}
                {tab === "graph" && (
                  <>
                    {!loading && !error && workspace && repositories.length > 0 && (
                      <section className="border-border bg-card/70 animate-rise space-y-4 rounded-2xl border p-4 sm:p-5 mb-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-primary text-[10px] font-mono tracking-normal">
                              Company shared
                            </p>
                            <h2 className="mt-1 text-base font-semibold">
                              One codebase. One graph. The whole team.
                            </h2>
                            <p className="text-muted-foreground mt-1 max-w-2xl text-xs leading-relaxed">
                              Small teams share a single repository. Everyone here can understand the same
                              graph, ask the agents and prepare changes with the whole company in context.
                            </p>
                          </div>
                          <div className="border-border bg-surface inline-flex rounded-lg border p-1 text-[11px]">
                            <button
                              type="button"
                              aria-pressed={sharedMode}
                              onClick={() => setSharedMode(true)}
                              className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${sharedMode ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                            >
                              Shared repo
                            </button>
                            <button
                              type="button"
                              aria-pressed={!sharedMode}
                              onClick={() => setSharedMode(false)}
                              className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${!sharedMode ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                            >
                              Company graph · {repositories.length}
                            </button>
                          </div>
                        </div>
                        {sharedMode && sharedDetail && (
                          <div className="border-border text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-surface/60 px-3 py-2 text-[11px]">
                            <span className="text-foreground flex items-center gap-2 text-xs font-medium">
                              <GitBranch className="text-primary size-3.5" /> {sharedDetail.repository}
                            </span>
                            <span>
                              shared by @{sharedDetail.owner} · {sharedDetail.collaborators.length}{" "}
                              collaborator(s)
                            </span>
                          </div>
                        )}
                      </section>
                    )}
                    <TeamWorkspaceGraph
                      workspaceId={workspaceId}
                      workspaceName={workspace.name}
                      repositories={repositories}
                      members={members}
                      perspective={perspective}
                      signals={signalFeed?.signals ?? []}
                      phase2={phase2}
                    />
                  </>
                )}
                {tab === "signals" && (
                  <WorkspaceSignals workspaceId={workspaceId} initialFeed={signalFeed} />
                )}
                {tab === "issues" && <WorkspaceIssues workspaceId={workspaceId} />}
                {tab === "cowork" && (
                  <WorkspaceCowork
                    workspaceId={workspaceId}
                    repositories={repositories}
                    perspective={perspective}
                  />
                )}
                                {tab === "consequence" && <WorkspaceConsequence workspaceId={workspaceId} />}
                {tab === "report" && <WorkspaceReport workspaceId={workspaceId} />}
                {tab === "policy" && <WorkspacePolicy workspaceId={workspaceId} />}
                {tab === "files" && (
                  <WorkspaceUpload workspaceId={workspaceId} />
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setInviteOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-invite-title"
            className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold tracking-normal text-primary">
                  Team access
                </p>
                <h2 id="workspace-invite-title" className="mt-1 text-lg font-semibold">
                  Invite a teammate
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  They will connect their own GitHub account and choose what to share.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Close invite dialog"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            {!inviteUrl ? (
              <button
                type="button"
                onClick={() => void createInvite()}
                disabled={creatingInvite}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {creatingInvite && <LoaderCircle className="size-4 animate-spin" />}
                Create seven-day invite link
              </button>
            ) : (
              <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                <input
                  aria-label="Workspace invite link"
                  readOnly
                  value={inviteUrl}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void copyInvite()}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-border px-3 py-2.5 text-xs font-semibold hover:bg-background"
                >
                  <Check className="size-3.5" /> {inviteCopied ? "Copied" : "Copy link"}
                </button>
              </div>
            )}
            {inviteError && (
              <p role="alert" className="mt-3 text-xs text-destructive">
                {inviteError}
              </p>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

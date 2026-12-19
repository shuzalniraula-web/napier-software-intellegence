import { useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";
import {
  ActivityIcon,
  CompanyIcon,
  CoworkIcon,
  IssuesPrIcon,
  MapIcon,
  MemoryIcon,
  PolicyIcon,
  ScorecardIcon,
  UploadIcon,
} from "@/components/graph/WorkspaceIcons";
import { TeamWorkspaceGraph } from "@/components/graph/TeamWorkspaceGraph";
import { SafeBoundary } from "@/components/SafeBoundary";
import { WorkspaceCompany } from "@/components/team/WorkspaceCompany";
import { LessonDetailPage } from "@/components/team/LessonDetailPage";
import { ConsequenceRecordDetailPage } from "@/components/team/ConsequenceRecordDetailPage";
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
import { fetchOrgPayload } from "@/lib/org-cache";
import { fetchConsequenceCached } from "@/lib/consequence-cache";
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
  { id: "company", label: "Company", icon: CompanyIcon },
  { id: "graph", label: "The Map", icon: MapIcon },
  { id: "signals", label: "Activity", icon: ActivityIcon },
  { id: "issues", label: "Issues", icon: IssuesPrIcon },
  { id: "cowork", label: "Co Work", icon: CoworkIcon },
  { id: "consequence", label: "Consequence Memory", icon: MemoryIcon },
  { id: "report", label: "The Scorecard", icon: ScorecardIcon },
  { id: "policy", label: "Guard Policy", icon: PolicyIcon },
  { id: "files", label: "Upload files", icon: UploadIcon },
] as const;

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data as T;
}

export const Route = createFileRoute("/team/$workspaceId")({
  component: TeamWorkspaceDashboardPage,
});

type AppInstallStatus = {
  configured?: boolean;
  slug?: string | null;
  installations?: Array<{ accountLogin?: string; repositories?: string[] }>;
};

function TeamWorkspaceDashboardPage() {
  const { workspaceId } = Route.useParams();
  // Dedicated lesson view: ?lesson=<id> swaps the tab content for the full
  // insight page (same shell). Back (history) returns to the exact list.
  const location = useLocation();
  const lessonParam = new URLSearchParams(location.searchStr).get("lesson");
  const recordParam = new URLSearchParams(location.searchStr).get("record");
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [repositories, setRepositories] = useState<SharedRepository[]>([]);
  const [appInstall, setAppInstall] = useState<{
    configured: boolean;
    slug: string | null;
    installations: number;
    accountLogin: string | null;
    repositoryCount: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<WorkspaceTab>("company");
  const [coworkTask, setCoworkTask] = useState("");
  const [coworkKey, setCoworkKey] = useState(0);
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
      // Essential first: the shell paints as soon as identity, workspace and
      // repositories land. Signals/phase2/app-status stream in right after
      // (each fail-soft) instead of holding the whole page hostage.
      const [memberships, detail, repositoryResult] = await Promise.all([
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
      ]);
      const listed = memberships.workspaces.find((item) => item.id === workspaceId);
      if (!listed) throw new Error("This workspace is not available to your GitHub account.");
      setWorkspace(detail.workspace);
      setMembers(detail.members);
      setRepositories(repositoryResult.repositories);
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
      // Warm the heavy per-tab caches now, while the user reads the shell:
      // the first click on Company/Issues/Activity/Scorecard becomes a hit.
      void fetchOrgPayload(workspaceId).catch(() => undefined);
      void fetchConsequenceCached(workspaceId).catch(() => undefined);
      // Deferred feeds (fail-soft to null, exactly as before).
      void Promise.all([
        fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/signals`)
          .then((response) => (response.ok ? (response.json() as Promise<SignalFeed>) : null))
          .catch(() => null),
        fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/phase2`)
          .then((response) => (response.ok ? (response.json() as Promise<Phase2Snapshot>) : null))
          .catch(() => null),
        fetch(`/api/github/app/status?workspaceId=${encodeURIComponent(workspaceId)}`)
          .then((response) => (response.ok ? (response.json() as Promise<AppInstallStatus>) : null))
          .catch(() => null),
      ]).then(([signalResult, phase2Result, appStatusResult]) => {
        setSignalFeed(signalResult);
        setPhase2(phase2Result);
        setAppInstall(
          appStatusResult?.configured
            ? {
                configured: true,
                slug: appStatusResult.slug ?? null,
                installations: appStatusResult.installations?.length ?? 0,
                accountLogin: appStatusResult.installations?.[0]?.accountLogin ?? null,
                repositoryCount: (appStatusResult.installations ?? []).reduce(
                  (total, item) => total + (item.repositories?.length ?? 0),
                  0,
                ),
              }
            : {
                configured: false,
                slug: null,
                installations: 0,
                accountLogin: null,
                repositoryCount: 0,
              },
        );
      });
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

  return (
    <main className="nykst-surface flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        <aside
          className={`${sidebarOpen ? "flex" : "hidden"} shrink-0 flex-col border-b border-border md:h-full md:w-[248px] md:overflow-y-auto md:border-b-0 md:border-r`}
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
          </div>

          <section className="border-t border-border px-3 py-2 md:px-4">
            <button
              type="button"
              onClick={() => setRolesOpen((open) => !open)}
              aria-expanded={rolesOpen}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-primary/5"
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
                    className={`rounded-md px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                      perspectiveId === role.id
                        ? "text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {role.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          <nav
            aria-label="Company workspace tools"
            className="flex gap-1 overflow-x-auto px-2 py-2 md:flex-1 md:flex-col md:overflow-visible md:px-3 md:py-4"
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
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                transition={SPRING_TACTILE}
                className={`relative inline-flex shrink-0 items-center gap-2.5 py-2 pr-2.5 pl-4 text-left text-[13px] font-medium transition-colors md:w-full ${tab === id ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {tab === id && (
                  <motion.span
                    layoutId="workspace-tab-indicator"
                    className="bg-primary absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-full"
                    transition={SPRING_SHEET}
                  />
                )}
                <Icon
                  size={16}
                  strokeWidth={1.75}
                  className={`relative shrink-0 ${tab === id ? "text-primary" : ""}`}
                />
                <span className="relative">{label}</span>
              </motion.button>
            ))}
          </nav>

          <div className="flex flex-wrap gap-1 border-t border-border/60 p-3 md:mt-auto md:flex-col md:p-4">
            {workspace &&
              (appInstall?.configured && appInstall.installations === 0 && appInstall.slug ? (
                <a
                  href={`https://github.com/apps/${appInstall.slug}/installations/new?state=${encodeURIComponent(workspaceId)}`}
                  className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
                >
                  Manage repositories
                </a>
              ) : (
                <Link
                  to="/team"
                  search={{ workspaceId }}
                  className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
                >
                  Manage repositories
                </Link>
              ))}
            {appInstall?.configured && (
              <a
                href={
                  appInstall.slug
                    ? `https://github.com/apps/${appInstall.slug}/installations/new?state=${encodeURIComponent(workspaceId)}`
                    : `/api/github/app/install?workspace=${encodeURIComponent(workspaceId)}`
                }
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
              >
                {appInstall.repositoryCount > 0
                  ? `GitHub App · ${appInstall.repositoryCount} repo${appInstall.repositoryCount === 1 ? "" : "s"}${appInstall.accountLogin ? ` · ${appInstall.accountLogin}` : ""}`
                  : "Install GitHub App"}
              </a>
            )}
            <Link
              to="/team"
              search={{ workspaceId: undefined }}
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
            >
              <ArrowLeft className="size-3.5" /> All workspaces
            </Link>
            <Link
              to="/company"
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
            >
              Company graph
            </Link>
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* The company-system numbers live in the Company tab and nowhere
              else — one place for the core facts about the company, so the map
              and every other tab stay about their own work. */}
          <header
            className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 pl-2 pr-4 sm:pl-3 sm:pr-6 lg:pl-3 lg:pr-8 ${tab === "graph" ? "py-2.5" : "py-4"}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen((open) => !open)}
                aria-label={sidebarOpen ? "Hide workspace sidebar" : "Show workspace sidebar"}
                title={sidebarOpen ? "Hide workspace sidebar" : "Show workspace sidebar"}
                className="text-muted-foreground hover:text-foreground grid size-9 shrink-0 place-items-center rounded-lg transition-colors"
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="text-muted-foreground size-4" />
                ) : (
                  <PanelLeftOpen className="text-primary size-4" />
                )}
              </button>
              <div className="min-w-0">
                <p className="text-primary font-mono text-[10px] tracking-[0.18em] uppercase">
                  Viewing as {perspective.name}
                </p>
                <h1 className="from-foreground to-foreground/55 mt-0.5 truncate bg-gradient-to-br bg-clip-text text-lg font-semibold tracking-tight text-transparent sm:text-xl">
                  {activeTool.label}
                </h1>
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
                  className="text-primary inline-flex items-center gap-2 px-2 py-2 text-xs font-semibold transition-colors hover:underline"
                >
                  <CoworkIcon size={14} strokeWidth={1.75} /> Invite teammates
                </button>
              )}
              <span className="text-muted-foreground hidden px-2 py-1.5 text-[11px] sm:inline-flex">
                {workspace ? TEAM_ROLE_LABELS[workspace.role] : "Workspace member"}
              </span>
            </div>
          </header>

          <div
            className={
              tab === "graph"
                ? "min-h-0 w-full flex-1 overflow-hidden"
                : "mx-auto min-h-0 w-full max-w-[1600px] flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-5 sm:py-5 lg:px-8 lg:py-7"
            }
          >
            {loading && (
              <div className="flex items-center gap-2 rounded-xl border border-border px-4 py-8 text-sm text-muted-foreground">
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
                <h1 className="text-3xl font-bold tracking-tight text-center text-foreground sm:text-4xl">
                  Your workspace is ready
                </h1>
                <p className="text-muted-foreground text-center text-sm leading-relaxed max-w-md sm:text-base">
                  Add repositories to populate the company system model, Issues feed, and
                  cross-repository Co Work. Teammates won't see anything until you add it.
                </p>

                <div className="grid w-full gap-3 sm:grid-cols-2 sm:max-w-md sm:mx-auto">
                  {teamCapabilities(workspace.role).canManageRepositories ? (
                    <>
                      <Link
                        to="/team"
                        search={{ workspaceId }}
                        className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                      >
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
                      <span className="font-semibold text-muted-foreground">Add repositories</span>
                      <span className="text-[10px] text-muted-foreground">
                        Ask a workspace manager
                      </span>
                    </button>
                  )}
                </div>
              </section>
            )}
            {!loading && !error && workspace && repositories.length > 0 && (
              <div
                key={tab}
                className={`animate-page-in ${tab === "graph" ? "flex h-full min-h-0 flex-col" : ""}`}
              >
                {lessonParam ? (
                  <LessonDetailPage workspaceId={workspaceId} lessonId={lessonParam} />
                ) : recordParam ? (
                  <ConsequenceRecordDetailPage workspaceId={workspaceId} recordId={recordParam} />
                ) : (
                  <>
                    {tab === "company" && (
                      <WorkspaceCompany
                        workspaceId={workspaceId}
                        workspaceName={workspace.name}
                        signals={signalFeed?.signals ?? []}
                        members={members}
                        repositories={repositories}
                        onOpenIssues={() => setTab("issues")}
                      />
                    )}
                    {tab === "graph" && (
                      <>
                        {!loading && !error && workspace && repositories.length > 0 && (
                          <section className="flex shrink-0 flex-wrap items-center justify-end gap-3 px-3 py-1.5 sm:px-4">
                            <div className="flex flex-wrap items-center justify-end gap-3">
                              <div className="inline-flex gap-1 text-[11px]">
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
                              <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-[11px]">
                                <span className="text-foreground flex items-center gap-2 text-xs font-medium">
                                  <MapIcon size={14} strokeWidth={1.75} className="text-primary" />{" "}
                                  {sharedDetail.repository}
                                </span>
                                <span>
                                  shared by @{sharedDetail.owner} ·{" "}
                                  {sharedDetail.collaborators.length} collaborator(s)
                                </span>
                              </div>
                            )}
                          </section>
                        )}
                        <SafeBoundary label="The Map">
                          <TeamWorkspaceGraph
                            workspaceId={workspaceId}
                            workspaceName={workspace.name}
                            repositories={repositories}
                            members={members}
                            perspective={perspective}
                            signals={signalFeed?.signals ?? []}
                            phase2={phase2}
                          />
                        </SafeBoundary>
                      </>
                    )}
                    {tab === "signals" && (
                      <WorkspaceSignals
                        workspaceId={workspaceId}
                        initialFeed={signalFeed}
                        onOpenIssues={() => setTab("issues")}
                        onOpenCowork={(question) => {
                          setCoworkTask(question);
                          setCoworkKey((k) => k + 1);
                          setTab("cowork");
                        }}
                      />
                    )}
                    {tab === "issues" && (
                      <WorkspaceIssues
                        workspaceId={workspaceId}
                        onOpenCowork={(question) => {
                          setCoworkTask(question);
                          setCoworkKey((k) => k + 1);
                          setTab("cowork");
                        }}
                      />
                    )}
                    {tab === "cowork" && (
                      <>
                        <WorkspaceCowork
                          key={coworkKey}
                          workspaceId={workspaceId}
                          repositories={repositories}
                          perspective={perspective}
                          initialTask={coworkTask}
                        />
                      </>
                    )}
                    {tab === "consequence" && <WorkspaceConsequence workspaceId={workspaceId} />}
                    {tab === "report" && <WorkspaceReport workspaceId={workspaceId} />}
                    {tab === "policy" && <WorkspacePolicy workspaceId={workspaceId} />}
                    {tab === "files" && <WorkspaceUpload workspaceId={workspaceId} />}
                  </>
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

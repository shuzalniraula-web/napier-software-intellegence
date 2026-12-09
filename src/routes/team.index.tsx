import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Route as TeamLayoutRoute } from "./team";
import {
  ArrowLeft,
  Check,
  Copy,
  Cloud,
  ExternalLink,
  GitBranch,
  LoaderCircle,
  Layers3,
  Mail,
  Plus,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import {
  TEAM_ROLE_ACTIONS,
  TEAM_ROLE_FOCUS,
  TEAM_ROLE_LABELS,
  TEAM_ROLES,
  teamCapabilities,
  type TeamRole,
} from "@/lib/team-roles";
import { mapRepositoryInBrowser } from "@/lib/browser-ingest";
import { track } from "@/lib/analytics";

type Workspace = {
  id: string;
  name: string;
  role: TeamRole;
  created_by_github_login: string;
  created_at: string;
};
type AccessibleRepository = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  owner: { login: string };
};
type SharedRepository = {
  repository_full_name: string;
  contributor_github_user_id: string;
  contributor_github_login: string;
  ingestion_id: string | null;
  added_at: string;
  updated_at: string;
};
type Member = {
  github_user_id: string;
  github_login: string;
  role: TeamRole;
  team_name: string | null;
  reports_to_github_user_id: string | null;
  technical_lead: boolean;
  joined_at: string;
};

const CLOUDFLARE_PAGES_URL = "https://nykst-software-intellegence.pages.dev";

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data as T;
}

export const Route = createFileRoute("/team/")({ component: TeamWorkspacePage });

function CompanyMapVisual() {
  const nodes = [
    { x: 86, y: 66, label: "CEO", color: "var(--primary)" },
    { x: 424, y: 66, label: "CTO", color: "var(--node-capability)" },
    { x: 70, y: 258, label: "Architect", color: "var(--node-service)" },
    { x: 446, y: 258, label: "Engineer", color: "var(--node-module)" },
    { x: 148, y: 168, label: "acme/api", color: "var(--node-file)" },
    { x: 372, y: 168, label: "acme/web", color: "var(--node-file)" },
  ];
  return (
    <div className="relative mx-auto w-full max-w-lg">
      <svg
        viewBox="0 0 520 340"
        className="w-full drop-shadow-[0_25px_60px_rgba(0,0,0,0.45)]"
        role="img"
        aria-label="Illustration: how a company graph connects roles and repositories"
      >
        <circle cx="260" cy="170" r="92" fill="var(--primary)" fillOpacity="0.05" />
        <circle
          cx="260"
          cy="170"
          r="72"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.35"
          className="animate-halo"
        />
        {nodes.map((node) => (
          <g key={node.label}>
            <line
              x1="260"
              y1="170"
              x2={node.x}
              y2={node.y}
              stroke="var(--primary)"
              strokeOpacity="0.28"
              strokeWidth="1"
              className="edge-flow"
            />
            <circle cx={node.x} cy={node.y} r="9" fill={node.color} fillOpacity="0.18" />
            <circle cx={node.x} cy={node.y} r="3.5" fill={node.color} />
            <text
              x={node.x}
              y={node.y + 24}
              textAnchor="middle"
              className="fill-muted-foreground font-mono"
              fontSize="11"
            >
              {node.label}
            </text>
          </g>
        ))}
        <circle
          cx="260"
          cy="170"
          r="34"
          fill="var(--card)"
          stroke="var(--primary)"
          strokeWidth="1.5"
        />
        <text
          x="260"
          y="166"
          textAnchor="middle"
          className="fill-foreground font-semibold"
          fontSize="12"
        >
          ONE
        </text>
        <text x="260" y="182" textAnchor="middle" className="fill-primary font-mono" fontSize="10">
          GRAPH
        </text>
      </svg>
    </div>
  );
}

function TeamWorkspacePage() {
  const { workspaceId: requestedWorkspaceId } = TeamLayoutRoute.useSearch();
  const managementRoute = Boolean(requestedWorkspaceId);
  const [user, setUser] = useState<{ id: string; login: string } | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [active, setActive] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [sharedRepos, setSharedRepos] = useState<SharedRepository[]>([]);
  const [availableRepos, setAvailableRepos] = useState<AccessibleRepository[]>([]);
  const [githubManageUrl, setGithubManageUrl] = useState("");
  const [selectedRepos, setSelectedRepos] = useState<Set<string>>(new Set());
  const [workspaceName, setWorkspaceName] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [inviteWorkspace, setInviteWorkspace] = useState<{ id: string; name: string } | null>(null);
  const [inviteUrl, setInviteUrl] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareProgress, setShareProgress] = useState("");
  const [search, setSearch] = useState("");
  const [editingMember, setEditingMember] = useState<string | null>(null);
  const [memberSaving, setMemberSaving] = useState<string | null>(null);
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);

  const loadWorkspaces = useCallback(async () => {
    setLoading(true);
    setError("");
    setActive(null);
    setMembers([]);
    setSharedRepos([]);
    setAvailableRepos([]);
    setGithubManageUrl("");
    setSelectedRepos(new Set());
    try {
      const data = await readResponse<{
        user: { id: string; login: string };
        workspaces: Workspace[];
      }>(await fetch("/api/team/workspaces"));
      setUser(data.user);
      setWorkspaces(data.workspaces);
      const selected = requestedWorkspaceId
        ? data.workspaces.find((item) => item.id === requestedWorkspaceId)
        : undefined;
      if (requestedWorkspaceId && !selected)
        throw new Error("This workspace is not available to your GitHub account.");
      setActive(selected ?? null);
      return data;
    } catch (cause) {
      if (cause instanceof Error && /connect GitHub/i.test(cause.message)) {
        setUser(null);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not load workspaces.");
      }
      return undefined;
    } finally {
      setLoading(false);
    }
    return undefined;
  }, [requestedWorkspaceId]);

  useEffect(() => {
    const hashToken = new URLSearchParams(window.location.hash.slice(1)).get("invite") ?? "";
    const token = hashToken || sessionStorage.getItem("nykstTeamInvite") || "";
    const githubStatus = new URLSearchParams(window.location.search).get("github");
    const githubReason = new URLSearchParams(window.location.search).get("reason");
    if (token) setInviteToken(token);
    if (hashToken || githubStatus) window.history.replaceState({}, "", "/team");
    void loadWorkspaces().then((data) => {
      // Connecting is the moment of value, so land on the team home straight away
      // instead of leaving the person on the marketing hero. A brand-new account
      // gets its workspace provisioned on the spot.
      if (githubStatus === "connected") {
        const first = data?.workspaces[0];
        if (data && first) {
          window.location.assign(`/team/${encodeURIComponent(first.id)}`);
          return;
        }
        if (data) {
          const name = `${data.user.login}'s team`;
          fetch("/api/team/workspaces", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name }),
          })
            .then((response) => readResponse<{ workspace: Workspace }>(response))
            .then((created) => {
              window.location.assign(`/team/${encodeURIComponent(created.workspace.id)}`);
            })
            .catch(() => setMessage("GitHub connected. Create your workspace below to begin."));
          return;
        }
      }
      if (githubStatus === "connected")
        setMessage("GitHub connected. Choose which repositories to share with your team.");
      else if (githubStatus === "requested")
        setMessage(
          "GitHub access was requested. An organization owner must approve the app before repositories are available.",
        );
      else if (githubStatus === "expired") setError("GitHub connection expired. Please try again.");
      else if (githubStatus === "failed")
        setError(
          `GitHub could not finish connecting${githubReason ? `: ${githubReason}` : ""}. Please try again.`,
        );
    });
  }, [loadWorkspaces]);

  useEffect(() => {
    if (!user || !inviteToken) return;
    let live = true;
    fetch(`/api/team/invites/${encodeURIComponent(inviteToken)}`)
      .then((response) => readResponse<{ workspace: { id: string; name: string } }>(response))
      .then((data) => {
        if (live) setInviteWorkspace(data.workspace);
      })
      .catch((cause) => {
        if (live) setError(cause instanceof Error ? cause.message : "This invite is unavailable.");
      });
    return () => {
      live = false;
    };
  }, [user, inviteToken]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    setLoadingRepos(true);
    setError("");
    Promise.all([
      fetch(`/api/team/workspaces/${active.id}/repositories`).then((response) =>
        readResponse<{ repositories: SharedRepository[] }>(response),
      ),
      fetch(`/api/team/workspaces/${active.id}`).then((response) =>
        readResponse<{ members: Member[] }>(response),
      ),
      fetch("/api/integrations/github/all-repositories?next=%2Fteam").then((response) =>
        readResponse<{ repositories: AccessibleRepository[]; manageUrl?: string }>(response),
      ),
    ])
      .then(([shared, workspace, accessible]) => {
        if (!live) return;
        setSharedRepos(shared.repositories);
        setMembers(workspace.members);
        setAvailableRepos(accessible.repositories);
        setGithubManageUrl(accessible.manageUrl ?? "");
      })
      .catch((cause) => {
        if (live)
          setError(cause instanceof Error ? cause.message : "Could not load workspace details.");
      })
      .finally(() => {
        if (live) setLoadingRepos(false);
      });
    return () => {
      live = false;
    };
  }, [active]);

  const filteredRepos = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    const shared = new Set(sharedRepos.map((repo) => repo.repository_full_name.toLowerCase()));
    return availableRepos.filter(
      (repo) =>
        (!normalized || repo.full_name.toLowerCase().includes(normalized)) &&
        !shared.has(repo.full_name.toLowerCase()),
    );
  }, [availableRepos, search, sharedRepos]);
  const visibleRepos = filteredRepos.slice(0, 1000);
  const remainingSlots = Math.max(0, 1000 - sharedRepos.length);
  const actualCapabilities = active ? teamCapabilities(active.role) : null;
  const activeCapabilities = teamCapabilities(active?.role ?? "member");

  function connectGitHub() {
    if (inviteToken) sessionStorage.setItem("nykstTeamInvite", inviteToken);
    window.location.assign("/api/integrations/github/start?next=%2Fteam");
  }

  function connectGoogle() {
    if (inviteToken) sessionStorage.setItem("nykstTeamInvite", inviteToken);
    window.location.assign("/api/integrations/google/start?next=%2Fteam");
  }

  async function createWorkspace(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      const data = await readResponse<{ workspace: Workspace }>(
        await fetch("/api/team/workspaces", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: workspaceName }),
        }),
      );
      setWorkspaceName("");
      window.location.assign(`/team/${encodeURIComponent(data.workspace.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create workspace.");
    }
  }

  async function createInvite() {
    if (!active) return;
    setError("");
    try {
      const data = await readResponse<{ inviteUrl: string }>(
        await fetch(`/api/team/workspaces/${active.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
      setInviteUrl(data.inviteUrl);
      setMessage("Invite link created. It can be used for seven days.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create an invite.");
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setMessage("Invite link copied.");
    } catch {
      setError("Could not copy the invite link. Select and copy it manually.");
    }
  }

  async function acceptInvite() {
    if (!inviteToken) return;
    setError("");
    try {
      const data = await readResponse<{ workspaceId: string }>(
        await fetch(`/api/team/invites/${encodeURIComponent(inviteToken)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
      sessionStorage.removeItem("nykstTeamInvite");
      setInviteToken("");
      setInviteWorkspace(null);
      window.location.assign(`/team/${encodeURIComponent(data.workspaceId)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not join the workspace.");
    }
  }

  function toggleRepository(fullName: string) {
    setSelectedRepos((current) => {
      const next = new Set(current);
      if (next.has(fullName)) next.delete(fullName);
      else if (next.size < remainingSlots) next.add(fullName);
      return next;
    });
  }

  function selectVisible() {
    setSelectedRepos((current) => {
      const next = new Set(current);
      for (const repo of visibleRepos) {
        if (next.size >= remainingSlots) break;
        next.add(repo.full_name);
      }
      return next;
    });
  }

  async function shareSelected() {
    if (!active || !selectedRepos.size) return;
    const queue = [...selectedRepos].slice(0, remainingSlots);
    setSharing(true);
    setError("");
    setMessage("");
    let completed = 0;
    const failures: string[] = [];
    for (const fullName of queue) {
      setShareProgress(`Mapping ${completed + 1} of ${queue.length} in your browser: ${fullName}`);
      try {
        const [owner, name] = fullName.split("/");
        if (!owner || !name) throw new Error("Invalid repository name.");
        const mapped = await mapRepositoryInBrowser(owner, name, (stage) => {
          if (stage === "extract" || stage === "analyze")
            setShareProgress(
              `${stage === "extract" ? "Reading" : "Analyzing"} ${fullName} in your browser…`,
            );
        });
        await readResponse(
          await fetch(`/api/team/workspaces/${active.id}/repositories`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ repository: fullName, ingestionId: mapped.ingestionId }),
          }),
        );
        track("repo_shared", { repo: fullName, workspaceId: active.id });
      } catch (cause) {
        failures.push(`${fullName}: ${cause instanceof Error ? cause.message : "failed"}`);
      }
      completed += 1;
    }
    setSharing(false);
    setShareProgress("");
    setSelectedRepos(new Set());
    try {
      const data = await readResponse<{ repositories: SharedRepository[] }>(
        await fetch(`/api/team/workspaces/${active.id}/repositories`),
      );
      setSharedRepos(data.repositories);
    } catch {
      /* the last successfully shared items are still saved */
    }
    if (failures.length) {
      setError(
        `${completed - failures.length} of ${queue.length} repositories shared. ${failures.slice(0, 3).join(" · ")}${failures.length > 3 ? ` · and ${failures.length - 3} more` : ""}`,
      );
    } else {
      setMessage(
        `${completed} ${completed === 1 ? "repository" : "repositories"} shared with ${active.name}.`,
      );
    }
  }

  async function removeRepository(repository: string) {
    if (
      !active ||
      !window.confirm(
        `Remove ${repository} from this workspace graph? Its saved analysis remains in the contributor’s account.`,
      )
    )
      return;
    try {
      await readResponse(
        await fetch(
          `/api/team/workspaces/${active.id}/repositories?repository=${encodeURIComponent(repository)}`,
          { method: "DELETE" },
        ),
      );
      setSharedRepos((current) =>
        current.filter((item) => item.repository_full_name !== repository),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove repository.");
    }
  }

  async function updateMember(
    member: Member,
    patch: Partial<
      Pick<Member, "role" | "team_name" | "reports_to_github_user_id" | "technical_lead">
    >,
  ) {
    if (!active) return;
    setMemberSaving(member.github_user_id);
    setError("");
    try {
      const data = await readResponse<{ member: Member }>(
        await fetch(`/api/team/workspaces/${active.id}/members/${member.github_user_id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            role: patch.role ?? member.role,
            teamName: patch.team_name ?? member.team_name,
            reportsToGithubUserId:
              patch.reports_to_github_user_id ?? member.reports_to_github_user_id,
            technicalLead: patch.technical_lead ?? member.technical_lead,
          }),
        }),
      );
      setMembers((current) =>
        current.map((item) => (item.github_user_id === member.github_user_id ? data.member : item)),
      );
      setEditingMember(null);
      setMessage(`Updated ${data.member.github_login}'s team role.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the team role.");
    } finally {
      setMemberSaving(null);
    }
  }

  async function deleteWorkspace() {
    if (!active || active.role !== "owner") return;
    const confirmed = window.confirm(
      `Remove “${active.name}”? This removes the team workspace, memberships, shared repository links, invites, and team records. Contributor repository analyses are not deleted.`,
    );
    if (!confirmed) return;
    setDeletingWorkspace(true);
    setError("");
    try {
      await readResponse<{ deleted: boolean }>(
        await fetch(`/api/team/workspaces/${active.id}`, { method: "DELETE" }),
      );
      const deletedId = active.id;
      setWorkspaces((current) => current.filter((workspace) => workspace.id !== deletedId));
      setActive(null);
      setMembers([]);
      setSharedRepos([]);
      setMessage(`Removed workspace “${active.name}”.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove the workspace.");
    } finally {
      setDeletingWorkspace(false);
    }
  }

  return (
    <main className="nykst-surface min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card/50">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" /> Choose workspace mode
          </Link>
          <div className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground">
            <Users className="size-3.5" /> Team workspace
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-6 sm:py-10">
        {managementRoute ? (
          <section className="max-w-3xl">
            <p className="text-xs font-medium uppercase tracking-normal text-primary">
              Shared company workspace
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
              Workspace settings
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Manage shared repositories and team roles here, then return to the dedicated company
              dashboard.
            </p>
          </section>
        ) : (
          <section className="border-border bg-card/60 animate-rise relative overflow-hidden rounded-3xl border px-5 py-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] sm:px-10 sm:py-12">
            <div
              aria-hidden="true"
              className="bg-grid pointer-events-none absolute inset-0 opacity-30"
            />
            <div aria-hidden="true" className="aurora -top-24 -left-24 size-72 bg-primary/10" />
            <div className="relative grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
              <div>
                <p className="text-primary text-xs font-semibold tracking-normal uppercase">
                  Nykst Team OS
                </p>
                <h1 className="font-display text-gradient mt-2.5 text-[2.4rem] leading-[1.06] font-semibold tracking-[-0.02em] sm:text-[2.75rem] lg:text-[3.25rem]">
                  One company.
                  <br />
                  One living system.
                </h1>
                <p className="text-muted-foreground mt-4 max-w-xl text-[15px] leading-relaxed">
                  Everyone connects their own work — repositories, services, decisions. Nykst folds
                  it into one system map that understands the whole company, then adapts to the lens
                  of every role. This is the operating system for your team.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  {user ? (
                    workspaces[0] ? (
                      <Link
                        to="/team/$workspaceId"
                        params={{ workspaceId: workspaces[0].id }}
                        search={{ workspaceId: undefined }}
                        className="inline-flex items-center gap-2 rounded-full bg-cyan-300 px-6 py-2.5 text-sm font-semibold text-[#04222b] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_0_28px_-6px_rgba(34,211,238,0.85)] transition-transform hover:-translate-y-0.5"
                      >
                        <Layers3 className="size-4" /> Open your workspace
                      </Link>
                    ) : null
                  ) : (
                    <>
                      <button
                        onClick={connectGitHub}
                        className="inline-flex items-center gap-2 rounded-full bg-cyan-300 px-6 py-2.5 text-sm font-semibold text-[#04222b] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_0_28px_-6px_rgba(34,211,238,0.85)] transition-transform hover:-translate-y-0.5"
                      >
                        <GitBranch className="size-4" /> Connect GitHub
                      </button>
                      <button
                        onClick={connectGoogle}
                        className="inline-flex items-center gap-2 rounded-full border border-white/20 px-6 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-white/40 hover:bg-white/5"
                      >
                        <Mail className="size-4" /> Continue with Gmail
                      </button>
                    </>
                  )}
                </div>
                <div className="text-muted-foreground mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px]">
                  <span>Unlimited teammates</span>
                  <span aria-hidden="true" className="text-[#2a3242]">
                    ·
                  </span>
                  <span>One shared graph</span>
                  <span aria-hidden="true" className="text-[#2a3242]">
                    ·
                  </span>
                  <span>Role-aware by design</span>
                </div>
              </div>
              <CompanyMapVisual />
            </div>
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {message && (
          <div
            role="status"
            className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground"
          >
            {message}
          </div>
        )}
        {loading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Reading your workspace…
          </div>
        ) : !user ? (
          <section className="max-w-xl rounded-2xl border border-border bg-card p-6 sm:p-8">
            <h2 className="text-lg font-semibold">Connect your account</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Join a workspace with your GitHub or Gmail account, then choose which repositories to
              share. Teammates cannot see anything until you add it.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                onClick={connectGitHub}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"
              >
                <GitBranch className="size-4" /> Connect GitHub
              </button>
              <button
                onClick={connectGoogle}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold hover:border-primary/40"
              >
                <Mail className="size-4" /> Continue with Gmail
              </button>
              <a
                href={CLOUDFLARE_PAGES_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-semibold hover:border-primary/40"
              >
                <Cloud className="size-4 text-orange-500" /> Cloudflare Pages
                <ExternalLink className="size-3.5 text-muted-foreground" />
              </a>
            </div>
          </section>
        ) : (
          <>
            {inviteWorkspace && (
              <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:p-5">
                <div>
                  <p className="text-sm font-semibold">
                    You’ve been invited to {inviteWorkspace.name}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Accept to join; then choose which repositories to share.
                  </p>
                </div>
                <button
                  onClick={() => void acceptInvite()}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                >
                  Join workspace
                </button>
              </section>
            )}
            <div
              className={`grid gap-5 ${managementRoute ? "" : "lg:grid-cols-[280px_minmax(0,1fr)]"}`}
            >
              <aside className={managementRoute ? "hidden" : "space-y-4"}>
                <form
                  onSubmit={(event) => void createWorkspace(event)}
                  className="rounded-2xl border border-border bg-card p-4"
                >
                  <h2 className="text-sm font-semibold">Create a workspace</h2>
                  <label
                    htmlFor="team-workspace-name"
                    className="mt-3 block text-xs text-muted-foreground"
                  >
                    Workspace name
                  </label>
                  <input
                    id="team-workspace-name"
                    value={workspaceName}
                    onChange={(event) => setWorkspaceName(event.target.value)}
                    maxLength={80}
                    placeholder="e.g. Product Engineering"
                    className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                  <button
                    disabled={!workspaceName.trim()}
                    className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    <Plus className="size-4" /> Create workspace
                  </button>
                </form>
                <div className="rounded-2xl border border-border bg-card p-3">
                  <h2 className="px-2 py-1 text-sm font-semibold">Your workspaces</h2>
                  {workspaces.length ? (
                    workspaces.map((workspace) => (
                      <div key={workspace.id} className="mt-1 rounded-lg border border-border">
                        <Link
                          to="/team/$workspaceId"
                          params={{ workspaceId: workspace.id }}
                          search={{ workspaceId: undefined }}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm text-foreground hover:bg-background"
                        >
                          <span className="truncate">{workspace.name}</span>
                          <span className="text-[10px] tracking-wide text-muted-foreground">
                            {TEAM_ROLE_LABELS[workspace.role]}
                          </span>
                        </Link>
                        <Link
                          to="/team"
                          search={{ workspaceId: workspace.id }}
                          className="block border-t border-border px-3 py-2 text-[11px] text-muted-foreground hover:text-primary"
                        >
                          Manage repositories and members
                        </Link>
                      </div>
                    ))
                  ) : (
                    <p className="px-2 py-3 text-xs leading-relaxed text-muted-foreground">
                      No workspace yet. Create one or accept a teammate invite.
                    </p>
                  )}
                </div>
              </aside>

              <div className="min-w-0 space-y-5">
                {active ? (
                  <>
                    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-muted-foreground">Workspace</p>
                          <h2 className="mt-1 text-xl font-semibold">{active.name}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {members.length} {members.length === 1 ? "member" : "members"} ·{" "}
                            {sharedRepos.length} / 1000 repositories
                          </p>
                        </div>
                        {managementRoute && (
                          <Link
                            to="/team/$workspaceId"
                            params={{ workspaceId: active.id }}
                            search={{ workspaceId: undefined }}
                            className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                          >
                            Open company dashboard
                          </Link>
                        )}
                        {active.role === "owner" && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              onClick={() => void createInvite()}
                              className="rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium hover:border-primary/40"
                            >
                              Invite teammates
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteWorkspace()}
                              disabled={deletingWorkspace}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/30 px-3 py-2 text-sm font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50"
                            >
                              <Trash2 className="size-3.5" />
                              {deletingWorkspace ? "Removing…" : "Remove workspace"}
                            </button>
                          </div>
                        )}
                      </div>
                      {inviteUrl && (
                        <div className="mt-4 flex flex-col gap-2">
                          <div className="flex gap-2">
                            <input
                              aria-label="Workspace invite link"
                              readOnly
                              value={inviteUrl}
                              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                            />
                            <button
                              onClick={() => void copyInvite()}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs"
                            >
                              <Copy className="size-3.5" /> Copy
                            </button>
                          </div>
                          <a
                            href={inviteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium hover:bg-primary/5"
                          >
                            <ExternalLink className="size-3.5" /> Open invite link
                          </a>
                        </div>
                      )}
                      <div className="mt-4 flex flex-wrap gap-2">
                        {members.map((member) => (
                          <div
                            key={member.github_user_id}
                            className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs"
                          >
                            <span className="font-medium">@{member.github_login}</span>
                            <span className="text-muted-foreground">
                              {TEAM_ROLE_LABELS[member.role]}
                            </span>
                            {member.team_name && (
                              <span className="text-muted-foreground">· {member.team_name}</span>
                            )}
                            {member.technical_lead && (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                                technical lead
                              </span>
                            )}
                            {active.role === "owner" && member.role !== "owner" && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingMember(
                                    editingMember === member.github_user_id
                                      ? null
                                      : member.github_user_id,
                                  )
                                }
                                className="text-primary hover:underline"
                              >
                                {editingMember === member.github_user_id ? "Close" : "Assign role"}
                              </button>
                            )}
                            {editingMember === member.github_user_id && active.role === "owner" && (
                              <div className="flex w-full flex-wrap items-center gap-2 pt-1">
                                <label
                                  className="sr-only"
                                  htmlFor={`role-${member.github_user_id}`}
                                >
                                  Role for @{member.github_login}
                                </label>
                                <select
                                  id={`role-${member.github_user_id}`}
                                  defaultValue={member.role}
                                  disabled={memberSaving === member.github_user_id}
                                  onChange={(event) =>
                                    void updateMember(member, {
                                      role: event.target.value as TeamRole,
                                    })
                                  }
                                  className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
                                >
                                  {TEAM_ROLES.filter((role) => role !== "owner").map((role) => (
                                    <option key={role} value={role}>
                                      {TEAM_ROLE_LABELS[role]}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={memberSaving === member.github_user_id}
                                  onClick={() =>
                                    void updateMember(member, {
                                      technical_lead: !member.technical_lead,
                                    })
                                  }
                                  className={`rounded-md border px-2 py-1.5 ${member.technical_lead ? "border-primary/40 text-primary" : "border-border text-muted-foreground"}`}
                                >
                                  {member.technical_lead
                                    ? "Remove technical lead"
                                    : "Mark technical lead"}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-[10px] font-medium tracking-normal text-primary">
                              Assigned workspace role
                            </p>
                            <p className="mt-1 text-sm font-semibold">
                              {TEAM_ROLE_LABELS[active.role]}
                            </p>
                            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                              {TEAM_ROLE_FOCUS[active.role]}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-[10px] text-muted-foreground">
                            {Object.entries(activeCapabilities)
                              .filter(([, enabled]) => enabled)
                              .map(([capability]) => (
                                <span
                                  key={capability}
                                  className="rounded-full border border-border bg-background px-2 py-1"
                                >
                                  {capability
                                    .replace(/^can/, "")
                                    .replace(/[A-Z]/g, (letter) => ` ${letter}`)
                                    .trim()}
                                </span>
                              ))}
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-primary/10 pt-3">
                          {TEAM_ROLE_ACTIONS[active.role].map((action) => (
                            <span
                              key={action}
                              className="rounded-full border border-primary/20 bg-background px-2.5 py-1 text-[11px] text-foreground"
                            >
                              {action}
                            </span>
                          ))}
                        </div>
                        <p className="mt-3 text-[11px] text-muted-foreground">
                          Dashboard tools: Graph · Issues · Co Work
                          {activeCapabilities.canUseVirtualCoding
                            ? " · Virtual Coding"
                            : " · Virtual Coding restricted for this role"}
                        </p>
                      </div>
                    </section>

                    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
                      <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                          <h2 className="text-base font-semibold">Repositories</h2>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            Choose repositories your GitHub account can read. Adding one shares its
                            saved analysis with workspace members.
                          </p>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {sharedRepos.length} / 1000 added
                        </span>
                      </div>
                      {githubManageUrl && (
                        <a
                          href={githubManageUrl}
                          className="border-primary/30 text-primary hover:bg-primary/10 mt-3 inline-flex rounded-lg border px-3 py-2 text-xs font-semibold"
                        >
                          Choose or update repositories on GitHub
                        </a>
                      )}
                      {loadingRepos ? (
                        <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                          <LoaderCircle className="size-4 animate-spin" /> Loading repositories…
                        </div>
                      ) : (
                        <>
                          {actualCapabilities?.canManageRepositories &&
                            activeCapabilities.canManageRepositories && (
                              <div className="mt-4 flex flex-wrap gap-2">
                                <label className="relative min-w-[200px] flex-1">
                                  <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                                  <input
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                    placeholder="Search repositories you can access"
                                    className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
                                  />
                                </label>
                                <button
                                  onClick={selectVisible}
                                  disabled={
                                    !visibleRepos.length ||
                                    sharing ||
                                    selectedRepos.size >= remainingSlots
                                  }
                                  className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground disabled:opacity-50"
                                >
                                  Select visible
                                </button>
                              </div>
                            )}
                          {actualCapabilities?.canManageRepositories &&
                            activeCapabilities.canManageRepositories && (
                              <div className="mt-3 max-h-64 overflow-y-auto rounded-xl border border-border">
                                {visibleRepos.length ? (
                                  visibleRepos.map((repo) => (
                                    <label
                                      key={repo.id}
                                      className="flex cursor-pointer items-center gap-3 border-b border-border/70 px-3 py-2.5 last:border-0 hover:bg-background/70"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={selectedRepos.has(repo.full_name)}
                                        disabled={
                                          sharing ||
                                          (!selectedRepos.has(repo.full_name) &&
                                            selectedRepos.size >= remainingSlots)
                                        }
                                        onChange={() => toggleRepository(repo.full_name)}
                                        className="accent-primary"
                                      />
                                      <span className="min-w-0 flex-1 truncate text-sm">
                                        {repo.full_name}
                                      </span>
                                      {repo.private && (
                                        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                                          Private
                                        </span>
                                      )}
                                    </label>
                                  ))
                                ) : (
                                  <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                                    No additional repositories match.
                                  </p>
                                )}
                              </div>
                            )}
                          {actualCapabilities?.canManageRepositories &&
                            activeCapabilities.canManageRepositories &&
                            filteredRepos.length > visibleRepos.length && (
                              <p className="mt-2 text-[11px] text-muted-foreground">
                                Showing the first 100 matches. Search to narrow the list.
                              </p>
                            )}
                          {actualCapabilities?.canManageRepositories &&
                            activeCapabilities.canManageRepositories && (
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                                <p className="text-xs text-muted-foreground">
                                  {selectedRepos.size} selected
                                </p>
                                <button
                                  onClick={() => void shareSelected()}
                                  disabled={
                                    !selectedRepos.size || sharing || sharedRepos.length >= 1000
                                  }
                                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                                >
                                  {sharing ? (
                                    <>
                                      <LoaderCircle className="size-4 animate-spin" /> Sharing…
                                    </>
                                  ) : (
                                    <>
                                      <Check className="size-4" /> Share selected
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          {sharing && (
                            <p className="mt-2 text-xs text-muted-foreground">
                              {shareProgress}. You can keep this page open while Nykst analyzes each
                              repository.
                            </p>
                          )}
                        </>
                      )}
                      {(!actualCapabilities?.canManageRepositories ||
                        !activeCapabilities.canManageRepositories) && (
                        <p className="mt-4 rounded-xl border border-border bg-background/50 px-3 py-2.5 text-xs text-muted-foreground">
                          Repository sharing is managed by the workspace owner, engineering manager,
                          or team lead. You can still open the shared system model, Issues, and Co
                          Work views.
                        </p>
                      )}
                      {sharedRepos.length > 0 && (
                        <div className="mt-5 border-t border-border pt-4">
                          <h3 className="text-sm font-medium">In this workspace</h3>
                          <ul className="mt-2 divide-y divide-border/70">
                            {sharedRepos.map((repo) => (
                              <li
                                key={repo.repository_full_name}
                                className="flex items-center justify-between gap-3 py-2.5"
                              >
                                <div className="min-w-0">
                                  <p className="truncate text-sm">{repo.repository_full_name}</p>
                                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                                    Shared by @{repo.contributor_github_login}
                                    {repo.ingestion_id ? " · analyzed" : " · analysis unavailable"}
                                  </p>
                                </div>
                                {(actualCapabilities?.canManageRepositories ||
                                  repo.contributor_github_user_id === user?.id) && (
                                  <button
                                    onClick={() => void removeRepository(repo.repository_full_name)}
                                    disabled={sharing}
                                    className="shrink-0 text-xs text-muted-foreground hover:text-destructive"
                                  >
                                    Remove
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  </>
                ) : (
                  <section className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-border bg-card/30 p-8 text-center">
                    <div>
                      <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
                        <GitBranch className="size-5" />
                      </div>
                      <h2 className="mt-4 text-base font-semibold">
                        {managementRoute ? "Workspace not selected" : "Start with a workspace"}
                      </h2>
                      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
                        {managementRoute
                          ? "Choose a workspace that is available to your GitHub account, or return to the workspace list."
                          : "Create a workspace or accept an invitation. Once ready, open its company dashboard to explore shared repositories and tools."}
                      </p>
                      {managementRoute && (
                        <Link
                          to="/team"
                          search={{ workspaceId: undefined }}
                          className="mt-4 inline-flex rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
                        >
                          All workspaces
                        </Link>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

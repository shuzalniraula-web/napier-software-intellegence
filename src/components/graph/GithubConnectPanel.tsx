import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ConnectionProgress } from "@/components/graph/ConnectionProgress";
import { mapRepositoryInBrowser } from "@/lib/browser-ingest";
import { track } from "@/lib/analytics";
import {
  forgetGithubConnection,
  rememberGithubConnected,
} from "@/lib/github-connection";

type Organization = { id: number; login: string; avatar_url?: string };
type Repository = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  description?: string | null;
  owner: { login: string };
};

type Props = { connected: boolean; onConnect: () => void };
const PERSONAL = "__personal__";

export function GithubConnectPanel({ connected, onConnect }: Props) {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [allRepositories, setAllRepositories] = useState<Repository[]>([]);
  const [workspace, setWorkspace] = useState("");
  const [repository, setRepository] = useState("");
  const [loading, setLoading] = useState(false);
  const [mapping, setMapping] = useState(false);
  const [mappingComplete, setMappingComplete] = useState(false);
  const [message, setMessage] = useState("");
  // Set when access is granted per repository (GitHub App); links to GitHub's picker.
  const [manageUrl, setManageUrl] = useState<string | null>(null);
  const [perRepository, setPerRepository] = useState(false);
  const [token, setToken] = useState("");
  const [tokenConnecting, setTokenConnecting] = useState(false);
  const [tokenError, setTokenError] = useState("");

  useEffect(() => {
    if (!connected) return;
    setLoading(true);
    setWorkspace(PERSONAL);
    setRepository("");
    Promise.allSettled([
      fetch("/api/integrations/github/organizations").then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load organizations.");
        return data.organizations as Organization[];
      }),
      fetch("/api/integrations/github/all-repositories").then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load accessible repositories.");
        return {
          repositories: data.repositories as Repository[],
          manageUrl: typeof data.manageUrl === "string" ? (data.manageUrl as string) : null,
          perRepository: data.perRepository === true,
        };
      }),
      fetch("/api/integrations/github/personal-repositories").then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load personal repositories.");
        return data.repositories as Repository[];
      }),
    ]).then(([organizationsResult, repositoriesResult, personalResult]) => {
      if (organizationsResult.status === "fulfilled") setOrganizations(organizationsResult.value);

      const accessible =
        repositoriesResult.status === "fulfilled" ? repositoriesResult.value.repositories : [];
      const grantUrl =
        repositoriesResult.status === "fulfilled" ? repositoriesResult.value.manageUrl : null;
      setManageUrl(grantUrl);
      const perRepo =
        repositoriesResult.status === "fulfilled" && repositoriesResult.value.perRepository;
      setPerRepository(perRepo);
      const personal = personalResult.status === "fulfilled" ? personalResult.value : [];
      const merged = [
        ...new Map([...accessible, ...personal].map((item) => [item.id, item])).values(),
      ];

      setAllRepositories(merged);
      setRepositories(merged);
      if (!merged.length && perRepo) {
        setMessage(
          grantUrl
            ? "Nykst can't see any repositories yet. Choose which ones it may read on GitHub."
            : "Nykst can't see any repositories yet. Install the Nykst GitHub App on the repositories you want to map, then reload.",
        );
      } else if (!merged.length) {
        const reason =
          personalResult.status === "rejected" && personalResult.reason instanceof Error
            ? personalResult.reason.message
            : repositoriesResult.status === "rejected" && repositoriesResult.reason instanceof Error
              ? repositoriesResult.reason.message
              : "No accessible repositories were returned.";
        setMessage(`${reason} Choose repositories on GitHub or add more access, then try again.`);
      }
      setLoading(false);
    });
  }, [connected]);

  async function chooseWorkspace(value: string) {
    setWorkspace(value);
    setRepository("");
    setRepositories([]);
    setMessage("");
    if (!value) return;
    if (value === PERSONAL) {
      setRepositories(allRepositories);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(
        `/api/integrations/github/repositories?org=${encodeURIComponent(value)}`,
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setRepositories(data.repositories);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load repositories.");
    } finally {
      setLoading(false);
    }
  }

  async function ingest() {
    const selected = repositories.find((item) => item.full_name === repository);
    if (!selected) return;
    setLoading(true);
    setMapping(true);
    setMappingComplete(false);
    setMessage("");
    try {
      const data = await mapRepositoryInBrowser(
        selected.owner.login,
        selected.name,
        (stage) => {
          if (stage === "extract") setMessage("Reading repository archive in your browser…");
          else if (stage === "analyze") setMessage("Analyzing source and dependencies in your browser…");
        },
      );
      localStorage.setItem("nykst.org", workspace === PERSONAL ? selected.owner.login : workspace);
      localStorage.setItem("nykst.provider", "github");
      localStorage.setItem("nykst.repository", selected.full_name);
      track("repo_loaded", { repo: selected.full_name, source: "single" });
      setMappingComplete(true);
      const summary = (data.summary ?? {}) as {
        file_count?: number;
        commit_count?: number;
        pull_request_count?: number;
        issue_count?: number;
        contributor_count?: number;
      };
      setMessage(
        `System map foundation ready: ${summary.file_count ?? 0} files, ${summary.commit_count ?? 0} commits, ${summary.pull_request_count ?? 0} pull requests, ${summary.issue_count ?? 0} issues, and ${summary.contributor_count ?? 0} contributors indexed.`,
      );
    } catch (error) {
      setMapping(false);
      setMessage(error instanceof Error ? error.message : "Repository ingestion failed.");
    } finally {
      setLoading(false);
    }
  }

  function finishMapping() {
    window.location.assign("/graph");
  }

  async function connectWithToken() {
    if (!token.trim()) return;
    setTokenConnecting(true);
    setTokenError("");
    try {
      const response = await fetch("/api/integrations/github/token-connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not connect with that token.");
      rememberGithubConnected();
      window.location.reload();
    } catch (cause) {
      setTokenError(cause instanceof Error ? cause.message : "Could not connect with that token.");
    } finally {
      setTokenConnecting(false);
    }
  }

  async function disconnect() {
    try {
      await fetch("/api/integrations/github/disconnect", { method: "POST" });
    } finally {
      forgetGithubConnection();
      window.location.assign("/");
    }
  }

  if (!connected)
    return (
      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={onConnect}
            className="bg-primary text-primary-foreground hover:bg-primary-glow rounded-xl px-5 py-3 text-sm font-semibold"
          >
            Connect GitHub
          </button>
          <Link
            to="/team"
            search={{ workspaceId: undefined }}
            className="border-border bg-card hover:bg-surface-2 rounded-xl border px-5 py-3 text-sm font-semibold transition-colors"
          >
            Set up a Team Workspace
          </Link>
        </div>
        <div className="border-border bg-card/60 max-w-xl space-y-2 rounded-xl border p-3">
          <p className="text-xs font-medium">Or connect with a GitHub token</p>
          <p className="text-muted-foreground text-[10px]">
            Use a personal access token with <code>repo</code>, <code>read:org</code> and{" "}
            <code>read:user</code>. Stored only in a Secure cookie.
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="ghp_…"
              className="border-border bg-background min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => void connectWithToken()}
              disabled={tokenConnecting || !token.trim()}
              className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50"
            >
              {tokenConnecting ? "Connecting…" : "Connect token"}
            </button>
          </div>
          {tokenError && <p className="text-destructive text-[10px]">{tokenError}</p>}
        </div>
      </div>
    );

  return (
    <>
      {mapping && (
        <ConnectionProgress
          provider="GitHub"
          org={repository || workspace || "your repository"}
          complete={mappingComplete}
          onDone={finishMapping}
        />
      )}
      <div className="mt-6 space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
        <p className="text-sm font-medium text-primary">GitHub connected</p>
        <p className="text-muted-foreground text-xs">
          {perRepository
            ? "Nykst reads only the repositories you grant it, and never writes to them."
            : "Choose your personal account or any organization you can access. Private repositories are supported."}
        </p>
        <select
          value={workspace}
          onChange={(event) => void chooseWorkspace(event.target.value)}
          className="border-border bg-surface w-full rounded-lg border px-3 py-2 text-sm"
        >
          <option value="">Select account or organization</option>
          <option value={PERSONAL}>My repositories & accessible repositories</option>
          {organizations.map((item) => (
            <option key={item.id} value={item.login}>
              Organization: {item.login}
            </option>
          ))}
        </select>
        <select
          value={repository}
          onChange={(event) => setRepository(event.target.value)}
          disabled={!workspace || loading}
          className="border-border bg-surface w-full rounded-lg border px-3 py-2 text-sm"
        >
          <option value="">
            {loading
              ? "Loading repositories…"
              : repositories.length
                ? "Select repository"
                : "No repositories found"}
          </option>
          {repositories.map((item) => (
            <option key={item.id} value={item.full_name}>
              {item.full_name}
              {item.private ? " (private)" : ""}
            </option>
          ))}
        </select>
        <button
          onClick={() => void ingest()}
          disabled={!repository || loading}
          className="bg-primary text-primary-foreground disabled:opacity-50 w-full rounded-lg px-4 py-2.5 text-sm font-semibold"
        >
          {loading ? "Mapping your system…" : "Start mapping my system"}
        </button>
        {message && <p className="text-muted-foreground text-xs leading-relaxed">{message}</p>}
        {manageUrl && (
          <a
            href={manageUrl}
            className="border-primary/30 text-primary hover:bg-primary/10 block rounded-lg border px-4 py-2 text-center text-xs font-semibold"
          >
            {allRepositories.length
              ? "Add or remove repositories on GitHub"
              : "Choose repositories on GitHub"}
          </a>
        )}
        <button
          type="button"
          onClick={() => void disconnect()}
          className="text-muted-foreground hover:text-destructive w-full py-1 text-center text-[10px]"
        >
          Disconnect GitHub
        </button>
      </div>
      <Link
        to="/team"
        search={{ workspaceId: undefined }}
        className="mt-3 block rounded-xl border border-border px-4 py-3 text-center text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
      >
        Need multiple repositories or contributors? Create or join a Team Workspace
      </Link>
    </>
  );
}

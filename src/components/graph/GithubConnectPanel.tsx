import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ConnectionProgress } from "@/components/graph/ConnectionProgress";
import { mapRepositoryInBrowser } from "@/lib/browser-ingest";
import { track } from "@/lib/analytics";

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
        setMessage(`${reason} Reconnect GitHub and approve repository access, then try again.`);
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

  if (!connected)
    return (
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <section className="flex flex-col justify-between rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div>
            <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-primary">
              Single repository
            </p>
            <h3 className="mt-1.5 text-sm font-semibold">Map one repository</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              Keep the original Nykst flow: connect GitHub, choose one repository and explore its
              graph.
            </p>
          </div>
          <button
            onClick={onConnect}
            className="mt-5 w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 transition-colors hover:bg-primary-glow"
          >
            Connect GitHub securely
          </button>
        </section>
        <section className="flex flex-col justify-between rounded-xl border border-border bg-surface/70 p-4">
          <div>
            <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Shared company workspace
            </p>
            <h3 className="mt-1.5 text-sm font-semibold">Bring the team together</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              Share company workspace
            </p>
          </div>
          <Link
            to="/team"
            search={{ workspaceId: undefined }}
            className="mt-5 block w-full rounded-xl border border-border bg-card px-4 py-3 text-center text-sm font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-surface-2"
          >
            Set up a Team Workspace
          </Link>
        </section>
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

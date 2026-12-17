import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { NativeWorkspace } from "@/components/claude-connect/NativeWorkspace";
import { NativeCursorWorkspace } from "@/components/cursor-connect/NativeCursorWorkspace";

/**
 * Native coding agent inside the team workspace, scoped to ONE repo:
 * pick a repository, pick Claude or Cursor, log in with your own
 * subscription (the official CLI runs in your private per-user
 * workspace on the sandbox machine), and work there. Your login never
 * touches teammates' workspaces, and the browser never holds keys.
 */

type AgentKind = "claude" | "cursor";

export function WorkspaceNativeAgent({ repositories }: { repositories: string[] }) {
  const [selectedRepo, setSelectedRepo] = useState<string>(repositories[0] ?? "");
  const [openAgent, setOpenAgent] = useState<AgentKind | null>(null);

  useEffect(() => {
    if (!selectedRepo || !repositories.includes(selectedRepo)) {
      setSelectedRepo(repositories[0] ?? "");
    }
  }, [repositories, selectedRepo]);

  if (openAgent && selectedRepo) {
    return (
      <div className="animate-rise mb-8">
        {openAgent === "claude" ? (
          <NativeWorkspace repositoryFullName={selectedRepo} onClose={() => setOpenAgent(null)} />
        ) : (
          <NativeCursorWorkspace
            repositoryFullName={selectedRepo}
            onClose={() => setOpenAgent(null)}
          />
        )}
      </div>
    );
  }

  return (
    <section className="mb-8 space-y-4">
      <div>
        <h3 className="text-xl font-semibold tracking-tight">Native agent in one repo</h3>
        <p className="text-muted-foreground mt-1 max-w-xl text-[13px] leading-relaxed">
          Log in with your own Claude or Cursor subscription and work in a single repository. Your
          login stays in your private workspace on the sandbox machine — teammates never see it, and
          Napier never sees your keys.
        </p>
      </div>

      {repositories.length === 0 ? (
        <div className="border-border bg-card rounded-2xl border border-dashed p-5">
          <p className="text-sm font-medium">No repository to work in yet.</p>
          <p className="text-muted-foreground mt-1 max-w-md text-xs leading-relaxed">
            Connect a GitHub repository (or install the GitHub App) and it appears here as a
            single-repo native workspace.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5" aria-label="Repository">
            {repositories.map((repository) => (
              <button
                key={repository}
                type="button"
                aria-pressed={selectedRepo === repository}
                onClick={() => setSelectedRepo(repository)}
                className={`max-w-full truncate rounded-full border px-3 py-1.5 font-mono text-[11px] transition-colors ${
                  selectedRepo === repository
                    ? "border-foreground bg-foreground text-background font-medium"
                    : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                }`}
              >
                {repository}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                id: "claude" as const,
                title: "Claude Code",
                detail: "Your Claude subscription, official CLI in an isolated workspace.",
                dot: "bg-amber-400",
              },
              {
                id: "cursor" as const,
                title: "Cursor",
                detail: "Your Cursor subscription via the official cursor-agent CLI.",
                dot: "bg-sky-400",
              },
            ].map((agent) => (
              <button
                key={agent.id}
                type="button"
                disabled={!selectedRepo}
                onClick={() => setOpenAgent(agent.id)}
                className="group border-border bg-card hover:border-primary/40 block w-full rounded-2xl border p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-50"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                    <span aria-hidden="true" className={`size-1.5 rounded-full ${agent.dot}`} />
                    Native agent
                  </span>
                  <ArrowUpRight className="text-primary size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
                <span className="mt-2.5 block text-base leading-snug font-semibold">
                  {agent.title}
                </span>
                <span className="text-muted-foreground mt-1 block text-[12px] leading-relaxed">
                  {agent.detail}
                </span>
                <span className="text-primary mt-3 block text-[11px] font-medium">
                  Open {selectedRepo} workspace
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

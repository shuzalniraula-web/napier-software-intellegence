import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Sparkles, Shield, Globe, Users, BarChart3 } from "lucide-react";
import {
  CoworkRequestError,
  fetchKeyStatus,
  openApiSettings,
  runCoworkRequest,
  type CoworkStreamEvent,
  type KeyStatus,
} from "@/lib/ai-client";
import { DEFAULT_COWORK_AGENTS } from "@/lib/cowork";
import type { TeamPerspective } from "@/lib/team-perspectives";
import { ArtifactStage } from "@/components/graph/ArtifactStage";
import { buildAgentWorkArtifact, plainEnglish, type AgentWorkArtifact } from "@/lib/agent-work";
import { readJsonSafe } from "@/lib/safe-json";
import { NativeAgentRoom, type AgentId } from "@/components/team/WorkspaceNativeAgent";

/**
 * Magic Co Work: Clean, minimal, magical AI collaboration.
 * One prompt, multiple agents, shared context - all in one view.
 */

type WorkspaceRepo = {
  repository_full_name: string;
  contributor_github_login: string;
  ingestion_id: string | null;
};
type AgentRun = {
  status: "queued" | "running" | "complete" | "error";
  name?: string | undefined;
  answer?: string | undefined;
  plainAnswer?: string | undefined;
  work?: AgentWorkArtifact | undefined;
  error?: string;
};

const AGENT_PILLS: Array<{ id: AgentId; label: string; icon: string; color: string }> = [
  { id: "claude", label: "Claude", icon: "🧠", color: "from-pink-500 to-rose-500" },
  { id: "codex", label: "Codex", icon: "⚡", color: "from-cyan-500 to-blue-500" },
  { id: "cursor", label: "Cursor", icon: "🎯", color: "from-violet-500 to-fuchsia-500" },
  { id: "gemini", label: "Gemini", icon: "✨", color: "from-teal-500 to-emerald-500" },
  { id: "qwen", label: "Qwen", icon: "🔮", color: "from-orange-500 to-amber-500" },
  { id: "opencode", label: "OpenCode", icon: "🛠️", color: "from-indigo-500 to-purple-500" },
];

function shortRepo(name: string) {
  return name.includes("/") ? (name.split("/").slice(1).join("/") ?? name) : name;
}

export function WorkspaceCowork({
  workspaceId,
  repositories,
  perspective,
  initialTask,
}: {
  workspaceId: string;
  repositories: WorkspaceRepo[];
  perspective: TeamPerspective;
  initialTask?: string;
}) {
  const repoNames = repositories.map((repo) => repo.repository_full_name).sort();
  const [repo, setRepo] = useState(repoNames[0] ?? "");
  const [repoOpen, setRepoOpen] = useState(false);
  const [task, setTask] = useState(initialTask ?? "");
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [running, setRunning] = useState(false);
  const [agentRuns, setAgentRuns] = useState<Record<string, AgentRun>>({});
  const [synthesis, setSynthesis] = useState("");
  const [error, setError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
  const [activeAgent, setActiveAgent] = useState<AgentId | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!repo || !repoNames.includes(repo)) setRepo(repoNames[0] ?? "");
  }, [repoNames, repo]);

  useEffect(() => {
    let live = true;
    void fetchKeyStatus()
      .then((status) => {
        if (live) setKeyStatus(status);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  async function run() {
    if (!repo || !task.trim() || running) return;
    setRunning(true);
    setError("");
    setSynthesis("");
    setSourceCount(0);
    setAgentRuns(
      Object.fromEntries(DEFAULT_COWORK_AGENTS.map((p) => [p.id, { status: "queued" }])),
    );
    const controller = new AbortController();
    abortRef.current = controller;

    if (!keyStatus?.configured) {
      try {
        const response = await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/cowork-offline`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              workspaceId,
              repositoryNames: [repo],
              question: task,
              agents: DEFAULT_COWORK_AGENTS,
            }),
          },
        );
        const data = (await response.json()) as {
          error?: string;
          pillarContexts?: Record<string, string>;
          sourcePaths?: string[];
          repositories?: string[];
        };
        if (!response.ok) throw new Error(data.error ?? "Could not load evidence.");
        const pillarContexts = data.pillarContexts ?? {};
        const reports = DEFAULT_COWORK_AGENTS.map((profile) => {
          const answer = [
            `${profile.name} reviewed ${repo}. No AI provider is connected, so this report contains only what the connected evidence proves.`,
            `Task: ${profile.task}`,
            "",
            ...profile.pillars.map((pillar) => {
              const label = pillar.replaceAll("_", " ");
              return `${label}: ${pillarContexts[pillar] ?? "No evidence is available for this area."}`;
            }),
          ].join("\n");
          return {
            profile,
            answer,
            plainAnswer: plainEnglish(answer, 1800),
            work: buildAgentWorkArtifact({
              agentId: profile.id,
              agentName: profile.name,
              pillars: profile.pillars,
              answer,
              pillarContexts,
              sourcePaths: data.sourcePaths ?? [],
              repository: data.repositories?.[0] ?? repo,
            }),
          };
        });
        setAgentRuns(
          Object.fromEntries(
            reports.map((report) => [
              report.profile.id,
              {
                status: "complete" as const,
                name: report.profile.name,
                answer: report.answer,
                plainAnswer: report.plainAnswer,
                work: report.work,
              },
            ]),
          ),
        );
        setSynthesis(
          `Offline coordination complete: ${reports.length} report(s) from connected evidence. No model was used.`,
        );
        setSourceCount((data.sourcePaths ?? []).length);
        abortRef.current = null;
        setRunning(false);
        return;
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "Could not load evidence.");
        abortRef.current = null;
        setRunning(false);
        return;
      }
    }

    try {
      await runCoworkRequest(
        {
          workspaceId,
          repositoryNames: [repo],
          question: task,
          agents: DEFAULT_COWORK_AGENTS,
          mode: "economy",
          perspectiveId: perspective.id,
        },
        (event: CoworkStreamEvent) => {
          if (event.type === "agent_started" && typeof event.id === "string")
            setAgentRuns((current) => ({
              ...current,
              [event.id as string]: { status: "running" },
            }));
          if (event.type === "agent_result" && typeof event.id === "string") {
            const answer = String(event.answer ?? "");
            setAgentRuns((current) => ({
              ...current,
              [event.id as string]: event.ok
                ? {
                    status: "complete",
                    name: typeof event["name"] === "string" ? event["name"] : undefined,
                    answer,
                    plainAnswer:
                      typeof event["plainAnswer"] === "string" ? event["plainAnswer"] : undefined,
                    work: event["work"] as AgentWorkArtifact | undefined,
                  }
                : { status: "error", error: String(event.error ?? "Agent could not complete.") },
            }));
          }
          if (event.type === "synthesis_result" && event.ok)
            setSynthesis(String(event.answer ?? ""));
          if (event.type === "source_evidence_ready")
            setSourceCount(Array.isArray(event.files) ? event.files.length : 0);
          if (event.type === "run_error" || event.type === "run_history_error")
            setError(String(event.error ?? "Co Work could not complete this run."));
        },
        controller.signal,
        "/api/ai/team-cowork",
      );
    } catch (cause) {
      if (cause instanceof CoworkRequestError && cause.needsKey) {
        setKeyStatus({ configured: false, provider: null, last4: null });
        setError(cause.message);
      } else if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Co Work could not start.");
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  const hasResult = Object.keys(agentRuns).length > 0 || Boolean(synthesis) || Boolean(error);

  if (activeAgent && repo) {
    return (
      <div className="animate-rise mx-auto max-w-3xl py-2">
        <NativeAgentRoom
          agent={activeAgent}
          repositoryFullName={repo}
          onBack={() => setActiveAgent(null)}
        />
      </div>
    );
  }

  return (
    <div className="animate-rise mx-auto max-w-3xl space-y-6 py-2">
      <div>
        <h2 className="text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">Co Work</h2>
        <p className="text-muted-foreground mt-2 text-sm sm:text-base">
          One repository. One question. Everything you need on one page.
        </p>
      </div>

      <div className="border-border focus-within:border-primary/40 rounded-2xl border p-4 transition-colors sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground mr-1 text-[11px] font-medium tracking-wide uppercase">
            Agent
          </span>
          {AGENT_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setActiveAgent(pill.id)}
              disabled={!repo}
              className="border-border text-muted-foreground hover:border-primary/40 hover:text-foreground rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50"
            >
              {pill.label}
            </button>
          ))}
        </div>

        <textarea
          value={task}
          onChange={(event) => setTask(event.target.value)}
          maxLength={4000}
          rows={4}
          placeholder={`Ask anything about ${repo ? shortRepo(repo) : "your code"} — Napier reads ${perspective.name.toLowerCase()} signals and code to answer.`}
          aria-label="What should we look into?"
          className="mt-4 w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground/60"
        />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
          <div className="relative flex items-center gap-3">
            <button
              type="button"
              onClick={() => setRepoOpen((v) => !v)}
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-[12px] transition-colors"
            >
              <span className="text-muted-foreground/70">in</span>
              <span className="font-mono">{shortRepo(repo)}</span>
              <span className="text-[9px]">▾</span>
            </button>
            {repoOpen && (
              <div className="absolute top-full left-0 z-20 mt-2 max-h-56 w-64 overflow-y-auto rounded-xl border bg-card p-1.5 shadow-2xl">
                {repoNames.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => {
                      setRepo(name);
                      setRepoOpen(false);
                    }}
                    className={`block w-full truncate rounded-lg px-3 py-2 text-left font-mono text-[11px] ${
                      name === repo ? "bg-primary/10 text-primary" : "hover:bg-surface-2"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {!keyStatus?.configured && (
              <button
                onClick={openApiSettings}
                className="text-muted-foreground text-[11px] hover:underline"
              >
                add a key for model reasoning
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {running && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort("Stopped by the user.")}
                className="text-muted-foreground text-[12px] hover:underline"
              >
                Stop
              </button>
            )}
            <button
              type="button"
              onClick={() => void run()}
              disabled={running || !task.trim() || !repo}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
            >
              {running ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" /> Working…
                </>
              ) : (
                <>
                  <Sparkles className="size-4" /> Run
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {hasResult && (
        <div className="animate-rise space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Answer</h3>
            <span className="text-muted-foreground text-[11px]">
              {sourceCount} source file{sourceCount === 1 ? "" : "s"} checked
            </span>
          </div>
          {error && (
            <p role="status" className="text-[12px] leading-relaxed text-amber-300">
              {error}
            </p>
          )}
          <ArtifactStage
            agents={DEFAULT_COWORK_AGENTS.map((profile) => {
              const result = agentRuns[profile.id];
              return {
                id: profile.id,
                name: result?.name ?? profile.name,
                task: profile.task,
                status: result?.status ?? "queued",
                answer: result?.answer,
                plainAnswer: result?.plainAnswer,
                work: result?.work,
                error: result?.error,
              };
            })}
            question={task}
            onFollowUp={(next) => setTask(next)}
            teamWorkspaceId={workspaceId}
          />
          {synthesis && (
            <p className="text-muted-foreground text-[12px] leading-relaxed whitespace-pre-wrap">
              {synthesis}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
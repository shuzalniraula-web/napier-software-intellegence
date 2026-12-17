import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, CircleStop, LoaderCircle, Sparkles } from "lucide-react";
import {
  CoworkRequestError,
  fetchKeyStatus,
  openApiSettings,
  runCoworkRequest,
  type CoworkStreamEvent,
  type KeyStatus,
} from "@/lib/ai-client";
import { DEFAULT_COWORK_AGENTS, type CoworkAgentProfile } from "@/lib/cowork";
import type { TeamPerspective } from "@/lib/team-perspectives";
import { ArtifactStage } from "@/components/graph/ArtifactStage";
import { buildAgentWorkArtifact, plainEnglish, type AgentWorkArtifact } from "@/lib/agent-work";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";
import { WorkspaceNativeAgent } from "@/components/team/WorkspaceNativeAgent";

/**
 * Co Work, quietly: one repository, one question, one answer.
 *
 * The team-wide multi-repo reading, agent configuration and run
 * history still work — they are simply not on the first screen. One
 * click (the tab) is enough to get value; depth is one click away.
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
type RunSummary = {
  id: string;
  question: string;
  repository_names: string[];
  status: string;
  summary: string | null;
  created_by_github_login: string;
  created_at: string;
};
type SavedRun = RunSummary & { report: string | null; evidence: unknown };

async function readResponse<T>(response: Response): Promise<T> {
  const data = await readJsonSafe(response);
  if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
  if (data === null)
    throw new Error(
      `The server returned an unexpected response (HTTP ${response.status}). Try again.`,
    );
  return data as T;
}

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
  /** Prefilled from a handoff (e.g. a root-cause thread in Activity). */
  initialTask?: string;
}) {
  const repoNames = useMemo(
    () => repositories.map((repo) => repo.repository_full_name).sort(),
    [repositories],
  );
  const [repo, setRepo] = useState<string>(repoNames[0] ?? "");
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const [task, setTask] = useState(initialTask ?? "");
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [running, setRunning] = useState(false);
  const [agentRuns, setAgentRuns] = useState<Record<string, AgentRun>>({});
  const [synthesis, setSynthesis] = useState("");
  const [streamError, setStreamError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [savedRun, setSavedRun] = useState<SavedRun | null>(null);
  const [showNative, setShowNative] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [profiles, setProfiles] = useState<CoworkAgentProfile[]>(DEFAULT_COWORK_AGENTS);
  const [runMode, setRunMode] = useState<"economy" | "deep">("economy");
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

  const loadHistory = useCallback(async () => {
    try {
      const data = await readResponse<{ runs: RunSummary[] }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/cowork-runs`),
      );
      setHistory(data.runs);
    } catch {
      // History is additive; a failure never blocks a new run.
    }
  }, [workspaceId]);
  useEffect(() => {
    setSavedRun(null);
    void loadHistory();
  }, [loadHistory]);

  async function run() {
    if (!repo || !task.trim() || running) return;
    setRunning(true);
    setStreamError("");
    setSynthesis("");
    setSavedRun(null);
    setSourceCount(0);
    setAgentRuns(Object.fromEntries(profiles.map((profile) => [profile.id, { status: "queued" }])));
    const controller = new AbortController();
    abortRef.current = controller;

    if (!keyStatus?.configured) {
      // No provider key: the workspace's real evidence still speaks.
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
              agents: profiles,
            }),
          },
        );
        const data = (await response.json()) as {
          error?: string;
          pillarContexts?: Record<string, string>;
          sourcePaths?: string[];
          repositories?: string[];
        };
        if (!response.ok) throw new Error(data.error ?? "Offline Co Work could not load evidence.");
        const pillarContexts = data.pillarContexts ?? {};
        const reports = profiles.map((profile) => {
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
          setStreamError(
            cause instanceof Error ? cause.message : "Offline Co Work could not start.",
          );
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
          agents: profiles,
          mode: runMode,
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
            setStreamError(String(event.error ?? "Co Work could not complete this run."));
          if (event.type === "run_complete") void loadHistory();
        },
        controller.signal,
        "/api/ai/team-cowork",
      );
    } catch (cause) {
      if (cause instanceof CoworkRequestError && cause.needsKey) {
        setKeyStatus({ configured: false, provider: null, last4: null });
        setStreamError(cause.message);
      } else if (!controller.signal.aborted) {
        setStreamError(cause instanceof Error ? cause.message : "Co Work could not start.");
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  async function openRun(id: string) {
    try {
      const data = await readResponse<{ run: SavedRun }>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/cowork-runs?id=${encodeURIComponent(id)}`,
        ),
      );
      setSavedRun(data.run);
    } catch (cause) {
      setStreamError(cause instanceof Error ? cause.message : "Could not open the saved run.");
    }
  }

  const hasResults =
    Object.keys(agentRuns).length > 0 || Boolean(synthesis) || Boolean(streamError);

  return (
    <div className="animate-rise mx-auto max-w-3xl space-y-5 py-2">
      {/* The quiet header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
            Co Work
          </h2>
          <p className="text-muted-foreground mt-2 text-sm sm:text-base">
            One repository. One question. Everything you need on one page.
          </p>
        </div>
        {repositories.length > 0 && (
          <button
            type="button"
            onClick={() => setShowNative((v) => !v)}
            className="border-border hover:border-primary/40 mt-1 shrink-0 rounded-full border px-4 py-2 text-xs font-medium transition-colors"
          >
            {showNative ? "Hide coding agents" : "Open coding agents"}
          </button>
        )}
      </div>

      {showNative && repositories.length > 0 && <WorkspaceNativeAgent repositories={repoNames} />}

      {/* The one repository */}
      {repositories.length > 0 ? (
        <div className="relative">
          <button
            type="button"
            onClick={() => setRepoPickerOpen((v) => !v)}
            aria-expanded={repoPickerOpen}
            className="border-border bg-card hover:border-primary/40 flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-4 text-left transition-colors"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">
                Repository
              </span>
              <span className="truncate font-mono text-[13px] font-medium">{shortRepo(repo)}</span>
            </span>
            <ChevronDown
              className={`text-muted-foreground size-4 shrink-0 transition-transform ${repoPickerOpen ? "rotate-180" : ""}`}
            />
          </button>
          {repoPickerOpen && (
            <div className="border-border bg-card animate-rise absolute inset-x-0 top-full z-20 mt-2 max-h-64 overflow-y-auto rounded-2xl border p-2 shadow-2xl">
              {repoNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setRepo(name);
                    setRepoPickerOpen(false);
                  }}
                  className={`block w-full truncate rounded-xl px-3 py-2.5 text-left font-mono text-[12px] transition-colors ${
                    name === repo ? "bg-primary/10 text-primary" : "hover:bg-surface-2"
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="border-border bg-card rounded-2xl border border-dashed p-5">
          <p className="text-sm font-medium">No repository yet.</p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Connect a GitHub repository or install the GitHub App — Co Work reads only what you have
            connected.
          </p>
        </div>
      )}

      {/* The one question */}
      <div className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <label htmlFor="cowork-task" className="text-sm font-semibold">
          What should we look into?
        </label>
        <textarea
          id="cowork-task"
          value={task}
          onChange={(event) => setTask(event.target.value)}
          maxLength={4000}
          rows={3}
          placeholder={`Ask anything about ${repo ? shortRepo(repo) : "your code"} — Napier reads ${perspective.name.toLowerCase()} signals and code to answer.`}
          className="border-border bg-background focus-visible:border-primary/60 mt-3 w-full resize-y rounded-xl border px-4 py-3 text-sm leading-relaxed outline-none transition-colors"
        />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            {keyStatus?.configured ? (
              `Runs with your ${keyStatus.provider ?? "AI"} key.`
            ) : (
              <button onClick={openApiSettings} className="hover:underline">
                Runs on connected evidence — add a key for model reasoning.
              </button>
            )}
          </p>
          <div className="flex items-center gap-2">
            {running && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort("Stopped by the user.")}
                className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs transition-colors"
              >
                <CircleStop className="size-3.5" /> Stop
              </button>
            )}
            <button
              type="button"
              onClick={() => void run()}
              disabled={running || !task.trim() || !repo}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold transition-opacity disabled:opacity-50"
            >
              {running ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" /> Working…
                </>
              ) : (
                <>
                  <Sparkles className="size-4" /> Run Co Work
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Results, only when they exist */}
      {hasResults && (
        <section className="border-border bg-card animate-rise rounded-2xl border p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold tracking-tight">The answer</h3>
            <span className="text-muted-foreground text-[11px]">
              {sourceCount} source file{sourceCount === 1 ? "" : "s"} checked
            </span>
          </div>
          {streamError && (
            <p role="status" className="mt-3 text-[12px] leading-relaxed text-amber-300">
              {streamError}
            </p>
          )}
          <div className="mt-4">
            <ArtifactStage
              agents={profiles.map((profile) => {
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
          </div>
          {synthesis && (
            <div className="border-primary/20 bg-primary/5 mt-4 rounded-xl border p-4">
              <p className="text-xs font-semibold">Team summary</p>
              <p className="text-muted-foreground mt-2 text-xs leading-relaxed whitespace-pre-wrap">
                {synthesis}
              </p>
            </div>
          )}
        </section>
      )}

      {/* Depth, one click away */}
      <div className="border-border bg-card rounded-2xl border">
        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
        >
          <span className="text-[13px] font-medium">History &amp; settings</span>
          <ChevronDown
            className={`text-muted-foreground size-4 transition-transform ${showMore ? "rotate-180" : ""}`}
          />
        </button>
        {showMore && (
          <div className="border-border animate-rise space-y-4 border-t p-5">
            <div>
              <p className="text-xs font-semibold">Token mode</p>
              <div className="mt-2 inline-flex rounded-xl border border-border bg-background p-1 text-[11px]">
                {(
                  [
                    ["economy", "Economy · 1 batched call"],
                    ["deep", "Deep · one call per agent"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRunMode(id)}
                    aria-pressed={runMode === id}
                    className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                      runMode === id ? "bg-primary/15 text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
                {profiles.length} agent{profiles.length === 1 ? "" : "s"} configured. Focus: code
                analysis and architecture.
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold">Shared history</p>
                <button
                  type="button"
                  onClick={() => void loadHistory()}
                  className="text-primary text-[11px] hover:underline"
                >
                  Refresh
                </button>
              </div>
              {history.length ? (
                <div className="mt-2 space-y-1">
                  {history.slice(0, 8).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void openRun(item.id)}
                      className="hover:bg-surface-2 block w-full rounded-xl px-3 py-2.5 text-left transition-colors"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] font-medium">{item.question}</span>
                        <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-[9px]">
                          {item.status}
                        </span>
                        <span className="text-muted-foreground ml-auto text-[10px]">
                          @{item.created_by_github_login}
                        </span>
                      </span>
                      <span className="text-muted-foreground mt-1 block truncate text-[11px]">
                        {item.repository_names.join(", ")}
                        {item.summary ? ` · ${item.summary}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground mt-2 text-xs">No shared runs yet.</p>
              )}
              {savedRun && (
                <div className="mt-3 rounded-xl border border-border bg-background p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-semibold">
                      Saved run · @{savedRun.created_by_github_login}
                    </p>
                    <button
                      type="button"
                      onClick={() => setSavedRun(null)}
                      className="text-muted-foreground text-xs hover:underline"
                    >
                      Close
                    </button>
                  </div>
                  <pre className="text-muted-foreground mt-3 max-h-80 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed">
                    {savedRun.report || savedRun.summary || "No report was saved for this run."}
                  </pre>
                </div>
              )}
            </div>
            <p className="text-muted-foreground text-[10px] leading-relaxed">
              Only the member starting a run is billed by their provider. Agents read shared
              snapshots; source files are fetched only where that member&apos;s GitHub access
              allows. <ArrowRight className="inline size-3" />
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

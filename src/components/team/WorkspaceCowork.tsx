import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  CircleStop,
  ExternalLink,
  LoaderCircle,
  Plus,
  Settings2,
  UsersRound,
} from "lucide-react";
import {
  CoworkRequestError,
  fetchKeyStatus,
  openApiSettings,
  runCoworkRequest,
  type CoworkStreamEvent,
  type KeyStatus,
} from "@/lib/ai-client";
import {
  COWORK_PILLARS,
  DEFAULT_COWORK_AGENTS,
  normalizeCoworkProfiles,
  type CoworkAgentProfile,
  type CoworkPillarId,
} from "@/lib/cowork";
import type { TeamPerspective } from "@/lib/team-perspectives";
import { ArtifactStage } from "@/components/graph/ArtifactStage";
import { buildAgentWorkArtifact, plainEnglish, type AgentWorkArtifact } from "@/lib/agent-work";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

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
  const [selectedRepos, setSelectedRepos] = useState<Set<string>>(new Set());
  const [profiles, setProfiles] = useState<CoworkAgentProfile[]>(DEFAULT_COWORK_AGENTS);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [task, setTask] = useState(initialTask ?? "");
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [keyLoading, setKeyLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [agentRuns, setAgentRuns] = useState<Record<string, AgentRun>>({});
  const [synthesis, setSynthesis] = useState("");
  const [streamError, setStreamError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [runMode, setRunMode] = useState<"economy" | "deep">("economy");
  const [savedRun, setSavedRun] = useState<SavedRun | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const repositorySignature = repositories
    .map((repo) => repo.repository_full_name)
    .sort()
    .join("\n");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("nykst.cowork.agents.v1");
      setProfiles(normalizeCoworkProfiles(saved ? JSON.parse(saved) : null));
    } catch {
      setProfiles(normalizeCoworkProfiles(null));
    }
    setProfilesLoaded(true);
  }, []);
  useEffect(() => {
    if (!profilesLoaded) return;
    try {
      localStorage.setItem("nykst.cowork.agents.v1", JSON.stringify(profiles));
    } catch {
      /* browser storage may be disabled */
    }
  }, [profiles, profilesLoaded]);
  useEffect(() => {
    const repositoryNames = repositorySignature ? repositorySignature.split("\n") : [];
    setSelectedRepos(new Set(repositoryNames));
  }, [workspaceId, repositorySignature]);
  useEffect(() => {
    let live = true;
    setKeyLoading(true);
    void fetchKeyStatus()
      .then((status) => {
        if (live) setKeyStatus(status);
      })
      .finally(() => {
        if (live) setKeyLoading(false);
      });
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
      setHistoryError("");
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : "Could not load shared history.");
    }
  }, [workspaceId]);
  useEffect(() => {
    setSavedRun(null);
    void loadHistory();
  }, [loadHistory]);

  const selectedList = useMemo(
    () =>
      repositories
        .filter((repo) => selectedRepos.has(repo.repository_full_name))
        .map((repo) => repo.repository_full_name),
    [repositories, selectedRepos],
  );
  function updateProfile(id: string, update: Partial<CoworkAgentProfile>) {
    setProfiles((current) =>
      current.map((agent) => (agent.id === id ? { ...agent, ...update } : agent)),
    );
  }
  function togglePillar(id: string, pillar: CoworkPillarId) {
    const profile = profiles.find((agent) => agent.id === id);
    if (!profile) return;
    const pillars = profile.pillars.includes(pillar)
      ? profile.pillars.filter((item) => item !== pillar)
      : [...profile.pillars, pillar];
    if (pillars.length) updateProfile(id, { pillars });
  }
  function addAgent() {
    setProfiles((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        name: `Agent ${current.length + 1}`,
        task: "Review the selected repositories for concrete findings relevant to the user's task.",
        pillars: ["code_analysis", "architecture"],
      },
    ]);
  }

  async function run() {
    if (!selectedList.length || !task.trim() || running) return;
    setRunning(true);
    setStreamError("");
    setSynthesis("");
    setSavedRun(null);
    setSourceCount(0);
    setAgentRuns(Object.fromEntries(profiles.map((profile) => [profile.id, { status: "queued" }])));
    const controller = new AbortController();
    abortRef.current = controller;

    // No provider key: every agent still runs on the workspace's real evidence.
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
              repositoryNames: selectedList,
              question: task,
              agents: profiles,
            }),
          },
        );
        const data = (await response.json()) as {
          error?: string;
          pillarContexts?: Partial<Record<CoworkPillarId, string>>;
          sourcePaths?: string[];
          repositories?: string[];
        };
        if (!response.ok) throw new Error(data.error ?? "Offline Co Work could not load evidence.");
        const pillarContexts = data.pillarContexts ?? {};
        const reports = profiles.map((profile) => {
          const answer = [
            `${profile.name} reviewed the selected repositories. No AI provider is connected, so this report contains only what the connected evidence proves.`,
            `Task: ${profile.task}`,
            "",
            ...profile.pillars.map((pillar) => {
              const label = COWORK_PILLARS.find((item) => item.id === pillar)?.label ?? pillar;
              return `${label}: ${pillarContexts[pillar] ?? "No evidence is available for this pillar."}`;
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
              repository: data.repositories?.[0] ?? selectedList[0] ?? null,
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
          `Offline coordination complete: ${reports.length} agent report(s) from connected evidence. No model was used.`,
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
          repositoryNames: selectedList,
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
      setHistoryError(cause instanceof Error ? cause.message : "Could not open the shared run.");
    }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-card/60 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Co Work</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {perspective.name} focus: {perspective.coWorkFocus}
            </p>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground">
            <UsersRound className="size-3.5" /> {profiles.length}{" "}
            {profiles.length === 1 ? "agent" : "agents"}
          </div>
        </div>
        <div className="mt-4 rounded-xl border border-border bg-background/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Repositories for this run</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Select every workspace repository (up to 100) for a company-wide reading.
              </p>
            </div>
            <span className="text-xs text-muted-foreground">{selectedRepos.size} / 1000</span>
          </div>
          {repositories.length ? (
            <div className="mt-3 grid max-h-52 gap-1 overflow-y-auto sm:grid-cols-2">
              {repositories.map((repo) => {
                const checked = selectedRepos.has(repo.repository_full_name);
                return (
                  <label
                    key={repo.repository_full_name}
                    className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-card"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selectedRepos.size >= 100}
                      onChange={() =>
                        setSelectedRepos((current) => {
                          const next = new Set(current);
                          if (next.has(repo.repository_full_name))
                            next.delete(repo.repository_full_name);
                          else if (next.size < 100) next.add(repo.repository_full_name);
                          return next;
                        })
                      }
                      className="accent-primary"
                    />
                    <span className="truncate text-xs">{repo.repository_full_name}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                      @{repo.contributor_github_login}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">
              Share repositories with the workspace first.
            </p>
          )}
        </div>
        <div className="border-border bg-surface/60 mt-4 rounded-lg border p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">Token mode</span>
            <span className="text-muted-foreground text-[11px]">
              {runMode === "economy"
                ? "1 batched call · shared brain context"
                : `${profiles.length} provider call(s)`}
            </span>
          </div>
          <div className="mt-2 inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setRunMode("economy")}
              aria-pressed={runMode === "economy"}
              className={`rounded-md px-2.5 py-1 font-semibold ${runMode === "economy" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}
            >
              Economy
            </button>
            <button
              type="button"
              onClick={() => setRunMode("deep")}
              aria-pressed={runMode === "deep"}
              className={`rounded-md px-2.5 py-1 font-semibold ${runMode === "deep" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}
            >
              Deep
            </button>
          </div>
        </div>
        <div className="mt-4">
          <label htmlFor="workspace-cowork-task" className="text-sm font-medium">
            What should the team look into?
          </label>
          <textarea
            id="workspace-cowork-task"
            value={task}
            onChange={(event) => setTask(event.target.value)}
            maxLength={4000}
            rows={4}
            placeholder={`Describe the question. Napier will apply the ${perspective.name} focus across selected repositories.`}
            className="mt-2 w-full resize-y rounded-xl border border-border bg-background px-3.5 py-3 text-sm leading-relaxed outline-none focus:border-primary"
          />
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{task.length}/4,000</span>
            <span>Each report includes its repository evidence.</span>
          </div>
        </div>
        <details className="group mt-4 rounded-xl border border-border bg-background/40">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3">
            <span className="text-sm font-medium">Agents and focus</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
              {profiles.length} configured
            </span>
          </summary>
          <div className="space-y-2 border-t border-border p-3">
            {profiles.map((profile, index) => (
              <details key={profile.id} className="rounded-lg border border-border bg-card/50">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">
                    {profile.name}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {profile.pillars.length} focus areas
                  </span>
                </summary>
                <div className="space-y-3 border-t border-border p-3">
                  <label className="block text-[11px] text-muted-foreground">
                    Name
                    <input
                      value={profile.name}
                      maxLength={48}
                      onChange={(event) => updateProfile(profile.id, { name: event.target.value })}
                      className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                    />
                  </label>
                  <label className="block text-[11px] text-muted-foreground">
                    Give this agent a task
                    <textarea
                      value={profile.task}
                      maxLength={1400}
                      rows={2}
                      onChange={(event) => updateProfile(profile.id, { task: event.target.value })}
                      className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                    />
                  </label>
                  <div>
                    <p className="mb-1.5 text-[11px] text-muted-foreground">Ground it in</p>
                    <div className="flex flex-wrap gap-1.5">
                      {COWORK_PILLARS.map((pillar) => (
                        <button
                          key={pillar.id}
                          type="button"
                          onClick={() => togglePillar(profile.id, pillar.id)}
                          className={`rounded-full border px-2.5 py-1 text-[10px] ${profile.pillars.includes(pillar.id) ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
                        >
                          {pillar.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {profiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setProfiles((current) => current.filter((agent) => agent.id !== profile.id))
                      }
                      className="text-xs text-muted-foreground hover:text-destructive"
                    >
                      Remove agent
                    </button>
                  )}
                </div>
              </details>
            ))}
            <button
              type="button"
              onClick={addAgent}
              className="inline-flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground"
            >
              <Plus className="size-3.5" />
              Add agent
            </button>
          </div>
        </details>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="text-xs text-muted-foreground">
            {keyLoading ? (
              "Checking your provider key…"
            ) : keyStatus?.configured ? (
              `Your ${keyStatus.provider ?? "AI provider"} key will be used for this run.`
            ) : (
              <button
                onClick={openApiSettings}
                className="inline-flex items-center gap-1.5 hover:underline"
              >
                <Settings2 className="size-3.5" />
                Runs offline on connected evidence · add a key for model reasoning
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {running && (
              <button
                onClick={() => abortRef.current?.abort("Stopped by the user.")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <CircleStop className="size-3.5" />
                Stop
              </button>
            )}
            <button
              onClick={() => void run()}
              disabled={
                running ||
                !task.trim() ||
                !selectedList.length ||
                profiles.some(
                  (agent) => !agent.name.trim() || !agent.task.trim() || !agent.pillars.length,
                ) ||
                keyLoading
              }
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {running ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" />
                  Working…
                </>
              ) : (
                "Run Co Work"
              )}
            </button>
          </div>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
          Only the member starting this run is billed by their provider. Agents can read shared
          snapshots; source files are fetched only where that member’s GitHub access allows.
        </p>
      </div>

      {(Object.keys(agentRuns).length > 0 || synthesis || streamError) && (
        <section className="rounded-2xl border border-border bg-card/60 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Latest work</h3>
            <span className="text-[10px] text-muted-foreground">
              {sourceCount} live source files checked
            </span>
          </div>
          {streamError && (
            <p
              role="status"
              className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-700"
            >
              {streamError}
            </p>
          )}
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
          {synthesis && (
            <div className="mt-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
              <p className="text-xs font-semibold">Team summary</p>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{synthesis}</p>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-border bg-card/60">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div>
            <h3 className="text-sm font-semibold">Shared Co Work history</h3>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Saved findings are available to workspace members and future Memory reviews.
            </p>
          </div>
          <button
            onClick={() => void loadHistory()}
            className="text-xs text-primary hover:underline"
          >
            Refresh
          </button>
        </header>
        {historyError && (
          <p role="alert" className="px-4 py-3 text-xs text-destructive">
            {historyError}
          </p>
        )}
        {history.length ? (
          <div className="divide-y divide-border/70">
            {history.slice(0, 8).map((run) => (
              <button
                key={run.id}
                onClick={() => void openRun(run.id)}
                className="block w-full px-4 py-3 text-left hover:bg-background/50 sm:px-5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium">{run.question}</span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    {run.status}
                  </span>
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    @{run.created_by_github_login} · {new Date(run.created_at).toLocaleDateString()}
                  </span>
                </div>
                <p className="mt-1 truncate text-[11px] text-muted-foreground">
                  {run.repository_names.join(", ")}
                </p>
                {run.summary && (
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{run.summary}</p>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">No shared runs yet.</p>
        )}
        {savedRun && (
          <div className="border-t border-border p-4 sm:px-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold">
                  Saved run · @{savedRun.created_by_github_login}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {savedRun.repository_names.join(", ")}
                </p>
              </div>
              <button onClick={() => setSavedRun(null)} className="text-xs text-muted-foreground">
                Close
              </button>
            </div>
            <pre className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-background p-3 text-xs leading-relaxed">
              {savedRun.report || savedRun.summary || "No report was saved for this run."}
            </pre>
          </div>
        )}
      </section>
    </section>
  );
}

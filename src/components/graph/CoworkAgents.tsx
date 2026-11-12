import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  KeyRound,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import {
  COWORK_PILLARS,
  COWORK_MAX_AGENTS,
  COWORK_MAX_TASK_CHARS,
  DEFAULT_COWORK_AGENTS,
  normalizeCoworkProfiles,
  type CoworkAgentProfile,
  type CoworkPillarId,
} from "@/lib/cowork";
import {
  CoworkRequestError,
  fetchKeyStatus,
  openApiSettings,
  runCoworkRequest,
  type KeyStatus,
} from "@/lib/ai-client";
import { cn } from "@/lib/utils";

const PROFILE_KEY = "nykst.cowork.agents.v1";

type ChatEvidence = {
  kind: "node" | "file" | "incident" | "metric";
  label: string;
  node?: GraphNode;
};
type ChatTurn = { q: string; a: string; evidence: ChatEvidence[] };
type AgentState = {
  id: string;
  name: string;
  status: "queued" | "running" | "complete" | "failed";
  answer?: string;
  error?: string;
};
type SourceRef = { path: string; sha?: string; truncated?: boolean };
type RunState = {
  question: string;
  agents: AgentState[];
  synthesisStatus: "waiting" | "running" | "complete" | "failed" | "skipped";
  synthesis?: string;
  synthesisError?: string;
  sources: SourceRef[];
  unavailableSources: string[];
  provider: string;
  status: "running" | "complete" | "failed" | "cancelled";
  error?: string;
};

function newAgentId() {
  return `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function statusLabel(status: AgentState["status"]) {
  if (status === "queued") return "Queued";
  if (status === "running") return "Working";
  if (status === "complete") return "Complete";
  return "Failed";
}

export function CoworkAgents({
  node,
  related,
  snapshot,
  memoryTurns,
  thread,
  onOpen,
  onComplete,
}: {
  node: GraphNode;
  related: GraphNode[];
  snapshot?: RepositorySnapshot;
  memoryTurns: { q: string; a: string }[];
  thread: ChatTurn[];
  onOpen: (node: GraphNode) => void;
  onComplete: (turn: ChatTurn) => void;
}) {
  const [profiles, setProfiles] = useState<CoworkAgentProfile[]>(DEFAULT_COWORK_AGENTS);
  const [profilesReady, setProfilesReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState("");
  const [run, setRun] = useState<RunState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({
    configured: false,
    provider: null,
    last4: null,
  });
  const abortRef = useRef<AbortController | null>(null);
  const realRepository = snapshot?.repository?.full_name ?? "";
  const [owner, repo] = realRepository.split("/");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(PROFILE_KEY);
      if (stored) setProfiles(normalizeCoworkProfiles(JSON.parse(stored)));
    } catch {
      setProfiles(
        DEFAULT_COWORK_AGENTS.map((agent) => ({ ...agent, pillars: [...agent.pillars] })),
      );
    } finally {
      setProfilesReady(true);
    }
  }, []);

  useEffect(() => {
    if (profilesReady) {
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profiles.slice(0, COWORK_MAX_AGENTS)));
      } catch {
        setError(
          "Agent profiles could not be saved in this browser. The current settings still work for this session.",
        );
      }
    }
  }, [profiles, profilesReady]);

  useEffect(() => {
    let active = true;
    const refresh = () => void fetchKeyStatus().then((status) => active && setKeyStatus(status));
    refresh();
    window.addEventListener("nykst:api-key-updated", refresh);
    window.addEventListener("nykst:open-api-settings", refresh);
    return () => {
      active = false;
      window.removeEventListener("nykst:api-key-updated", refresh);
      window.removeEventListener("nykst:open-api-settings", refresh);
    };
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const canRun = Boolean(
    realRepository && keyStatus.configured && question.trim() && run?.status !== "running",
  );
  const updateProfile = (id: string, update: Partial<CoworkAgentProfile>) => {
    setProfiles((current) =>
      current.map((profile) => (profile.id === id ? { ...profile, ...update } : profile)),
    );
  };

  const togglePillar = (profile: CoworkAgentProfile, pillar: CoworkPillarId) => {
    const pillars = profile.pillars.includes(pillar)
      ? profile.pillars.filter((item) => item !== pillar)
      : [...profile.pillars, pillar];
    if (pillars.length) updateProfile(profile.id, { pillars });
  };

  const addAgent = () => {
    if (profiles.length >= COWORK_MAX_AGENTS) return;
    const next = profiles.length + 1;
    setProfiles((current) => [
      ...current,
      {
        id: newAgentId(),
        name: `Specialist ${next}`,
        task: "Investigate the user's request from the selected repository evidence. Cite file paths and explain uncertainty.",
        pillars: ["code_analysis", "architecture", "impact"],
      },
    ]);
  };

  const removeAgent = (id: string) => {
    setProfiles((current) =>
      current.length > 1 ? current.filter((profile) => profile.id !== id) : current,
    );
  };

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const task = question.trim();
    if (!task || run?.status === "running") return;
    if (!snapshot || !owner || !repo) {
      setError("Connect and select a real GitHub repository first.");
      return;
    }
    if (!keyStatus.configured) {
      setError("Connect your own AI provider key to run Co Work.");
      openApiSettings();
      return;
    }
    const badProfile = profiles.find(
      (profile) => !profile.name.trim() || !profile.task.trim() || !profile.pillars.length,
    );
    if (badProfile) {
      setError("Give each agent a name, a task, and at least one focus area.");
      setEditing(true);
      return;
    }

    setError(null);
    setQuestion("");
    const initialAgents: AgentState[] = profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      status: "queued",
    }));
    setRun({
      question: task,
      agents: initialAgents,
      synthesisStatus: profiles.length >= 2 ? "waiting" : "skipped",
      sources: [],
      unavailableSources: [],
      provider: keyStatus.provider ?? "your provider",
      status: "running",
    });
    const controller = new AbortController();
    abortRef.current = controller;
    let finalSynthesis = "";
    let finalSynthesisError = "";
    const answers = new Map<
      string,
      { name: string; status: "complete" | "failed"; answer?: string; error?: string }
    >();
    let finalSources: SourceRef[] = [];
    let transcriptPersisted = false;
    const persistTranscript = (outcome: "complete" | "stopped" | "interrupted") => {
      if (transcriptPersisted) return;
      const reports = profiles
        .map((profile) => answers.get(profile.id))
        .filter((report): report is NonNullable<typeof report> => Boolean(report));
      if (!reports.length && !finalSynthesis && !finalSynthesisError) return;
      transcriptPersisted = true;
      const completed = reports.filter((report) => report.status === "complete").length;
      const transcript = [
        `Co Work · ${realRepository} · ${node.label} · ${completed}/${profiles.length} agents completed · ${outcome}`,
        ...reports.map(
          (report) =>
            `\n[${report.status.toUpperCase()}] ${report.name}\n${report.answer ?? report.error ?? "No report returned."}`,
        ),
        ...(finalSynthesis
          ? [`\n[COORDINATOR SYNTHESIS]\n${finalSynthesis}`]
          : finalSynthesisError
            ? [`\n[SYNTHESIS NOT AVAILABLE]\n${finalSynthesisError}`]
            : []),
      ].join("\n");
      onComplete({
        q: task,
        a: transcript,
        evidence: [
          { kind: "node", label: node.label, node },
          ...finalSources.map((source) => ({
            kind: "file" as const,
            label: `${source.path}${source.sha ? ` · ${source.sha.slice(0, 8)}` : ""}`,
          })),
        ],
      });
    };

    try {
      await runCoworkRequest(
        {
          question: task,
          repositoryFullName: realRepository,
          nodeId: node.id,
          relatedNodeIds: related.slice(0, 30).map((item) => item.id),
          memoryTurns: profiles.some((profile) => profile.pillars.includes("memory"))
            ? memoryTurns.slice(-6)
            : [],
          agents: profiles,
        },
        (frame) => {
          if (frame.type === "agent_started" && typeof frame.id === "string") {
            setRun((current) =>
              current
                ? {
                    ...current,
                    agents: current.agents.map((agent) =>
                      agent.id === frame.id ? { ...agent, status: "running" } : agent,
                    ),
                  }
                : current,
            );
          } else if (frame.type === "source_evidence_ready") {
            const sources = Array.isArray(frame.files)
              ? frame.files.filter((item): item is SourceRef =>
                  Boolean(
                    item &&
                    typeof item === "object" &&
                    typeof (item as { path?: unknown }).path === "string",
                  ),
                )
              : [];
            const unavailable = Array.isArray(frame.unavailable)
              ? frame.unavailable
                  .map((item) =>
                    typeof item === "object" && item && "path" in item
                      ? String(item.path)
                      : "source file",
                  )
                  .slice(0, 3)
              : [];
            finalSources = sources;
            setRun((current) =>
              current ? { ...current, sources, unavailableSources: unavailable } : current,
            );
          } else if (frame.type === "agent_result" && typeof frame.id === "string") {
            const answer = typeof frame.answer === "string" ? frame.answer : undefined;
            const agentError = typeof frame.error === "string" ? frame.error : undefined;
            const name = profiles.find((profile) => profile.id === frame.id)?.name ?? "Agent";
            const status = frame.ok === true && answer ? "complete" : "failed";
            answers.set(frame.id, {
              name,
              status,
              ...(answer ? { answer } : {}),
              ...(agentError ? { error: agentError } : {}),
            });
            setRun((current) =>
              current
                ? {
                    ...current,
                    provider:
                      typeof frame.provider === "string" ? frame.provider : current.provider,
                    agents: current.agents.map((agent) =>
                      agent.id === frame.id
                        ? {
                            ...agent,
                            status,
                            ...(answer ? { answer } : {}),
                            ...(agentError ? { error: agentError } : {}),
                          }
                        : agent,
                    ),
                  }
                : current,
            );
          } else if (frame.type === "synthesis_started") {
            setRun((current) => (current ? { ...current, synthesisStatus: "running" } : current));
          } else if (frame.type === "synthesis_result") {
            finalSynthesis = typeof frame.answer === "string" ? frame.answer : "";
            finalSynthesisError = typeof frame.error === "string" ? frame.error : "";
            setRun((current) =>
              current
                ? {
                    ...current,
                    synthesisStatus:
                      frame.ok === true && finalSynthesis
                        ? "complete"
                        : frame.skipped === true
                          ? "skipped"
                          : "failed",
                    ...(finalSynthesis ? { synthesis: finalSynthesis } : {}),
                    ...(finalSynthesisError ? { synthesisError: finalSynthesisError } : {}),
                  }
                : current,
            );
          } else if (frame.type === "run_error" && typeof frame.error === "string") {
            setError(frame.error);
          }
        },
        controller.signal,
      );

      persistTranscript("complete");
      const completed = [...answers.values()].filter(
        (report) => report.status === "complete",
      ).length;
      setRun((current) =>
        current ? { ...current, status: completed ? "complete" : "failed" } : current,
      );
    } catch (runError) {
      const cancelled = controller.signal.aborted;
      const message =
        runError instanceof CoworkRequestError && runError.needsKey
          ? "Connect your own AI provider key to run Co Work."
          : runError instanceof Error
            ? runError.message
            : "Co Work could not complete this run.";
      persistTranscript(cancelled ? "stopped" : "interrupted");
      setError(cancelled ? "Stopped. Any completed reports are preserved above." : message);
      if (runError instanceof CoworkRequestError && runError.needsKey) openApiSettings();
      setRun((current) =>
        current
          ? { ...current, status: cancelled ? "cancelled" : "failed", error: message }
          : current,
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const cancel = () => abortRef.current?.abort();
  const threadEvidence = (item: ChatEvidence, index: number) =>
    item.node ? (
      <button
        key={`${item.label}-${index}`}
        onClick={() => onOpen(item.node!)}
        className="border-border bg-surface-2 hover:bg-secondary inline-flex max-w-[180px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]"
      >
        <span className="size-1 shrink-0 rounded-full bg-primary" />
        <span className="truncate">{item.label}</span>
      </button>
    ) : (
      <span
        key={`${item.label}-${index}`}
        className="border-border bg-surface inline-flex max-w-[180px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]"
      >
        <span className="size-1 shrink-0 rounded-full bg-primary" />
        <span className="truncate">{item.label}</span>
      </span>
    );

  return (
    <div className="space-y-4">
      <div className="border-border bg-surface rounded-xl border px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-primary text-[10px] font-mono uppercase tracking-[0.22em]">
              Co Work
            </p>
            <p className="text-muted-foreground mt-1 truncate text-[11px]" title={realRepository}>
              {realRepository || "Connect GitHub to begin"} · {profiles.length} agents
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              openApiSettings();
            }}
            className="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px]"
          >
            <KeyRound className="size-3" />
            {keyStatus.configured ? "AI connected" : "Add AI key"}
          </button>
        </div>
        <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">
          Uses your AI provider key. Charges follow your provider’s rates.
        </p>
      </div>

      {editing && (
        <section className="border-border bg-card/80 space-y-3 rounded-xl border p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold">
                Agents · {profiles.length}/{COWORK_MAX_AGENTS}
              </h3>
              <p className="text-muted-foreground mt-0.5 text-[10px]">
                Give each agent a name and task, then choose what it should focus on.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditing(false)}
              aria-label="Close agent editor"
              className="text-muted-foreground hover:text-foreground rounded p-1"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="space-y-3">
            {profiles.map((profile, index) => (
              <article
                key={profile.id}
                className="border-border bg-surface min-w-0 space-y-2 rounded-lg border p-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground shrink-0 text-[10px]">
                    Agent {index + 1}
                  </span>
                  <input
                    value={profile.name}
                    maxLength={48}
                    onChange={(event) => updateProfile(profile.id, { name: event.target.value })}
                    placeholder="Agent name"
                    aria-label={`Agent ${index + 1} name`}
                    className="border-border bg-card min-w-0 flex-1 rounded-md border px-2 py-1.5 text-xs outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    disabled={profiles.length <= 1}
                    onClick={() => removeAgent(profile.id)}
                    aria-label={`Remove ${profile.name || `agent ${index + 1}`}`}
                    className="text-muted-foreground hover:text-destructive disabled:opacity-30 rounded p-1"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <textarea
                  value={profile.task}
                  maxLength={COWORK_MAX_TASK_CHARS}
                  onChange={(event) => updateProfile(profile.id, { task: event.target.value })}
                  placeholder="What should this agent investigate?"
                  aria-label={`${profile.name || `Agent ${index + 1}`} task`}
                  rows={3}
                  className="border-border bg-card w-full resize-y rounded-md border px-2 py-2 text-[11px] leading-relaxed outline-none focus:border-primary"
                />
                <p className="text-muted-foreground text-[10px] font-medium">Focus areas</p>
                <div className="flex flex-wrap gap-1.5">
                  {COWORK_PILLARS.map((pillar) => (
                    <label
                      key={pillar.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-1 rounded-full border px-2 py-1 text-[9px] transition-colors",
                        profile.pillars.includes(pillar.id)
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={profile.pillars.includes(pillar.id)}
                        onChange={() => togglePillar(profile, pillar.id)}
                        className="accent-primary size-3"
                      />
                      {pillar.label}
                    </label>
                  ))}
                </div>
              </article>
            ))}
          </div>
          <button
            type="button"
            onClick={addAgent}
            disabled={profiles.length >= COWORK_MAX_AGENTS}
            className="border-border bg-surface hover:border-primary/40 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-[11px] disabled:opacity-40"
          >
            <Plus className="size-3.5" /> Add agent{" "}
            {profiles.length >= COWORK_MAX_AGENTS ? "(maximum reached)" : ""}
          </button>
        </section>
      )}

      {error && (
        <div className="border-destructive/30 bg-destructive/5 text-destructive flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          {error}
        </div>
      )}

      {run && (
        <section className="border-border bg-card/70 space-y-3 rounded-xl border p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-primary text-[10px] font-mono uppercase tracking-[0.2em]">
                {run.status === "running"
                  ? "Working…"
                  : run.status === "complete"
                    ? "Done"
                    : run.status === "cancelled"
                      ? "Stopped"
                      : "Could not finish"}
              </p>
              <p className="mt-1 break-words text-xs font-medium">{run.question}</p>
            </div>
            {run.status === "running" && (
              <button
                type="button"
                onClick={cancel}
                className="text-muted-foreground hover:text-foreground shrink-0 rounded-md border border-border px-2 py-1 text-[10px]"
              >
                Stop
              </button>
            )}
          </div>
          {run.sources.length > 0 && (
            <p className="text-muted-foreground text-[10px]">
              Files reviewed:{" "}
              {run.sources
                .map((source) => `${source.path}${source.truncated ? " (truncated)" : ""}`)
                .join(" · ")}
            </p>
          )}
          {run.unavailableSources.length > 0 && (
            <p className="text-muted-foreground text-[10px]">
              Could not read: {run.unavailableSources.join(", ")}
            </p>
          )}
          <div className="space-y-2">
            {run.agents.map((agent) => (
              <article
                key={agent.id}
                className="border-border bg-surface min-w-0 rounded-lg border p-2.5"
              >
                <div className="flex items-center gap-2">
                  {agent.status === "running" ? (
                    <Loader2 className="text-primary size-3.5 animate-spin" />
                  ) : agent.status === "complete" ? (
                    <CheckCircle2 className="text-primary size-3.5" />
                  ) : agent.status === "failed" ? (
                    <AlertCircle className="text-destructive size-3.5" />
                  ) : (
                    <Circle className="text-muted-foreground size-3.5" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">
                    {agent.name}
                  </span>
                  <span className="text-muted-foreground text-[9px] uppercase">
                    {statusLabel(agent.status)}
                  </span>
                </div>
                {agent.answer && (
                  <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed">
                    {agent.answer}
                  </p>
                )}
                {agent.error && (
                  <p className="text-destructive mt-2 text-[10px] leading-relaxed">{agent.error}</p>
                )}
              </article>
            ))}
          </div>
          {run.synthesisStatus !== "skipped" && (
            <article className="border-primary/30 bg-primary/5 min-w-0 rounded-lg border p-2.5">
              <div className="flex items-center gap-2">
                {run.synthesisStatus === "running" ? (
                  <Loader2 className="text-primary size-3.5 animate-spin" />
                ) : run.synthesisStatus === "complete" ? (
                  <Sparkles className="text-primary size-3.5" />
                ) : run.synthesisStatus === "failed" ? (
                  <AlertCircle className="text-destructive size-3.5" />
                ) : (
                  <Circle className="text-muted-foreground size-3.5" />
                )}
                <span className="text-[11px] font-semibold">Team summary</span>
                <span className="text-muted-foreground ml-auto text-[9px] uppercase">
                  {run.synthesisStatus}
                </span>
              </div>
              {run.synthesis && (
                <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed">
                  {run.synthesis}
                </p>
              )}
              {run.synthesisError && (
                <p className="text-muted-foreground mt-2 text-[10px] leading-relaxed">
                  {run.synthesisError}
                </p>
              )}
            </article>
          )}
          <p className="text-muted-foreground text-[9px]">
            Review the linked files before making changes.
          </p>
        </section>
      )}

      {thread.length > 0 && (
        <details className="border-border border-t pt-3">
          <summary className="text-muted-foreground cursor-pointer text-[11px]">
            Previous runs ({thread.length})
          </summary>
          <div className="mt-3 space-y-4">
            {thread.slice(-6).map((turn, index) => (
              <div key={`${turn.q}-${index}`} className="space-y-2">
                <div className="bg-secondary text-foreground rounded-lg px-3 py-2 text-[11px]">
                  {turn.q}
                </div>
                <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed">
                  {turn.a}
                </p>
                <div className="flex flex-wrap gap-1">{turn.evidence.map(threadEvidence)}</div>
              </div>
            ))}
          </div>
        </details>
      )}

      <form
        onSubmit={submit}
        className="sticky bottom-0 z-10 border-border bg-card/95 -mx-5 mt-2 flex items-end gap-2 border-t px-4 py-3 backdrop-blur"
      >
        <button
          type="button"
          onClick={() => {
            setEditing((value) => !value);
            setError(null);
          }}
          aria-label={editing ? "Close agent settings" : "Manage agents"}
          title="Manage your Co Work agents"
          className={cn(
            "border-border bg-surface hover:border-primary/50 flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[10px] transition-colors",
            editing && "border-primary/40 text-primary",
          )}
        >
          <Plus className={cn("size-4 transition-transform", editing && "rotate-45")} />
          <span>Agents · {profiles.length}</span>
        </button>
        <textarea
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={`What should I look into in ${node.label}?`}
          rows={2}
          maxLength={4000}
          className="border-border bg-surface min-h-9 min-w-0 flex-1 resize-y rounded-lg border px-3 py-2 text-[12px] outline-none focus:border-primary"
          aria-label="Task for Co Work agents"
        />
        <button
          type="submit"
          disabled={!canRun}
          className="bg-primary text-primary-foreground flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-semibold disabled:opacity-40"
          title={
            !keyStatus.configured
              ? "Connect your own API key first"
              : !realRepository
                ? "Connect and ingest a real GitHub repository first"
                : "Run selected Co Work agents"
          }
        >
          {run?.status === "running" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Sparkles className="size-3.5" />
          )}
          Run
        </button>
      </form>
    </div>
  );
}

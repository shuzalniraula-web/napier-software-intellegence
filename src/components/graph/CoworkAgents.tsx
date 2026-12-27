import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Circle,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import {
  COWORK_PILLARS,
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
import { nodePaths, scopeSnapshotToNode } from "@/lib/node-evidence";
import { AnimatePresence, motion } from "motion/react";
import { SPRING_BOUNCY, SPRING_TACTILE } from "@/lib/motion";
import { track, trackOnce } from "@/lib/analytics";
import { ArtifactStage } from "./ArtifactStage";
import {
  buildAgentWorkArtifact,
  plainEnglish,
  workFileText,
  type AgentWorkArtifact,
} from "@/lib/agent-work";

const PROFILE_KEY = "Napier.cowork.agents.v1";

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
  plainAnswer?: string | undefined;
  work?: AgentWorkArtifact | undefined;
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
  teamBrief,
  teamRepositoryNames,
  teamWorkspaceId,
  perspectiveId,
  memoryTurns,
  thread,
  onOpen,
  onComplete,
  onOpenBuildspace,
}: {
  node: GraphNode;
  related: GraphNode[];
  snapshot?: RepositorySnapshot;
  teamBrief?: string;
  teamRepositoryNames?: string[];
  teamWorkspaceId?: string;
  perspectiveId?: string;
  memoryTurns: { q: string; a: string }[];
  thread: ChatTurn[];
  onOpen: (node: GraphNode) => void;
  onComplete: (turn: ChatTurn) => void;
  /** War-room handoff: open the agreed plan in Buildspace. */
  onOpenBuildspace?: (() => void) | undefined;
}) {
  const [profiles, setProfiles] = useState<CoworkAgentProfile[]>(DEFAULT_COWORK_AGENTS);
  const [profilesReady, setProfilesReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [run, setRun] = useState<RunState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({
    configured: false,
    provider: null,
    last4: null,
  });
  const [runCount, setRunCount] = useState(0);
  const [teamMode, setTeamMode] = useState(Boolean(teamWorkspaceId && teamRepositoryNames?.length));
  const [runMode, setRunMode] = useState<"economy" | "deep">("economy");
  // Prompt menu (the "…" card): agents, Jarvis, files, schedule, check-with-me.
  const [menuOpen, setMenuOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  // Jarvis = coordinator synthesis that mixes every agent report into one answer.
  const [jarvis, setJarvisState] = useState(true);
  // Check with me = pause after Jarvis for review (default). Off hands the
  // plan straight to Buildspace when synthesis completes.
  const [checkWithMe, setCheckWithMeState] = useState(true);
  const [prefsReady, setPrefsReady] = useState(false);
  const handedOffRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [openArtifact, setOpenArtifact] = useState<{
    title: string;
    full: string;
    evidence: string[];
  } | null>(null);
  const realRepository = snapshot?.repository?.full_name ?? "";
  const [owner, repo] = realRepository.split("/");

  // Task mode hands its task over here: prefill the composer once, then clear
  // the intent so it is never re-applied on a later mount.
  useEffect(() => {
    try {
      const task = localStorage.getItem("napier.task-intent");
      if (!task) return;
      localStorage.removeItem("napier.task-intent");
      setQuestion(task);
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch {
      // Intent is a hint; typing still works.
    }
  }, []);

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
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profiles));
      } catch {
        setError(
          "Agent profiles could not be saved in this browser. The current settings still work for this session.",
        );
      }
    }
  }, [profiles, profilesReady]);

  useEffect(() => {
    try {
      setJarvisState(localStorage.getItem("Napier.cowork.jarvis.v1") !== "off");
      setCheckWithMeState(localStorage.getItem("Napier.cowork.check.v1") !== "off");
    } catch {
      // Defaults stay on; the toggles still work for this session.
    }
    setPrefsReady(true);
  }, []);

  useEffect(() => {
    if (!prefsReady) return;
    try {
      localStorage.setItem("Napier.cowork.jarvis.v1", jarvis ? "on" : "off");
    } catch {
      // Session-only preference is fine.
    }
  }, [jarvis, prefsReady]);

  useEffect(() => {
    if (!prefsReady) return;
    try {
      localStorage.setItem("Napier.cowork.check.v1", checkWithMe ? "on" : "off");
    } catch {
      // Session-only preference is fine.
    }
  }, [checkWithMe, prefsReady]);

  useEffect(() => {
    let active = true;
    const refresh = () => void fetchKeyStatus().then((status) => active && setKeyStatus(status));
    refresh();
    window.addEventListener("Napier:api-key-updated", refresh);
    window.addEventListener("Napier:open-api-settings", refresh);
    return () => {
      active = false;
      window.removeEventListener("Napier:api-key-updated", refresh);
      window.removeEventListener("Napier:open-api-settings", refresh);
    };
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Co Work always runs: without a provider it uses deterministic pillar
  // evidence; with one connected it uses model-reasoning agents.
  const canRun = Boolean(realRepository && question.trim() && run?.status !== "running");
  const evidenceSummary = useMemo(() => {
    const files = snapshot?.analysis?.files.length ?? snapshot?.files?.length ?? 0;
    return `${realRepository || "No repository connected"} · ${files.toLocaleString()} indexed file paths`;
  }, [realRepository, snapshot]);
  // Empty stage (the screenshot look): headline + pill prompt up top. Once a
  // run or thread exists, the same prompt docks at the bottom like a chat.
  const isEmpty = thread.length === 0 && !run;
  const scopedFilePaths = useMemo(() => {
    const scoped = snapshot ? scopeSnapshotToNode(snapshot, node) : null;
    const analyzed = (scoped?.analysis?.files ?? snapshot?.analysis?.files ?? []).flatMap((f) =>
      typeof f.path === "string" && f.path ? [f.path] : [],
    );
    if (analyzed.length) return analyzed;
    const inScope = new Set(nodePaths(node));
    const listed = (snapshot?.files ?? []).flatMap((f) =>
      typeof f.path === "string" && f.path ? [f.path] : [],
    );
    const filtered = inScope.size ? listed.filter((p) => inScope.has(p)) : listed;
    return filtered.length
      ? filtered
      : related.flatMap((n) =>
          typeof n.detail?.path === "string" && n.detail.path ? [n.detail.path] : [],
        );
  }, [snapshot, node, related]);

  // "Check with me" off: once Jarvis completes, hand the plan straight to
  // Buildspace — once per run, never mid-run.
  useEffect(() => {
    if (checkWithMe || !onOpenBuildspace || !run) return;
    if (run.status === "running" || run.synthesisStatus !== "complete") return;
    const key = `${runCount}:${run.question}`;
    if (handedOffRef.current === key) return;
    handedOffRef.current = key;
    onOpenBuildspace();
  }, [checkWithMe, onOpenBuildspace, run, runCount]);
  // Real provider-reported usage only (streamed cumulatively by the
  // server). 0 until a provider reports actual counts — never estimated.
  const [tokensUsed, setTokensUsed] = useState(0);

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
    const next = profiles.length + 1;
    const agent: CoworkAgentProfile = {
      id: newAgentId(),
      name: `Agent ${next}`,
      task: "Investigate the user's request using repository evidence. Cite file paths and explain uncertainty.",
      pillars: ["code_analysis", "architecture", "impact"],
    };
    setProfiles((current) => [...current, agent]);
    setExpandedAgentId(agent.id);
    setEditing(true);
  };

  const removeAgent = (id: string) => {
    setProfiles((current) =>
      current.length > 1 ? current.filter((profile) => profile.id !== id) : current,
    );
    if (expandedAgentId === id) setExpandedAgentId(null);
  };

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const task = question.trim();
    if (!task || run?.status === "running") return;
    if (!snapshot || !owner || !repo) {
      setError(
        "Connect and ingest a real GitHub repository before running evidence-grounded agents. Demo graph data is not used as repository evidence.",
      );
      return;
    }
    const badProfile = profiles.find(
      (profile) => !profile.name.trim() || !profile.task.trim() || !profile.pillars.length,
    );
    if (badProfile) {
      setError("Every agent needs a name, a task, and at least one selected pillar.");
      setEditing(true);
      setExpandedAgentId(badProfile.id);
      return;
    }

    setError(null);
    setQuestion("");
    track("agent_run_started", {
      agents: profiles.length,
      team: Boolean(teamMode && teamWorkspaceId),
      mode: runMode,
      jarvis,
    });
    const initialAgents: AgentState[] = profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      status: "queued",
    }));
    setRun({
      question: task,
      agents: initialAgents,
      synthesisStatus: jarvis && profiles.length >= 2 ? "waiting" : "skipped",
      sources: [],
      unavailableSources: [],
      provider: keyStatus.provider ?? "your provider",
      status: "running",
    });
    setRunCount((count) => count + 1);
    const controller = new AbortController();
    abortRef.current = controller;
    let finalSynthesis = "";
    let finalSynthesisError = "";
    const answers = new Map<
      string,
      {
        name: string;
        status: "complete" | "failed";
        answer?: string;
        plainAnswer?: string | undefined;
        work?: AgentWorkArtifact | undefined;
        error?: string;
      }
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
        ...reports.map((report) =>
          [
            `\n[${report.status.toUpperCase()}] ${report.name}`,
            report.plainAnswer ?? report.answer ?? report.error ?? "No report returned.",
            report.work && report.answer ? workFileText(report.work, report.answer) : "",
          ]
            .filter(Boolean)
            .join("\n"),
        ),
        ...(finalSynthesis
          ? [`\n[JARVIS SYNTHESIS]\n${finalSynthesis}`]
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

    // No provider key: still run every agent, but on deterministic five-pillar
    // evidence from the connected repository instead of model reasoning.
    if (!keyStatus.configured) {
      try {
        const res = await fetch("/api/ai/change-review", {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            action: "brief",
            repositoryFullName: realRepository,
            nodeId: node.id,
            relatedNodeIds: related.slice(0, 30).map((item) => item.id),
            objective: task,
          }),
        });
        const data = (await res.json()) as {
          error?: string;
          scope?: string;
          pillarContexts?: Partial<Record<CoworkPillarId, string>>;
          sourcePaths?: string[];
        };
        if (!res.ok) throw new Error(data.error ?? "Offline Co Work could not load evidence.");
        const pillarContexts = data.pillarContexts ?? {};
        finalSources = (data.sourcePaths ?? []).map((path) => ({ path }));
        const reports = profiles.map((profile) => {
          const answer = [
            `${profile.name} reviewed the connected repository. No AI provider is connected, so this report contains only what the repository proves.`,
            `Task: ${profile.task}`,
            "",
            ...profile.pillars.map((pillar) => {
              const label = COWORK_PILLARS.find((item) => item.id === pillar)?.label ?? pillar;
              return `${label}: ${pillarContexts[pillar] ?? "No evidence is available for this pillar."}`;
            }),
          ].join("\n");
          return {
            id: profile.id,
            name: profile.name,
            status: "complete" as const,
            answer,
            plainAnswer: plainEnglish(answer, 1600),
            work: buildAgentWorkArtifact({
              agentId: profile.id,
              agentName: profile.name,
              pillars: profile.pillars,
              answer,
              pillarContexts,
              sourcePaths: data.sourcePaths ?? [],
              repository: realRepository,
            }),
          };
        });
        for (const report of reports) answers.set(report.id, report);
        finalSynthesis = jarvis
          ? [
              "Offline coordination complete: deterministic evidence from the connected graph snapshot.",
              `Scope: ${data.scope ?? node.label}`,
              `Source files in scope: ${
                finalSources
                  .slice(0, 6)
                  .map((source) => source.path)
                  .join(", ") || "none"
              }`,
              ...(teamBrief
                ? [`WHOLE-TEAM CONTEXT (no model used):\n${teamBrief.slice(0, 2_000)}`]
                : []),
              "No model was used and no claim was generated beyond the supplied evidence. Connect AI Providers to let the same agents reason over this context with a model.",
            ].join("\n")
          : "";
        setRun((current) =>
          current
            ? {
                ...current,
                agents: current.agents.map((agent) => {
                  const report = reports.find((item) => item.id === agent.id);
                  return report
                    ? {
                        ...agent,
                        status: "complete",
                        answer: report.answer,
                        plainAnswer: report.plainAnswer,
                        work: report.work,
                      }
                    : agent;
                }),
                sources: finalSources,
                synthesisStatus: jarvis ? "complete" : "skipped",
                ...(jarvis ? { synthesis: finalSynthesis } : {}),
                status: "complete",
                provider: "Deterministic pillar analysis (no API key)",
              }
            : current,
        );
        persistTranscript("complete");
      } catch (offlineError) {
        const message =
          offlineError instanceof Error
            ? offlineError.message
            : "Offline Co Work could not complete this run.";
        setError(message);
        setRun((current) =>
          current
            ? {
                ...current,
                status: "failed",
                error: message,
                agents: current.agents.map((agent) => ({
                  ...agent,
                  status: "failed",
                  error: message,
                })),
              }
            : current,
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
      return;
    }

    // Whole-team mode: agents reason over every connected repository in the
    // workspace, so cross-repo consequences are visible before they break.
    if (teamMode && teamWorkspaceId && teamRepositoryNames?.length) {
      try {
        await runCoworkRequest(
          {
            workspaceId: teamWorkspaceId,
            repositoryNames: teamRepositoryNames.slice(0, 100),
            question: task,
            agents: profiles,
            mode: runMode,
            synthesize: jarvis,
            perspectiveId: perspectiveId ?? "staff_architect",
          },
          (frame) => {
            if (frame.type === "usage") {
              const input = typeof frame["inputTokens"] === "number" ? frame["inputTokens"] : 0;
              const output = typeof frame["outputTokens"] === "number" ? frame["outputTokens"] : 0;
              setTokensUsed(input + output);
            } else if (frame.type === "agent_started" && typeof frame.id === "string") {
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
            } else if (frame.type === "agent_result" && typeof frame.id === "string") {
              trackOnce(`agent-report-${runCount}`, "agent_report_ready", {
                agent: String(frame.id),
                team: true,
              });
              const answer = typeof frame.answer === "string" ? frame.answer : undefined;
              const agentError = typeof frame.error === "string" ? frame.error : undefined;
              const agentName =
                typeof frame["name"] === "string"
                  ? frame["name"]
                  : (profiles.find((profile) => profile.id === frame.id)?.name ?? "Agent");
              const plainAnswer =
                typeof frame["plainAnswer"] === "string" ? frame["plainAnswer"] : undefined;
              const work = frame["work"] as AgentWorkArtifact | undefined;
              const status = frame.ok === true && answer ? "complete" : "failed";
              answers.set(frame.id, {
                name: agentName,
                status,
                ...(answer ? { answer, plainAnswer, work } : {}),
                ...(agentError ? { error: agentError } : {}),
              });
              setRun((current) =>
                current
                  ? {
                      ...current,
                      agents: current.agents.map((agent) =>
                        agent.id === frame.id
                          ? {
                              ...agent,
                              status,
                              ...(answer ? { answer, plainAnswer, work } : {}),
                              ...(agentError ? { error: agentError } : {}),
                            }
                          : agent,
                      ),
                    }
                  : current,
              );
            } else if (frame.type === "synthesis_result" && jarvis) {
              finalSynthesis = typeof frame.answer === "string" ? frame.answer : "";
              finalSynthesisError = typeof frame.error === "string" ? frame.error : "";
              setRun((current) =>
                current
                  ? {
                      ...current,
                      synthesisStatus: finalSynthesis
                        ? "complete"
                        : frame.skipped === true
                          ? "skipped"
                          : "failed",
                      ...(finalSynthesis ? { synthesis: finalSynthesis } : {}),
                    }
                  : current,
              );
            } else if (frame.type === "run_error" && typeof frame.error === "string") {
              setError(frame.error);
            }
          },
          controller.signal,
          "/api/ai/team-cowork",
        );
        persistTranscript("complete");
        setRun((current) =>
          current
            ? {
                ...current,
                status: [...answers.values()].some((report) => report.status === "complete")
                  ? "complete"
                  : "failed",
              }
            : current,
        );
      } catch (runError) {
        const message =
          runError instanceof Error ? runError.message : "Team Co Work could not complete.";
        persistTranscript("interrupted");
        setError(message);
        setRun((current) => (current ? { ...current, status: "failed", error: message } : current));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
      return;
    }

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
          mode: runMode,
          synthesize: jarvis,
        },
        (frame) => {
          if (frame.type === "usage") {
            const input = typeof frame["inputTokens"] === "number" ? frame["inputTokens"] : 0;
            const output = typeof frame["outputTokens"] === "number" ? frame["outputTokens"] : 0;
            setTokensUsed(input + output);
          } else if (frame.type === "agent_started" && typeof frame.id === "string") {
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
            trackOnce(`agent-report-${runCount}`, "agent_report_ready", {
              agent: String(frame.id),
              team: false,
            });
            const answer = typeof frame.answer === "string" ? frame.answer : undefined;
            const agentError = typeof frame.error === "string" ? frame.error : undefined;
            const name =
              typeof frame["name"] === "string"
                ? frame["name"]
                : (profiles.find((profile) => profile.id === frame.id)?.name ?? "Agent");
            const plainAnswer =
              typeof frame["plainAnswer"] === "string" ? frame["plainAnswer"] : undefined;
            const work = frame["work"] as AgentWorkArtifact | undefined;
            const status = frame.ok === true && answer ? "complete" : "failed";
            answers.set(frame.id, {
              name,
              status,
              ...(answer ? { answer, plainAnswer, work } : {}),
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
                            ...(answer ? { answer, plainAnswer, work } : {}),
                            ...(agentError ? { error: agentError } : {}),
                          }
                        : agent,
                    ),
                  }
                : current,
            );
          } else if (frame.type === "synthesis_started" && jarvis) {
            setRun((current) => (current ? { ...current, synthesisStatus: "running" } : current));
          } else if (frame.type === "synthesis_result" && jarvis) {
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
      // Co Work runs AI agents. Without a key it explains what is missing and
      // leaves the API settings button visible for the user to choose — it does
      // not force the modal over the transcript they already have.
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
    <div className="flex flex-1 flex-col gap-4">
      {!isEmpty ? (
        <div className="flex items-center gap-2 px-1">
          <p className="text-[13px] font-semibold tracking-tight">Co Work</p>
          <p
            className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]"
            title={evidenceSummary}
          >
            {evidenceSummary} · {profiles.length} agent{profiles.length === 1 ? "" : "s"}
          </p>
          <button
            type="button"
            onClick={() => {
              openApiSettings();
            }}
            className="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px]"
          >
            <KeyRound className="size-3" />
            {keyStatus.configured
              ? `${keyStatus.provider ?? "Provider"} ····${keyStatus.last4 ?? ""}`
              : "AI Providers"}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-1">
          <p className="min-w-0 flex-1 truncate text-[11px] text-white/35" title={evidenceSummary}>
            {evidenceSummary}
          </p>
          <button
            type="button"
            onClick={() => {
              openApiSettings();
            }}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-white/45 transition-colors hover:text-white"
          >
            <KeyRound className="size-3" />
            {keyStatus.configured
              ? `${keyStatus.provider ?? "Provider"} ····${keyStatus.last4 ?? ""}`
              : "AI Providers"}
          </button>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="flex items-start gap-1.5 px-1 text-[11px] leading-relaxed text-rose-300"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          {error}
        </p>
      )}

      {run && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_TACTILE}
          className="space-y-4"
        >
          <div className="flex items-start justify-between gap-3 px-1">
            <div className="min-w-0">
              <p className="text-muted-foreground flex items-center gap-1.5 font-mono text-[9px] tracking-[0.18em] uppercase">
                <span
                  className={`size-1.5 rounded-full ${run.status === "running" ? "bg-primary animate-pulse" : "bg-emerald-500"}`}
                />
                {run.status === "running" ? "Agents working" : "Run complete"}
              </p>
              <p className="mt-1.5 text-[13px] leading-relaxed font-medium break-words">
                {run.question}
              </p>
              {tokensUsed > 0 && (
                <p className="text-muted-foreground mt-1 font-mono text-[9px]">
                  {tokensUsed.toLocaleString()} tokens used
                </p>
              )}
            </div>
            {run.status === "running" && (
              <button
                type="button"
                onClick={cancel}
                className="border-border text-muted-foreground hover:text-foreground shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors"
              >
                Stop
              </button>
            )}
          </div>

          {/* Agent seats — who is in the room and how each is doing. */}
          <div className="flex flex-wrap justify-center gap-x-5 gap-y-3 px-2">
            {run.agents.map((agent, i) => {
              const initials = agent.name
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w.charAt(0).toUpperCase())
                .join("");
              return (
                <motion.div
                  key={agent.id}
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING_BOUNCY, delay: i * 0.06 }}
                  className="flex w-16 flex-col items-center gap-1.5 text-center"
                >
                  <span className="relative grid size-11 place-items-center">
                    {agent.status === "running" && (
                      <motion.span
                        aria-hidden="true"
                        className="border-primary/50 absolute inset-0 rounded-full border"
                        animate={{ scale: [1, 1.18, 1], opacity: [0.8, 0, 0.8] }}
                        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
                      />
                    )}
                    <span
                      className={cn(
                        "grid size-11 place-items-center rounded-full border text-[11px] font-bold transition-colors",
                        agent.status === "complete"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : agent.status === "failed"
                            ? "border-rose-400/40 bg-rose-400/10 text-rose-300"
                            : agent.status === "running"
                              ? "border-primary/50 bg-primary/10 text-primary"
                              : "border-border text-muted-foreground",
                      )}
                    >
                      {initials}
                    </span>
                    {agent.status === "complete" && (
                      <span className="bg-emerald-500 text-background absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full">
                        <Check className="size-2.5" />
                      </span>
                    )}
                  </span>
                  <span className="w-full truncate text-[10px] font-medium">{agent.name}</span>
                  <span className="text-muted-foreground text-[8px] tracking-wider uppercase">
                    {agent.status}
                  </span>
                </motion.div>
              );
            })}
          </div>
          {run.sources.length > 0 && (
            <p className="text-muted-foreground text-[10px]">
              Retrieved source:{" "}
              {run.sources
                .map((source) => `${source.path}${source.truncated ? " (truncated)" : ""}`)
                .join(" · ")}
            </p>
          )}
          {run.unavailableSources.length > 0 && (
            <p className="text-muted-foreground text-[10px]">
              Source unavailable: {run.unavailableSources.join(", ")}. Those files were not
              reviewed.
            </p>
          )}
          <ArtifactStage
            agents={run.agents.map((agent) => ({
              ...agent,
              task: profiles.find((profile) => profile.id === agent.id)?.task,
            }))}
            question={run.question}
            onFollowUp={(next) => setQuestion(next.slice(0, COWORK_MAX_TASK_CHARS))}
            {...(teamWorkspaceId ? { teamWorkspaceId } : {})}
          />
          {run.status !== "running" && !run.agents.some((a) => a.status === "complete") && (
            <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
              No agent returned an answer. Check your provider key (AI Providers, top right), then
              ask again.
            </p>
          )}
          {run.synthesisStatus !== "skipped" && (
            <motion.article
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={SPRING_TACTILE}
              className="min-w-0 rounded-2xl bg-white/[0.04] p-4"
            >
              <div className="flex items-center gap-2">
                {run.synthesisStatus === "running" ? (
                  <Loader2 className="text-primary size-3.5 animate-spin" />
                ) : run.synthesisStatus === "complete" ? (
                  <CheckCircle2 className="text-primary size-3.5" />
                ) : run.synthesisStatus === "failed" ? (
                  <AlertCircle className="text-destructive size-3.5" />
                ) : (
                  <Circle className="text-muted-foreground size-3.5" />
                )}
                <span className="text-[11px] font-semibold">Jarvis synthesis</span>
                <span className="text-muted-foreground ml-auto text-[9px]">
                  {run.synthesisStatus}
                </span>
              </div>
              {run.synthesis && (
                <button
                  type="button"
                  onClick={() =>
                    setOpenArtifact({
                      title: `Synthesis — ${run.question}`,
                      full: plainEnglish(run.synthesis ?? "", 12000),
                      evidence: run.sources.map((s) => s.path),
                    })
                  }
                  className="mt-2 block w-full text-left"
                  aria-label="Open the full synthesis artifact"
                >
                  <span className="text-muted-foreground line-clamp-2 text-[11px] leading-relaxed">
                    {plainEnglish(run.synthesis, 280)}
                  </span>
                  <span className="text-primary mt-1 block text-[10px] font-medium">
                    Open artifact →
                  </span>
                </button>
              )}
              {run.synthesisError && (
                <p className="text-muted-foreground mt-2 text-[10px] leading-relaxed">
                  {run.synthesisError}
                </p>
              )}
              {run.synthesisStatus === "complete" && onOpenBuildspace && (
                <button
                  type="button"
                  onClick={onOpenBuildspace}
                  className="mt-3 text-[12px] font-medium text-white/80 underline-offset-4 transition-colors hover:text-white hover:underline"
                >
                  Open in Buildspace →
                </button>
              )}
            </motion.article>
          )}
          <p className="text-muted-foreground px-1 text-[9px]">
            Provider: {run.provider}. Reports are AI-generated analysis, not code changes; verify
            cited evidence before acting.
          </p>
        </motion.section>
      )}

      {thread.length > 0 && (
        <div className="space-y-3 border-t border-border pt-3">
          <p className="text-muted-foreground text-[9px] font-mono tracking-normal">
            Saved Co Work conversation · {thread.length}
          </p>
          {thread.slice(-6).map((turn, index) => (
            <motion.div
              key={`${turn.q}-${index}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_TACTILE, delay: index * 0.04 }}
              className="space-y-2"
            >
              <div className="ml-8 rounded-2xl bg-white/[0.06] px-3.5 py-2.5 text-[12px] text-white/90">
                {turn.q}
              </div>
              <button
                type="button"
                onClick={() =>
                  setOpenArtifact({
                    title: turn.q,
                    full: turn.a,
                    evidence: turn.evidence.map((e) => e.label),
                  })
                }
                className="block w-full rounded-xl bg-white/[0.03] p-3 text-left transition-colors hover:bg-white/[0.06]"
                aria-label="Open the full answer artifact"
              >
                <span className="text-muted-foreground line-clamp-2 text-[11px] leading-relaxed">
                  {plainEnglish(turn.a, 280)}
                </span>
                <span className="text-primary mt-1 block text-[10px] font-medium">
                  Open artifact →
                </span>
              </button>
              <div className="flex flex-wrap gap-1">{turn.evidence.map(threadEvidence)}</div>
            </motion.div>
          ))}
        </div>
      )}

      {openArtifact &&
        typeof document !== "undefined" &&
        createPortal(
          <motion.div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            onClick={() => setOpenArtifact(null)}
            role="dialog"
            aria-modal="true"
            aria-label={openArtifact.title}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <motion.div
              onClick={(event) => event.stopPropagation()}
              className="border-border bg-surface flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border shadow-2xl"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={SPRING_TACTILE}
            >
              <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <p className="text-muted-foreground font-mono text-[9px] tracking-[0.18em] uppercase">
                    Artifact
                  </p>
                  <h3 className="mt-1 truncate text-[15px] font-semibold tracking-tight">
                    {openArtifact.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenArtifact(null)}
                  aria-label="Close artifact"
                  className="text-muted-foreground hover:text-foreground shrink-0"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                  {openArtifact.full}
                </p>
                {openArtifact.evidence.length > 0 && (
                  <p className="text-muted-foreground mt-4 border-t border-border pt-3 font-mono text-[10px] leading-relaxed">
                    Evidence: {openArtifact.evidence.join(" · ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setQuestion(`About this answer — ${openArtifact.title.slice(0, 120)}: `);
                    setOpenArtifact(null);
                    window.setTimeout(() => composerRef.current?.focus(), 60);
                  }}
                  className="bg-primary text-primary-foreground rounded-full px-4 py-2 text-[12px] font-semibold"
                >
                  Continue in Co Work
                </button>
                {onOpenBuildspace && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenArtifact(null);
                      onOpenBuildspace();
                    }}
                    className="border-primary/40 text-primary hover:bg-primary/10 rounded-full border px-4 py-2 text-[12px] font-semibold transition-colors"
                  >
                    Open in Buildspace →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(openArtifact.full)}
                  className="text-muted-foreground hover:text-foreground rounded-full px-3 py-2 text-[12px] font-medium"
                >
                  Copy
                </button>
              </div>
            </motion.div>
          </motion.div>,
          document.body,
        )}

      {/* Chat mode only: fills leftover height so the composer docks at the
          bottom of the scroll area. Empty stage has no spacer — headline and
          prompt stay at the top, always reachable without scrolling. */}
      {!isEmpty && <div aria-hidden="true" className="flex-1" />}

      {isEmpty && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_TACTILE}
          className="px-4 pt-10 pb-3 text-center sm:pt-14"
        >
          <h2 className="font-[var(--font-display)] text-[34px] font-semibold tracking-[-0.03em] text-white/95 sm:text-[44px]">
            What will we make?
          </h2>
          <p className="mt-2 text-[13px] text-white/40">
            {profiles.length} agents · answers from repository evidence
          </p>
        </motion.div>
      )}
      <form
        onSubmit={submit}
        className={
          isEmpty ? "relative z-10 mx-auto w-full max-w-2xl px-3" : "sticky bottom-3 z-10 mt-auto"
        }
      >
        <AnimatePresence>
          {editing && (
            <motion.section
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={SPRING_TACTILE}
              className={cn(
                "z-20 max-h-[min(420px,55vh)] overflow-y-auto rounded-2xl border border-white/10 bg-[#0f1422]/95 p-3 shadow-xl backdrop-blur",
                isEmpty ? "absolute top-full right-0 left-0 mt-3" : "absolute right-0 bottom-full left-0 mb-2",
              )}
              aria-label="Agents"
            >
              <div className="flex items-center justify-between gap-3 px-1 pb-2">
                <div>
                  <h3 className="text-xs font-semibold">Agents</h3>
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    {profiles.length} agents · no limit — add as many as you need
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={addAgent}
                    aria-label="Add agent"
                    title="Add agent"
                    className="text-muted-foreground hover:bg-surface-2 hover:text-foreground rounded-md p-1.5 transition-colors disabled:opacity-35"
                  >
                    <Plus className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    aria-label="Close agents"
                    className="text-muted-foreground hover:bg-surface-2 hover:text-foreground rounded-md p-1.5 transition-colors"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              {teamWorkspaceId && teamRepositoryNames && teamRepositoryNames.length > 1 && (
                <div className="flex items-center gap-1.5 px-1 pb-2">
                  <span className="text-muted-foreground text-[10px]">Context</span>
                  {(
                    [
                      { mode: false, label: "This repo only" },
                      { mode: true, label: `Whole team · ${teamRepositoryNames.length} repos` },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={teamMode === option.mode}
                      onClick={() => setTeamMode(option.mode)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors",
                        teamMode === option.mode
                          ? "border-primary/50 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                {profiles.map((profile, index) => {
                  const expanded = expandedAgentId === profile.id;
                  return (
                    <article
                      key={profile.id}
                      className="border-border bg-surface rounded-lg border"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedAgentId(expanded ? null : profile.id)}
                        aria-expanded={expanded}
                        className="hover:bg-surface-2 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors"
                      >
                        <span className="text-primary flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold">
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[11px] font-medium">Agent {index + 1}</span>
                          <span className="text-muted-foreground block truncate text-[9px]">
                            {profile.name}
                          </span>
                        </span>
                        {expanded ? (
                          <ChevronDown className="text-muted-foreground size-3.5" />
                        ) : (
                          <ChevronRight className="text-muted-foreground size-3.5" />
                        )}
                      </button>

                      {expanded && (
                        <div className="space-y-2 px-3 pb-3">
                          <div className="flex items-center gap-2">
                            <input
                              value={profile.name}
                              maxLength={48}
                              onChange={(event) =>
                                updateProfile(profile.id, { name: event.target.value })
                              }
                              placeholder={`Agent ${index + 1} name`}
                              aria-label={`Agent ${index + 1} name`}
                              className="border-border bg-card min-w-0 flex-1 rounded-md border px-2 py-1.5 text-[10px] outline-none focus:border-primary"
                            />
                            <button
                              type="button"
                              disabled={profiles.length <= 1}
                              onClick={() => removeAgent(profile.id)}
                              aria-label={`Remove Agent ${index + 1}`}
                              title="Remove agent"
                              className="text-muted-foreground hover:text-destructive disabled:opacity-30 rounded-md p-1.5"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                          <textarea
                            value={profile.task}
                            maxLength={COWORK_MAX_TASK_CHARS}
                            onChange={(event) =>
                              updateProfile(profile.id, { task: event.target.value })
                            }
                            placeholder="What should this agent focus on?"
                            aria-label={`Agent ${index + 1} task`}
                            rows={2}
                            className="border-border bg-card w-full resize-y rounded-md border px-2 py-1.5 text-[10px] leading-relaxed outline-none focus:border-primary"
                          />
                          <div className="flex flex-wrap gap-1">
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
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </motion.section>
          )}
        </AnimatePresence>
        {menuOpen && (
          <button
            type="button"
            aria-label="Close Co Work options"
            onClick={() => {
              setMenuOpen(false);
              setFilesOpen(false);
              setScheduleOpen(false);
            }}
            className="fixed inset-0 z-20 cursor-default bg-transparent"
          />
        )}
        <AnimatePresence>
          {menuOpen && (
            <motion.div
              initial={{ opacity: 0, y: isEmpty ? -6 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: isEmpty ? -4 : 4 }}
              transition={SPRING_TACTILE}
              className={cn(
                "absolute left-0 z-30 w-[min(324px,calc(100vw-1.5rem))]",
                isEmpty ? "top-full mt-3" : "bottom-full mb-3",
              )}
            >
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#171b33]/95 shadow-2xl shadow-black/50 backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(true);
                    setMenuOpen(false);
                    setFilesOpen(false);
                    setScheduleOpen(false);
                    setError(null);
                  }}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-white/85 transition-colors hover:bg-white/5"
                >
                  <span>Agents</span>
                  <span className="flex items-center gap-1 text-[13px] text-white/45">
                    {profiles.length}
                    <ChevronRight className="size-3.5" />
                  </span>
                </button>

                <div className="flex w-full items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-white/5">
                  <button
                    type="button"
                    onClick={() => setJarvisState(!jarvis)}
                    aria-pressed={jarvis}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block text-[14px] text-white/85">Jarvis</span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-white/35">
                      Coordinator — mixes every agent report into one answer
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Toggle Jarvis synthesis"
                    aria-pressed={jarvis}
                    onClick={() => setJarvisState(!jarvis)}
                    className={cn(
                      "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                      jarvis ? "bg-indigo-400" : "bg-white/15",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 size-4 rounded-full bg-white transition-all",
                        jarvis ? "left-[18px]" : "left-0.5",
                      )}
                    />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setFilesOpen((value) => !value);
                    setScheduleOpen(false);
                  }}
                  aria-expanded={filesOpen}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-white/85 transition-colors hover:bg-white/5"
                >
                  <span>Files</span>
                  <ChevronRight
                    className={cn(
                      "size-3.5 text-white/45 transition-transform",
                      filesOpen && "rotate-90",
                    )}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setScheduleOpen((value) => !value);
                    setFilesOpen(false);
                  }}
                  aria-expanded={scheduleOpen}
                  className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-white/85 transition-colors hover:bg-white/5"
                >
                  <span>Schedule</span>
                  <span className="flex items-center gap-1 text-[13px] text-white/45">
                    {runMode === "deep" ? "Now · Deep" : "Now"}
                    <ChevronRight
                      className={cn("size-3.5 transition-transform", scheduleOpen && "rotate-90")}
                    />
                  </span>
                </button>

                <div className="flex w-full items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-white/5">
                  <button
                    type="button"
                    onClick={() => setCheckWithMeState(!checkWithMe)}
                    aria-pressed={checkWithMe}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block text-[14px] text-white/85">Check with me</span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-white/35">
                      {checkWithMe
                        ? "Pause after Jarvis for your review"
                        : "Hand the plan straight to Buildspace"}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Toggle check with me after Jarvis"
                    aria-pressed={checkWithMe}
                    onClick={() => setCheckWithMeState(!checkWithMe)}
                    className={cn(
                      "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                      checkWithMe ? "bg-indigo-400" : "bg-white/15",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 size-4 rounded-full bg-white transition-all",
                        checkWithMe ? "left-[18px]" : "left-0.5",
                      )}
                    />
                  </button>
                </div>
              </div>

              {filesOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_TACTILE}
                  className="mt-2 rounded-2xl border border-white/10 bg-[#171b33]/95 p-3 shadow-2xl shadow-black/50 backdrop-blur-xl"
                >
                  <p className="px-1 text-[12px] font-semibold text-white/85">
                    Files in scope
                    {scopedFilePaths.length > 0 && (
                      <span className="ml-1.5 font-normal text-white/40">
                        {scopedFilePaths.length}
                      </span>
                    )}
                  </p>
                  {scopedFilePaths.length ? (
                    <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto px-1">
                      {scopedFilePaths.slice(0, 14).map((path) => (
                        <li
                          key={path}
                          title={path}
                          className="truncate font-mono text-[11px] text-white/55"
                        >
                          {path}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-white/40">
                      Connect a repository to see the files the agents will read.
                    </p>
                  )}
                  <p className="mt-2 px-1 text-[10px] leading-snug text-white/30">
                    Agents cite these exact paths from repository evidence.
                  </p>
                </motion.div>
              )}

              {scheduleOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_TACTILE}
                  className="mt-2 rounded-2xl border border-white/10 bg-[#171b33]/95 p-3 shadow-2xl shadow-black/50 backdrop-blur-xl"
                >
                  <p className="px-1 text-[12px] font-semibold text-white/85">When agents run</p>
                  <div className="mt-2 space-y-1">
                    {(
                      [
                        [
                          "economy",
                          "Now · Economy",
                          "One batched call with the five-pillar evidence — fastest",
                        ],
                        [
                          "deep",
                          "Now · Deep",
                          "A separate call per agent — maximum depth, higher cost",
                        ],
                      ] as const
                    ).map(([mode, label, desc]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setRunMode(mode);
                          setScheduleOpen(false);
                        }}
                        aria-pressed={runMode === mode}
                        className={cn(
                          "flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors",
                          runMode === mode ? "bg-indigo-400/15" : "hover:bg-white/5",
                        )}
                      >
                        <span>
                          <span className="block text-[13px] font-medium text-white/85">
                            {label}
                          </span>
                          <span className="mt-0.5 block text-[10px] leading-snug text-white/35">
                            {desc}
                          </span>
                        </span>
                        {runMode === mode && (
                          <Check className="mt-0.5 size-4 shrink-0 text-indigo-300" />
                        )}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <div
          className={cn(
            "border-white/12 bg-[#141830]/90 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl transition-colors focus-within:border-indigo-300/40",
            question.includes("\n") ? "rounded-[26px] border" : "rounded-full border",
          )}
        >
          <div className="flex items-center gap-1 px-1.5 py-1.5">
            <button
              type="button"
              onClick={() => {
                setMenuOpen((value) => !value);
                if (menuOpen) {
                  setFilesOpen(false);
                  setScheduleOpen(false);
                }
              }}
              aria-label={menuOpen ? "Close Co Work options" : "Co Work options: agents, Jarvis, files, schedule"}
              aria-expanded={menuOpen}
              title="Agents, Jarvis, files, schedule"
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-full text-white/60 transition-colors hover:bg-white/5 hover:text-white",
                menuOpen && "bg-white/10 text-white",
              )}
            >
              <MoreHorizontal className="size-5" />
            </button>
            <textarea
              ref={composerRef}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void submit();
                }
              }}
              placeholder={
                isEmpty
                  ? "What should we do?"
                  : `Ask ${profiles.length} agent${profiles.length === 1 ? "" : "s"} about ${node.label}…`
              }
              rows={Math.min(6, Math.max(1, question.split("\n").length))}
              maxLength={4000}
              className="max-h-36 min-h-6 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[15px] leading-relaxed text-white/90 outline-none placeholder:text-white/30"
              aria-label="Task for Co Work agents"
            />
            <button
              type="submit"
              disabled={!canRun}
              aria-label={run?.status === "running" ? "Running" : "Run agents"}
              title={
                !realRepository
                  ? "Connect and ingest a real GitHub repository first"
                  : keyStatus.configured
                    ? "Run selected Co Work agents with your provider"
                    : "Run agents on deterministic pillar evidence (no key needed)"
              }
              className="grid size-10 shrink-0 place-items-center rounded-full text-indigo-950 shadow-[0_8px_24px_-8px_rgba(129,140,248,0.9)] transition-transform hover:scale-105 disabled:opacity-35 disabled:hover:scale-100"
              style={{
                background: "linear-gradient(135deg, #c7d2fe 0%, #a5b4fc 45%, #f5d0fe 100%)",
              }}
            >
              {run?.status === "running" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ArrowUp className="size-5" strokeWidth={2.4} />
              )}
            </button>
          </div>
        </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-1">
            <button
              type="button"
              onClick={() => {
                setEditing((value) => !value);
                setError(null);
              }}
              aria-label={editing ? "Close agent settings" : "Manage agents"}
              title="Edit your agents' roles and instructions"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors",
                editing
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="size-3.5" />
              {profiles.length} agent{profiles.length === 1 ? "" : "s"}
              <Plus className="ml-0.5 size-3.5 opacity-70" />
            </button>
            <div
              className="inline-flex rounded-full border border-white/10 bg-white/[0.03] p-0.5 text-[10px] backdrop-blur"
              role="radiogroup"
              aria-label="Token mode"
            >
              {(["economy", "deep"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={runMode === mode}
                  onClick={() => setRunMode(mode)}
                  title={
                    mode === "economy"
                      ? "One batched call with the five-pillar evidence"
                      : "A separate call per agent — maximum depth, higher cost"
                  }
                  className={cn(
                    "relative rounded-full px-2.5 py-1 font-semibold transition-colors",
                    runMode === mode
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {runMode === mode && (
                    <motion.span
                      layoutId="cowork-mode-bg"
                      transition={SPRING_BOUNCY}
                      className="bg-primary/15 absolute inset-0 rounded-full"
                    />
                  )}
                  <span className="relative z-10">{mode === "economy" ? "Economy" : "Deep mode"}</span>
                </button>
              ))}
            </div>
            <span className="flex-1" />
            {isEmpty && (
              <span className="text-[10px] text-white/25">Enter to run · Shift+Enter for a new line</span>
            )}
          </div>
      </form>
    </div>
  );
}

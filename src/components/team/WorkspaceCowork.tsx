import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Sparkles, Shield, Globe, Users, BarChart3, ChevronDown, Send, X, Settings } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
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
 * Magic Co Work: Stunningly beautiful AI collaboration.
 * One prompt, multiple agents, shared context - pure magic.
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

type AgentConfig = {
  label: string;
  icon: string;
  gradient: string;
  description: string;
  color: string;
};

/**
 * Card presentation for BOTH agent families this view mixes:
 *  - native CLI agents (claude/codex/…): open an interactive NativeAgentRoom
 *  - CoWork pillar specialists (system-archaeologist/…): the DEFAULT_COWORK_AGENTS
 *    a team run actually executes
 * The redesign keyed this map by native ids only while iterating the
 * specialist roster, so every lookup was undefined and the tab crashed
 * on mount. Keyed by string now, with a fallback for any future roster.
 */
const AGENT_CONFIG: Record<string, AgentConfig> = {
  claude: { label: "Claude", icon: "🧠", gradient: "from-pink-500 to-rose-500", description: "Deep reasoning & analysis", color: "bg-pink-500/10 border-pink-500/20" },
  codex: { label: "Codex", icon: "⚡", gradient: "from-cyan-500 to-blue-500", description: "Code generation & tasks", color: "bg-cyan-500/10 border-cyan-500/20" },
  cursor: { label: "Cursor", icon: "🎯", gradient: "from-violet-500 to-fuchsia-500", description: "Precise edits & navigation", color: "bg-violet-500/10 border-violet-500/20" },
  gemini: { label: "Gemini", icon: "✨", gradient: "from-teal-500 to-emerald-500", description: "Massive context & multimodal", color: "bg-teal-500/10 border-teal-500/20" },
  qwen: { label: "Qwen", icon: "🔮", gradient: "from-orange-500 to-amber-500", description: "Fast & efficient reasoning", color: "bg-orange-500/10 border-orange-500/20" },
  opencode: { label: "OpenCode", icon: "🛠️", gradient: "from-indigo-500 to-purple-500", description: "Open source agent power", color: "bg-indigo-500/10 border-indigo-500/20" },
  "system-archaeologist": { label: "System Archaeologist", icon: "🔍", gradient: "from-amber-500 to-orange-600", description: "Design intent & history", color: "bg-amber-500/10 border-amber-500/20" },
  "defect-hunter": { label: "Defect Hunter", icon: "🎯", gradient: "from-rose-500 to-red-600", description: "Logic defects & risky paths", color: "bg-rose-500/10 border-rose-500/20" },
  "solution-architect": { label: "Solution Architect", icon: "🏗️", gradient: "from-emerald-500 to-teal-600", description: "Smallest safe solution", color: "bg-emerald-500/10 border-emerald-500/20" },
};

const FALLBACK_AGENT_CONFIG: AgentConfig = {
  label: "Agent",
  icon: "🤖",
  gradient: "from-primary to-accent",
  description: "Co Work agent",
  color: "bg-primary/10 border-primary/20",
};

const NATIVE_AGENT_IDS: AgentId[] = ["claude", "codex", "cursor", "gemini", "qwen", "opencode"];

function shortRepo(name: string) {
  return name.includes("/") ? (name.split("/").slice(1).join("/") ?? name) : name;
}

const INITIAL_AGENT_RUNS = Object.fromEntries(
  DEFAULT_COWORK_AGENTS.map((p) => [p.id, { status: "queued" as const }])
);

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
  const [agentRuns, setAgentRuns] = useState<Record<string, AgentRun>>(INITIAL_AGENT_RUNS);
  const [synthesis, setSynthesis] = useState("");
  const [error, setError] = useState("");
  const [sourceCount, setSourceCount] = useState(0);
  const [activeAgent, setActiveAgent] = useState<AgentId | null>(null);
  const [selectedAgents, setSelectedAgents] = useState<string[]>(
    DEFAULT_COWORK_AGENTS.map((p) => p.id),
  );
  const [runAgents, setRunAgents] = useState(DEFAULT_COWORK_AGENTS);
  const [showResults, setShowResults] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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
    return () => { live = false; };
  }, []);

  const toggleAgent = (id: string) => {
    setSelectedAgents((current) =>
      current.includes(id) ? current.filter((s) => s !== id) : [...current, id],
    );
  };

  const resetForNewRun = () => {
    setAgentRuns(INITIAL_AGENT_RUNS);
    setSynthesis("");
    setError("");
    setSourceCount(0);
    setShowResults(false);
  };

  async function run() {
    if (!repo || !task.trim() || running) return;
    const runAgentsList = DEFAULT_COWORK_AGENTS.filter((p) => selectedAgents.includes(p.id));
    if (!runAgentsList.length) {
      setError("Choose at least one agent to run.");
      setShowResults(true);
      return;
    }
    setRunAgents(runAgentsList);
    
    resetForNewRun();
    setRunning(true);
    setShowResults(true);
    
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
              agents: runAgentsList,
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
        const reports = runAgentsList.map((profile) => {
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
          agents: runAgentsList,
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
    <div className="mx-auto max-w-4xl space-y-8 py-4">
      {/* Hero Section */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="text-center space-y-3"
      >
        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight bg-gradient-to-r from-foreground via-foreground/80 to-muted-foreground bg-clip-text text-transparent">
          Co Work
        </h1>
        <p className="text-lg sm:text-xl text-muted-foreground/80 max-w-2xl mx-auto">
          One question. Multiple brilliant minds. One unified answer.
        </p>
      </motion.div>

      {/* Main Composer Card */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-3xl border border-border/50 bg-gradient-to-br from-background to-background/50 backdrop-blur-xl shadow-2xl"
      >
        {/* Subtle background glow */}
        <div className="absolute inset-0 bg-gradient-to-br from-pink-500/5 via-transparent to-cyan-500/5 pointer-events-none" />
        
        <div className="relative p-6 sm:p-8 space-y-6">
          {/* Agent Selection - Beautiful Cards */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-muted-foreground/70 tracking-wider uppercase">
                Choose your collaborators
              </h2>
              <span className="text-xs text-muted-foreground/50">
                {selectedAgents.length} of {DEFAULT_COWORK_AGENTS.length} agents ready
              </span>
            </div>
            
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3" role="group" aria-label="AI Agents">
              {DEFAULT_COWORK_AGENTS.map((profile, index) => {
                const config = AGENT_CONFIG[profile.id] ?? FALLBACK_AGENT_CONFIG;
                const run = agentRuns[profile.id];
                const isRunning = run?.status === "running";
                const isComplete = run?.status === "complete";
                const isError = run?.status === "error";
                
                return (
                  <motion.button
                    key={profile.id}
                    type="button"
                    onClick={() => toggleAgent(profile.id)}
                    aria-pressed={selectedAgents.includes(profile.id)}
                    title={selectedAgents.includes(profile.id) ? "Click to exclude this agent from the run" : "Click to include this agent in the run"}
                    disabled={!repo}
                    className={`relative group overflow-hidden rounded-2xl border p-4 transition-all duration-300 
                      ${config.color} 
                      hover:border-primary/30 hover:shadow-lg hover:shadow-primary/10
                      disabled:opacity-50 disabled:hover:shadow-none
                      ${isRunning ? "ring-2 ring-primary/50 animate-pulse" : ""}
                      ${isComplete ? "border-green-500/30 bg-green-500/5" : ""}
                      ${isError ? "border-rose-500/30 bg-rose-500/5" : ""}
                      ${selectedAgents.includes(profile.id) ? "ring-2 ring-primary/40" : "opacity-60"}
                    `}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: 0.15 + index * 0.05, ease: [0.16, 1, 0.3, 1] }}
                    whileHover={{ y: -2, scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <div className="absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-primary/5 opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                    
                    <div className="relative flex flex-col items-center text-center space-y-3">
                      {/* Agent Icon with Gradient */}
                      <div className={`relative w-14 h-14 rounded-2xl flex items-center justify-center text-2xl 
                        bg-gradient-to-br ${config.gradient} shadow-lg shadow-black/20`}>
                        <span className="text-3xl">{config.icon}</span>
                        {/* Status indicator */}
                        <AnimatePresence mode="popLayout">
                          {isRunning && (
                            <motion.div
                              initial={{ scale: 0, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0, opacity: 0 }}
                              className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-primary border-2 border-background animate-pulse"
                            >
                              <LoaderCircle className="w-3 h-3 mx-auto my-1 text-primary-foreground" />
                            </motion.div>
                          )}
                          {isComplete && !isRunning && (
                            <motion.div
                              initial={{ scale: 0, opacity: 0, rotate: -45 }}
                              animate={{ scale: 1, opacity: 1, rotate: 0 }}
                              className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-green-500 border-2 border-background"
                            >
                              <Shield className="w-3 h-3 mx-auto my-1 text-green-50" />
                            </motion.div>
                          )}
                          {isError && (
                            <motion.div
                              initial={{ scale: 0, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-rose-500 border-2 border-background"
                            >
                              <X className="w-3 h-3 mx-auto my-1 text-rose-50" />
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                      
                      <div className="space-y-1">
                        <h3 className="font-semibold text-foreground text-base">{config.label}</h3>
                        <p className="text-xs text-muted-foreground/70">{config.description}</p>
                      </div>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Native agent rooms: interactive CLIs on the sandbox host, per repo */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground/70">Open a native agent room:</span>
            {NATIVE_AGENT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveAgent(id)}
                disabled={!repo}
                className="flex items-center gap-1.5 rounded-full border border-border/30 bg-background/50 px-3 py-1.5 text-xs font-medium transition-colors hover:border-primary/40 disabled:opacity-50"
              >
                {AGENT_CONFIG[id]?.icon} {AGENT_CONFIG[id]?.label}
              </button>
            ))}
          </div>

          {/* Divider */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border/30" />
            </div>
            <div className="relative flex justify-center text-xs text-muted-foreground/50 px-4">
              <span className="bg-background px-2">Your Question</span>
            </div>
          </div>

          {/* Prompt Area - Elegant & Focused */}
          <div className="space-y-4">
            <div className="relative">
              <textarea
                ref={textareaRef}
                value={task}
                onChange={(event) => setTask(event.target.value)}
                maxLength={4000}
                rows={4}
                placeholder={`Ask anything about ${repo ? shortRepo(repo) : "your code"} — Napier reads ${perspective.name.toLowerCase()} signals and code to answer.`}
                aria-label="What should we look into?"
                className="w-full resize-none bg-background/50 border border-border/30 rounded-2xl px-5 py-4 text-base leading-relaxed outline-none placeholder:text-muted-foreground/40 transition-all duration-200 
                  focus:border-primary/50 focus:ring-2 focus:ring-primary/20 focus:bg-background
                  hover:border-border/50"
                style={{ minHeight: "100px" }}
              />
              {task.length > 0 && (
                <div className="absolute bottom-3 right-3 text-xs text-muted-foreground/40">
                  {task.length}/4000
                </div>
              )}
            </div>

            {/* Context & Actions */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 w-full sm:w-auto">
                {/* Repository Selector - Beautiful Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setRepoOpen((v) => !v)}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border/30 bg-background/50 text-sm font-medium text-foreground hover:border-primary/30 hover:bg-background transition-all duration-200"
                  >
                    <Globe className="w-4 h-4 text-muted-foreground/60" />
                    <span className="font-mono text-sm">{shortRepo(repo)}</span>
                    <ChevronDown className={`w-4 h-4 text-muted-foreground/60 transition-transform duration-200 ${repoOpen ? "rotate-180" : ""}`} />
                  </button>
                  
                  <AnimatePresence>
                    {repoOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: -10, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -10, scale: 0.98 }}
                        className="absolute top-full left-0 z-50 mt-2 w-72 max-h-64 overflow-y-auto rounded-2xl border border-border/30 bg-background p-2 shadow-2xl"
                        role="listbox"
                      >
                        {repoNames.map((name) => (
                          <motion.button
                            key={name}
                            type="button"
                            onClick={() => {
                              setRepo(name);
                              setRepoOpen(false);
                            }}
                            className={`w-full truncate rounded-xl px-3 py-2.5 text-left text-sm font-mono transition-all duration-150 ${
                              name === repo 
                                ? "bg-primary/10 text-primary font-medium" 
                                : "hover:bg-surface-2 text-foreground/80"
                            }`}
                            role="option"
                            aria-selected={name === repo}
                            whileHover={{ x: 4 }}
                          >
                            {name}
                          </motion.button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Key Status */}
                {!keyStatus?.configured && (
                  <button
                    onClick={openApiSettings}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs text-amber-400 bg-amber-500/10 border border-amber-500/20 hover:bg-amber-500/20 transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Add API key for AI reasoning
                  </button>
                )}
              </div>

              {/* Run Button - The Magic Button */}
              <motion.button
                type="button"
                onClick={() => void run()}
                disabled={running || !task.trim() || !repo}
                className={`relative flex items-center gap-2 px-6 py-3 rounded-2xl font-semibold text-base 
                  bg-gradient-to-r from-pink-500 to-cyan-500 text-primary-foreground shadow-xl shadow-pink-500/25
                  hover:shadow-2xl hover:shadow-pink-500/35 hover:scale-[1.02]
                  active:scale-[0.98]
                  disabled:opacity-50 disabled:hover:scale-100 disabled:hover:shadow-xl
                  transition-all duration-300 ease-out`}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.96 }}
              >
                <AnimatePresence mode="wait">
                  {running ? (
                    <motion.div
                      key="running"
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.8 }}
                      className="flex items-center gap-2"
                    >
                      <LoaderCircle className="w-5 h-5 animate-spin" />
                      <span>Working…</span>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="run"
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      className="flex items-center gap-2"
                    >
                      <Sparkles className="w-5 h-5" />
                      <span>Run</span>
                    </motion.div>
                  )}
                </AnimatePresence>
                
                {/* Stop button when running */}
                {running && (
                  <motion.button
                    type="button"
                    onClick={() => abortRef.current?.abort("Stopped by the user.")}
                    className="absolute -right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-xl bg-background/80 text-muted-foreground hover:bg-background hover:text-rose-400 transition-colors"
                    aria-label="Stop"
                  >
                    <X className="w-4 h-4" />
                  </motion.button>
                )}
              </motion.button>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Results Section - Beautiful & Expansive */}
      <AnimatePresence>
        {hasResult && (
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-6"
          >
            {/* Results Header */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center">
                  <Shield className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold tracking-tight">Answers</h2>
                  <p className="text-sm text-muted-foreground/70">
                    {sourceCount} source file{sourceCount === 1 ? "" : "s"} analyzed · {runAgents.length} agents collaborated
                  </p>
                </div>
              </div>
              
              {error && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm"
                >
                  <X className="w-4 h-4 flex-shrink-0" />
                  <span>{error}</span>
                </motion.div>
              )}
            </motion.div>

            {/* Agent Results Grid */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {runAgents.map((profile, index) => {
                const result = agentRuns[profile.id];
                const config = AGENT_CONFIG[profile.id] ?? FALLBACK_AGENT_CONFIG;
                const status = result?.status ?? "queued";
                
                return (
                  <motion.article
                    key={profile.id}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: 0.2 + index * 0.08, ease: [0.16, 1, 0.3, 1] }}
                    className={`relative overflow-hidden rounded-2xl border p-5 transition-all duration-300
                      ${config.color}
                      ${status === "running" ? "border-primary/30 animate-pulse" : ""}
                      ${status === "complete" ? "border-green-500/30" : ""}
                      ${status === "error" ? "border-rose-500/30" : ""}
                      ${status === "queued" ? "opacity-60" : ""}
                    `}
                  >
                    {/* Status Badge */}
                    <div className="absolute top-4 right-4">
                      <AnimatePresence mode="popLayout">
                        {status === "running" && (
                          <motion.span
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary"
                          >
                            <LoaderCircle className="w-3 h-3 animate-spin" />
                            Working
                          </motion.span>
                        )}
                        {status === "complete" && (
                          <motion.span
                            initial={{ opacity: 0, scale: 0.8, rotate: -45 }}
                            animate={{ opacity: 1, scale: 1, rotate: 0 }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-500/10 text-green-400"
                          >
                            <Shield className="w-3 h-3" />
                            Complete
                          </motion.span>
                        )}
                        {status === "error" && (
                          <motion.span
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-500/10 text-rose-400"
                          >
                            <X className="w-3 h-3" />
                            Error
                          </motion.span>
                        )}
                        {status === "queued" && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-muted/30 text-muted-foreground/60">
                            <span className="w-2 h-2 rounded-full bg-muted-foreground/40" />
                            Waiting
                          </span>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Agent Header */}
                    <div className="flex items-center gap-3 mb-4">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-2xl bg-gradient-to-br ${config.gradient} shadow-lg`}>
                        {config.icon}
                      </div>
                      <div>
                        <h3 className="font-semibold text-foreground">{config.label}</h3>
                        <p className="text-xs text-muted-foreground/60">{config.description}</p>
                      </div>
                    </div>

                    {/* Answer Content */}
                    <AnimatePresence mode="popLayout">
                      {status === "complete" && result?.plainAnswer && (
                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          className="prose prose-sm prose-muted max-w-none text-sm leading-relaxed"
                        >
                          {result.plainAnswer}
                        </motion.div>
                      )}
                      {status === "error" && result?.error && (
                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="text-rose-400 text-sm p-3 rounded-xl bg-rose-500/10"
                        >
                          {result.error}
                        </motion.div>
                      )}
                      {status === "running" && (
                        <motion.div
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          className="text-center py-8 text-muted-foreground/50"
                        >
                          <LoaderCircle className="w-8 h-8 mx-auto mb-3 animate-spin text-primary/50" />
                          <p className="text-sm">Thinking…</p>
                        </motion.div>
                      )}
                      {status === "queued" && (
                        <div className="text-center py-8 text-muted-foreground/40">
                          <div className="w-8 h-8 mx-auto mb-3 rounded-full border-2 border-muted/30 border-t-primary/30 animate-spin" />
                          <p className="text-sm">Waiting for turn…</p>
                        </div>
                      )}
                    </AnimatePresence>
                  </motion.article>
                );
              })}
            </div>

            {/* Synthesis - The Unified Answer */}
            {synthesis && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
                className="relative overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-primary/5 to-primary/10 p-6"
              >
                <div className="absolute inset-0 bg-gradient-to-r from-pink-500/10 via-transparent to-cyan-500/10" />
                <div className="relative flex items-start gap-4">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-pink-500 to-cyan-500 flex items-center justify-center flex-shrink-0">
                    <Sparkles className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-semibold text-foreground mb-2">Unified Synthesis</h3>
                    <p className="prose prose-sm prose-muted max-w-none whitespace-pre-wrap text-base leading-relaxed">
                      {synthesis}
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Empty State - Beautiful nudge */}
      {!hasResult && !running && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="text-center py-16 px-6 rounded-3xl border border-border/30 bg-background/50"
        >
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-pink-500/20 to-cyan-500/20 flex items-center justify-center">
            <Sparkles className="w-8 h-8 text-gradient from-pink-500 to-cyan-500" />
          </div>
          <h3 className="text-xl font-semibold mb-2">Ready when you are</h3>
          <p className="text-muted-foreground/70 max-w-md mx-auto">
            Ask a question above and watch multiple AI agents collaborate to give you the best possible answer.
          </p>
        </motion.div>
      )}
    </div>
  );
}
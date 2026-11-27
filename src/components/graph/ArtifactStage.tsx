import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { plainEnglish, workFileText, type AgentWorkArtifact } from "@/lib/agent-work";

export type StageAgent = {
  id: string;
  name: string;
  task?: string | undefined;
  status: "queued" | "running" | "complete" | "failed" | "error";
  answer?: string | undefined;
  plainAnswer?: string | undefined;
  work?: AgentWorkArtifact | undefined;
  error?: string | undefined;
};

type Tab = "answer" | "evidence" | "code" | "file";

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * The artifact is the centre of the Co Work experience: one stage, one named
 * agent at a time, and real actions on what that agent produced.
 */
export function ArtifactStage({
  agents,
  question,
  onFollowUp,
  teamWorkspaceId,
}: {
  agents: StageAgent[];
  question: string;
  onFollowUp?: (question: string) => void;
  teamWorkspaceId?: string | undefined;
}) {
  const completedIds = agents.filter((agent) => agent.answer).map((agent) => agent.id);
  const [activeId, setActiveId] = useState(completedIds[0] ?? agents[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("answer");
  const [code, setCode] = useState("");
  const [targetPath, setTargetPath] = useState("");
  const [copied, setCopied] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const active = agents.find((agent) => agent.id === activeId) ?? agents[0];
  const artifact = active?.work;
  const answer = active?.answer ?? "";
  const lines = useMemo(() => code.split("\n").length, [code]);

  useEffect(() => {
    const first = agents.find((agent) => agent.answer)?.id ?? agents[0]?.id;
    if (first) setActiveId(first);
  }, [agents]);

  useEffect(() => {
    setCode(artifact?.code[0] ?? "");
    setTargetPath(artifact?.targetPath ?? "");
    setSaved(false);
    setError("");
    setTab("answer");
  }, [artifact]);

  if (!active) return null;

  const copy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(""), 1400);
    } catch {
      setCopied("");
    }
  };

  const saveDraft = async () => {
    if (!teamWorkspaceId || !artifact?.repository || !targetPath || !code) return;
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(teamWorkspaceId)}/drafts/from-artifact`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            repository: artifact.repository,
            path: targetPath,
            prompt: `${active.name}: ${question.slice(0, 3000)}`.slice(0, 4000),
            after: code,
          }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not save this artifact.");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this artifact.");
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "answer", label: "Answer" },
    { id: "evidence", label: "Evidence" },
    { id: "code", label: "Code" },
    { id: "file", label: "Work file" },
  ];

  return (
    <section className="border-primary/25 bg-card/60 animate-rise min-w-0 rounded-2xl border p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-primary font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">
          Artifacts
        </span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]">
          Built for “{question.slice(0, 90)}”
        </span>
        {onFollowUp && (
          <button
            type="button"
            onClick={() => onFollowUp(`${active.name}, follow up on: ${question}`)}
            className="border-primary/30 bg-primary/10 text-primary inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium"
          >
            Ask a follow-up <ArrowRight className="size-3" />
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            onClick={() => setActiveId(agent.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors",
              agent.id === active.id
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
            )}
          >
            {agent.status === "complete" ? (
              <CheckCircle2 className="size-3" />
            ) : agent.status === "failed" || agent.status === "error" ? (
              <AlertCircle className="size-3" />
            ) : agent.status === "running" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span className="size-1.5 rounded-full bg-current opacity-50" />
            )}
            {agent.name}
          </button>
        ))}
      </div>

      <div className="border-border/70 mt-3 border-t pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{active.name} · work file</h3>
            <p className="text-muted-foreground mt-0.5 text-[10px]">
              {active.task ? `Task: ${active.task.slice(0, 120)}` : "Specialist agent"}
            </p>
          </div>
          <div className="flex gap-1">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-[10px] transition-colors",
                  tab === item.id
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {tab === "answer" && (
          <div className="mt-3">
            <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
              {(active.plainAnswer ?? answer) || active.error || "Waiting for this agent…"}
            </p>
            <button
              type="button"
              onClick={() => void copy(active.plainAnswer ?? answer, "answer")}
              className="border-border bg-background/60 mt-3 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
            >
              <Copy className="size-3" /> {copied === "answer" ? "Copied" : "Copy answer"}
            </button>
          </div>
        )}

        {tab === "evidence" && (
          <div className="mt-3 space-y-2">
            {artifact?.evidence.length ? (
              artifact.evidence.map((item) => (
                <div key={item.pillar} className="border-border bg-background/60 rounded-lg border p-2.5">
                  <p className="text-primary font-mono text-[10px] uppercase">{item.pillar}</p>
                  <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">{item.summary}</p>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground text-[11px]">
                No structured evidence was supplied to this agent.
              </p>
            )}
            {!!artifact?.sources.length && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {artifact.sources.map((path) => (
                  <span key={path} className="border-border bg-background/60 rounded border px-1.5 py-1 font-mono text-[9px]">
                    {path}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "code" && (
          <div className="mt-3 space-y-2">
            {artifact?.code.length ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={targetPath}
                    onChange={(event) => setTargetPath(event.target.value)}
                    placeholder="src/path/to/file.ts"
                    aria-label="Target file"
                    className="border-border bg-background min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[10px] outline-none focus:border-primary"
                  />
                  <span className="text-muted-foreground text-[10px]">{lines} lines</span>
                </div>
                <textarea
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  spellCheck={false}
                  className="border-border bg-background min-h-52 w-full rounded-xl border p-3 font-mono text-[11px] leading-relaxed outline-none focus:border-primary"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copy(code, "code")}
                    className="border-border bg-background/60 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
                  >
                    <Copy className="size-3" /> {copied === "code" ? "Copied" : "Copy code"}
                  </button>
                  <button
                    type="button"
                    onClick={() => download(targetPath.split("/").pop() || "artifact.txt", code)}
                    className="border-border bg-background/60 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
                  >
                    <Download className="size-3" /> Download
                  </button>
                  {teamWorkspaceId && artifact?.repository && (
                    <button
                      type="button"
                      onClick={() => void saveDraft()}
                      disabled={saving || !code || !targetPath}
                      className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[10px] font-semibold disabled:opacity-50"
                    >
                      <Sparkles className="size-3" />
                      {saving ? "Saving…" : saved ? "Saved as draft" : "Save as draft"}
                    </button>
                  )}
                  {saved && <span className="text-emerald-500 text-[10px]">Open the Coding tab to review it.</span>}
                  {error && <span className="text-destructive text-[10px]">{error}</span>}
                </div>
              </>
            ) : (
              <div>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  This agent produced analysis, not code. Its evidence is in the Evidence tab.
                </p>
                <button
                  type="button"
                  onClick={() => setTab("evidence")}
                  className="border-border bg-background/60 mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
                >
                  See evidence <ArrowRight className="size-3" />
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "file" && (
          <div className="mt-3">
            <pre className="border-border bg-background max-h-72 overflow-auto rounded-xl border p-3 font-mono text-[10px] leading-relaxed whitespace-pre-wrap">
              {artifact ? workFileText(artifact, answer) : plainEnglish(answer)}
            </pre>
            <button
              type="button"
              onClick={() => void copy(artifact ? workFileText(artifact, answer) : answer, "file")}
              className="border-border bg-background/60 mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
            >
              <Copy className="size-3" /> {copied === "file" ? "Copied" : "Copy work file"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

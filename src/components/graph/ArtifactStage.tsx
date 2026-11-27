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

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * One adaptive artifact view. The answer, its proof and the next action are
 * always visible together — the user never has to choose a tab or a mode.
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
  const finished = useMemo(() => agents.filter((agent) => agent.answer), [agents]);
  const [activeId, setActiveId] = useState(finished[0]?.id ?? agents[0]?.id ?? "");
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
  const showChips = finished.length > 1;

  useEffect(() => {
    const first = finished[0]?.id ?? agents[0]?.id;
    if (first) setActiveId(first);
  }, [agents, finished]);

  useEffect(() => {
    setCode(artifact?.code[0] ?? "");
    setTargetPath(artifact?.targetPath ?? "");
    setSaved(false);
    setError("");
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

  const workFile = artifact ? workFileText(artifact, answer) : plainEnglish(answer);

  return (
    <section className="border-primary/25 bg-card/60 animate-rise min-w-0 rounded-2xl border p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-primary font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">
          Artifact
        </span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]">
          {active.name} · “{question.slice(0, 80)}”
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

      {showChips && (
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
      )}

      <div className="border-border/70 mt-3 border-t pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{active.name}</h3>
          {active.task && (
            <p className="text-muted-foreground min-w-0 flex-1 truncate text-right text-[10px]">
              {active.task.slice(0, 120)}
            </p>
          )}
        </div>

        <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-wrap">
          {(active.plainAnswer ?? answer) || active.error || "Waiting for this agent…"}
        </p>
        <button
          type="button"
          onClick={() => void copy(active.plainAnswer ?? answer, "answer")}
          className="text-muted-foreground hover:text-foreground mt-2 inline-flex items-center gap-1.5 text-[10px]"
        >
          <Copy className="size-3" /> {copied === "answer" ? "Copied" : "Copy answer"}
        </button>

        {!!artifact?.evidence.length && (
          <div className="border-border/70 mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2.5">
            {artifact.evidence.map((item) => (
              <span key={item.pillar} className="text-muted-foreground text-[10px]">
                <span className="text-foreground font-medium">{item.pillar}</span> ·{" "}
                {item.summary.slice(0, 90)}
              </span>
            ))}
          </div>
        )}
        {!!artifact?.sources.length && (
          <div className="mt-2 flex flex-wrap gap-1">
            {artifact.sources.slice(0, 6).map((path) => (
              <span key={path} className="border-border bg-background/60 rounded border px-1.5 py-0.5 font-mono text-[9px]">
                {path}
              </span>
            ))}
          </div>
        )}

        {!!artifact?.code.length && (
          <div className="border-border/70 mt-3 space-y-2 border-t pt-3">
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
              className="border-border bg-background min-h-44 w-full rounded-xl border p-3 font-mono text-[11px] leading-relaxed outline-none focus:border-primary"
            />
            <div className="flex flex-wrap items-center gap-2">
              {teamWorkspaceId && artifact.repository && (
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
              <button
                type="button"
                onClick={() => void copy(code, "code")}
                className="border-border bg-background/60 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
              >
                <Copy className="size-3" /> {copied === "code" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() => download(targetPath.split("/").pop() || "artifact.txt", code)}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 px-1 py-1.5 text-[10px]"
              >
                <Download className="size-3" /> Download
              </button>
              {saved && <span className="text-emerald-500 text-[10px]">Open the Coding tab to review it.</span>}
              {error && <span className="text-destructive text-[10px]">{error}</span>}
            </div>
          </div>
        )}

        <details className="border-border/70 mt-3 border-t pt-2.5">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-[10px]">
            Full work file
          </summary>
          <div className="mt-2">
            <pre className="border-border bg-background max-h-60 overflow-auto rounded-xl border p-3 font-mono text-[10px] leading-relaxed whitespace-pre-wrap">
              {workFile}
            </pre>
            <button
              type="button"
              onClick={() => void copy(workFile, "file")}
              className="border-border bg-background/60 mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px]"
            >
              <Copy className="size-3" /> {copied === "file" ? "Copied" : "Copy work file"}
            </button>
          </div>
        </details>
      </div>
    </section>
  );
}

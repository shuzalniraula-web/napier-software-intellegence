import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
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

function StatusIcon({ status }: { status: StageAgent["status"] }) {
  if (status === "complete") return <CheckCircle2 className="text-primary size-3 shrink-0" />;
  if (status === "failed" || status === "error")
    return <AlertCircle className="text-destructive size-3 shrink-0" />;
  if (status === "running") return <Loader2 className="text-primary size-3 shrink-0 animate-spin" />;
  return <span className="size-1.5 shrink-0 rounded-full bg-current opacity-40" />;
}

/** Small card: the artifact's identity and a two-line preview, nothing else. */
function ArtifactCard({
  agent,
  open,
  onOpen,
}: {
  agent: StageAgent;
  open: boolean;
  onOpen: () => void;
}) {
  const preview = agent.plainAnswer ?? agent.answer ?? agent.error ?? "Waiting for this agent…";
  const evidence = agent.work?.evidence.length ?? 0;
  const sources = agent.work?.sources.length ?? 0;
  const code = agent.work?.code.length ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "border-border bg-background/60 hover:border-primary/40 min-w-0 w-full rounded-xl border p-2.5 text-left transition-colors",
        open && "border-primary/40 bg-primary/5",
      )}
    >
      <div className="flex items-center gap-1.5">
        <StatusIcon status={agent.status} />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">{agent.name}</span>
        <span className="text-muted-foreground text-[9px] uppercase">{agent.status}</span>
        <ChevronDown className={cn("text-muted-foreground size-3 transition-transform", open && "rotate-180")} />
      </div>
      <p className="text-muted-foreground mt-1 line-clamp-2 text-[10px] leading-relaxed">{preview}</p>
      {agent.answer && (
        <div className="text-muted-foreground mt-1.5 flex flex-wrap gap-x-2.5 text-[9px]">
          <span>{evidence} evidence</span>
          <span>{sources} files</span>
          {code > 0 && <span>{code} code</span>}
        </div>
      )}
    </button>
  );
}

/** Opened artifact: long content lives here, only when the user asks for it. */
function ArtifactDetail({
  agent,
  question,
  onFollowUp,
  teamWorkspaceId,
}: {
  agent: StageAgent;
  question: string;
  onFollowUp?: (question: string) => void;
  teamWorkspaceId?: string | undefined;
}) {
  const artifact = agent.work;
  const answer = agent.answer ?? "";
  const [code, setCode] = useState(artifact?.code[0] ?? "");
  const [targetPath, setTargetPath] = useState(artifact?.targetPath ?? "");
  const [copied, setCopied] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [guard, setGuard] = useState<{
    verdict: string;
    score: number;
    deployable: boolean;
    reasons: string[];
    limits: string[];
  } | null>(null);
  const [draftId, setDraftId] = useState("");
  const [prNumber, setPrNumber] = useState("");
  const [delivered, setDelivered] = useState("");
  const [delivering, setDelivering] = useState(false);

  useEffect(() => {
    setCode(artifact?.code[0] ?? "");
    setTargetPath(artifact?.targetPath ?? "");
    setSaved(false);
    setError("");
    setGuard(null);
    setDraftId("");
    setDelivered("");
  }, [artifact]);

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
        `/api/team/workspaces/${encodeURIComponent(teamWorkspaceId)}/drafts/act`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            repository: artifact.repository,
            path: targetPath,
            prompt: `${agent.name}: ${question.slice(0, 3000)}`.slice(0, 4000),
            after: code,
          }),
        },
      );
      const data = (await response.json()) as {
        error?: string;
        blocked?: boolean;
        draft?: { id: string };
        review?: {
          verdict: string;
          score: number;
          deployable: boolean;
          reasons: string[];
          limits: string[];
        };
      };
      if (!response.ok) throw new Error(data.error ?? "Could not act on this artifact.");
      if (data.review) setGuard(data.review);
      if (data.blocked) {
        setError("Blocked by the safety guard. Fix the issues below before saving.");
        return;
      }
      if (data.draft?.id) setDraftId(data.draft.id);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this artifact.");
    } finally {
      setSaving(false);
    }
  };

  const deliver = async (mode: "pr" | "slack") => {
    if (!teamWorkspaceId || !draftId) return;
    setDelivering(true);
    setError("");
    setDelivered("");
    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(teamWorkspaceId)}/deliveries`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            draftId,
            ...(mode === "pr" ? { pullNumber: Number(prNumber) } : { slack: true }),
          }),
        },
      );
      const data = (await response.json()) as {
        error?: string;
        prCommented?: boolean;
        slackPosted?: boolean;
      };
      if (!response.ok) throw new Error(data.error ?? "Could not deliver this artifact.");
      setDelivered(
        mode === "pr"
          ? data.prCommented
            ? "Commented on PR"
            : "Enter a valid PR number"
          : data.slackPosted
            ? "Posted to Slack"
            : "Slack is not connected",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not deliver this artifact.");
    } finally {
      setDelivering(false);
    }
  };

  const workFile = artifact ? workFileText(artifact, answer) : plainEnglish(answer);

  return (
    <div className="border-border bg-card/70 mt-1.5 rounded-xl border p-3">
      {agent.task && (
        <p className="text-muted-foreground mb-2 truncate text-[10px]">Task: {agent.task.slice(0, 140)}</p>
      )}
      <p className="text-[12px] leading-relaxed whitespace-pre-wrap">
        {(agent.plainAnswer ?? answer) || agent.error || "Waiting for this agent…"}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void copy(agent.plainAnswer ?? answer, "answer")}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[10px]"
        >
          <Copy className="size-3" /> {copied === "answer" ? "Copied" : "Copy answer"}
        </button>
        {onFollowUp && (
          <button
            type="button"
            onClick={() => onFollowUp(`${agent.name}, follow up on: ${question}`)}
            className="text-primary inline-flex items-center gap-1 text-[10px]"
          >
            Ask a follow-up <ArrowRight className="size-3" />
          </button>
        )}
      </div>

      {!!artifact?.evidence.length && (
        <div className="border-border/70 mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t pt-2.5">
          {artifact.evidence.map((item) => (
            <span key={item.pillar} className="text-muted-foreground text-[10px]">
              <span className="text-foreground font-medium">{item.pillar}</span> ·{" "}
              {item.summary.slice(0, 70)}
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
            <span className="text-muted-foreground text-[10px]">{code.split("\n").length} lines</span>
          </div>
          <textarea
            value={code}
            onChange={(event) => setCode(event.target.value)}
            spellCheck={false}
            className="border-border bg-background min-h-40 w-full rounded-xl border p-3 font-mono text-[11px] leading-relaxed outline-none focus:border-primary"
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
          {guard && (
            <div
              className={`rounded-lg border p-2.5 text-[10px] leading-relaxed ${
                guard.deployable
                  ? "border-primary/25 bg-primary/5 text-muted-foreground"
                  : "border-destructive/30 bg-destructive/5 text-destructive"
              }`}
            >
              <p>
                <strong className="uppercase">{guard.verdict}</strong> · guard score {guard.score}/100
                {guard.deployable ? " · saved for review" : " · blocked"}
              </p>
              {guard.reasons.slice(0, 2).map((reason, index) => (
                <p key={index} className="mt-1">• {reason}</p>
              ))}
              <p className="text-muted-foreground mt-1">CI is authoritative. Nykst never claims a test or deploy ran.</p>
            </div>
          )}
          {saved && draftId && teamWorkspaceId && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
              <input
                value={prNumber}
                onChange={(event) => setPrNumber(event.target.value.replace(/\D/g, ""))}
                placeholder="PR number"
                aria-label="Pull request number"
                className="border-border bg-background w-24 rounded-lg border px-2 py-1 font-mono text-[10px] outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => void deliver("pr")}
                disabled={delivering || !prNumber}
                className="border-border bg-background/60 rounded-lg border px-2.5 py-1.5 text-[10px] disabled:opacity-50"
              >
                Comment on PR
              </button>
              <button
                type="button"
                onClick={() => void deliver("slack")}
                disabled={delivering}
                className="border-border bg-background/60 rounded-lg border px-2.5 py-1.5 text-[10px] disabled:opacity-50"
              >
                Post to Slack
              </button>
              {delivered && <span className="text-primary text-[10px]">{delivered}</span>}
            </div>
          )}
        </div>
      )}

      <details className="border-border/70 mt-3 border-t pt-2.5">
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-[10px]">
          Full work file
        </summary>
        <div className="mt-2">
          <pre className="border-border bg-background max-h-56 overflow-auto rounded-xl border p-3 font-mono text-[10px] leading-relaxed whitespace-pre-wrap">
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
  );
}

/** Many small artifacts, one opened at a time. Long content is opt-in. */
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
  const ready = agents.filter((agent) => agent.answer);
  const [openId, setOpenId] = useState(ready[0]?.id ?? "");

  useEffect(() => {
    if (!openId || !agents.some((agent) => agent.id === openId))
      setOpenId(agents.find((agent) => agent.answer)?.id ?? "");
  }, [agents, openId]);

  if (!agents.length) return null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-primary font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">
          Artifacts
        </span>
        <span className="text-muted-foreground text-[10px]">
          {ready.length} of {agents.length} ready
        </span>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {agents.map((agent) => (
          <div key={agent.id} className={cn("min-w-0", openId === agent.id && "sm:col-span-2")}>
            <ArtifactCard
              agent={agent}
              open={openId === agent.id}
              onOpen={() => setOpenId(openId === agent.id ? "" : agent.id)}
            />
            {openId === agent.id && (
              <ArtifactDetail
                agent={agent}
                question={question}
                {...(onFollowUp ? { onFollowUp } : {})}
                {...(teamWorkspaceId ? { teamWorkspaceId } : {})}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

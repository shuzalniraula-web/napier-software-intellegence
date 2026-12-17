import { useRef, useState } from "react";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";
import { NativeWorkspace } from "@/components/claude-connect/NativeWorkspace";
import { NativeCursorWorkspace } from "@/components/cursor-connect/NativeCursorWorkspace";
import { CodexNativeWorkspace } from "@/components/codex-connect/CodexNativeWorkspace";
import { readJsonSafe } from "@/lib/safe-json";

/**
 * The room itself - no cards, no chooser, no chrome. The agent pills in
 * the Co Work composer decide which one opens; this renders just that
 * agent in the one selected repository, plus a quiet way back.
 */

export type AgentId = "claude" | "codex" | "cursor" | "gemini" | "qwen" | "opencode";

type RunResult = {
  appliedPatch?: boolean;
  patchDiff?: string;
  outputTail?: string;
  gates?: Array<{ label: string; passed: boolean }>;
};

function AgentRunPanel({
  kind,
  repositoryFullName,
}: {
  kind: "gemini" | "qwen" | "opencode";
  repositoryFullName: string;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const pollRef = useRef<number | null>(null);

  const run = async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/issues/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repository: repositoryFullName,
          cloneUrl: `https://github.com/${repositoryFullName}`,
          agent: kind,
          prompt: text,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await readJsonSafe(res)) as { runId?: string; error?: string } | null;
      if (!res.ok || !data?.runId)
        throw new Error(data?.error ?? `Could not start the run (HTTP ${res.status}).`);
      const runId = data.runId;
      pollRef.current = window.setInterval(async () => {
        try {
          const pollRes = await fetch(`/api/issues/agent?runId=${encodeURIComponent(runId)}`, {
            signal: AbortSignal.timeout(15_000),
          });
          const payload = (await readJsonSafe(pollRes)) as {
            status?: string;
            error?: string | null;
            result?: RunResult | null;
          } | null;
          if (!pollRes.ok || !payload) return;
          if (payload.status === "done" || payload.status === "failed") {
            if (pollRef.current !== null) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setBusy(false);
            if (payload.result) setResult(payload.result);
            else setError(payload.error ?? "The run failed without details.");
          }
        } catch {
          // Transient faults must not kill a run.
        }
      }, 2500);
    } catch (cause) {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : "Could not start the run.");
    }
  };

  return (
    <div className="space-y-4">
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        autoFocus
        placeholder={`Ask ${kind} to do one thing in this repo…`}
        aria-label={`${kind} prompt`}
        className="border-border bg-background focus-visible:border-primary/60 w-full resize-y rounded-xl border px-4 py-3 text-sm leading-relaxed outline-none"
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || !prompt.trim()}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {busy ? "Running…" : "Run"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[12px] leading-relaxed text-rose-300">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-3">
          {result.gates && result.gates.length > 0 && (
            <p className="text-[11px]">
              {result.gates.map((g) => `${g.label} ${g.passed ? "passed" : "FAILED"}`).join(" · ")}
            </p>
          )}
          {result.outputTail && (
            <pre className="text-muted-foreground bg-background max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
              {result.outputTail}
            </pre>
          )}
          {result.patchDiff && (
            <pre className="text-foreground bg-background max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
              {result.patchDiff}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function NativeAgentRoom({
  agent,
  repositoryFullName,
  onBack,
}: {
  agent: AgentId;
  repositoryFullName: string;
  onBack: () => void;
}) {
  return (
    <div className="animate-rise space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
      >
        <ArrowLeft className="size-3.5" /> Back to Co Work
      </button>
      {agent === "claude" ? (
        <NativeWorkspace repositoryFullName={repositoryFullName} onClose={onBack} />
      ) : agent === "codex" ? (
        <CodexNativeWorkspace repositoryFullName={repositoryFullName} onClose={onBack} />
      ) : agent === "cursor" ? (
        <NativeCursorWorkspace repositoryFullName={repositoryFullName} onClose={onBack} />
      ) : (
        <AgentRunPanel kind={agent} repositoryFullName={repositoryFullName} />
      )}
    </div>
  );
}

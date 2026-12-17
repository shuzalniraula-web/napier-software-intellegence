import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, Sparkles } from "lucide-react";
import { NativeWorkspace } from "@/components/claude-connect/NativeWorkspace";
import { NativeCursorWorkspace } from "@/components/cursor-connect/NativeCursorWorkspace";
import { CodexNativeWorkspace } from "@/components/codex-connect/CodexNativeWorkspace";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

/**
 * One thing: connect your agent.
 *
 * No pills, no cards, no configuration. One button opens a short list
 * of agent names; picking one opens that agent in the one repository
 * Co Work is already looking at. Napier's gates and verdicts wrap every
 * session; the user's login stays in their private workspace.
 */

type AgentId = "claude" | "codex" | "cursor" | "gemini" | "qwen" | "opencode";

const AGENTS: Array<{ id: AgentId; name: string }> = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "cursor", name: "Cursor" },
  { id: "gemini", name: "Gemini CLI" },
  { id: "qwen", name: "Qwen Code" },
  { id: "opencode", name: "OpenCode" },
];

type RunResult = {
  appliedPatch?: boolean;
  patchDiff?: string;
  outputTail?: string;
  gates?: Array<{ label: string; passed: boolean }>;
};

function AgentRunPanel({
  kind,
  repositoryFullName,
  onClose,
}: {
  kind: "gemini" | "qwen" | "opencode";
  repositoryFullName: string;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const pollRef = useRef<number | null>(null);

  const run = async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setStatus("Working…");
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
            setStatus(null);
            if (payload.result) setResult(payload.result);
            else setError(payload.error ?? "The run failed without details.");
          }
        } catch {
          // Transient faults must not kill a run.
        }
      }, 2500);
    } catch (cause) {
      setBusy(false);
      setStatus(null);
      setError(cause instanceof Error ? cause.message : "Could not start the run.");
    }
  };

  return (
    <section className="border-border bg-card animate-rise rounded-2xl border p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        >
          <ArrowLeft className="size-3.5" /> Agents
        </button>
        <p className="text-muted-foreground font-mono text-[11px]">{kind}</p>
      </div>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        placeholder={`Ask ${kind} to do one thing in this repo…`}
        aria-label={`${kind} prompt`}
        className="border-border bg-background focus-visible:border-primary/60 mt-4 w-full resize-y rounded-xl border px-4 py-3 text-sm leading-relaxed outline-none"
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || !prompt.trim()}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {busy ? "Running…" : "Run"}
        </button>
        {status && <span className="text-muted-foreground text-xs">{status}</span>}
      </div>
      {error && (
        <p role="alert" className="mt-4 text-[12px] leading-relaxed text-rose-300">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-5 space-y-3">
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
            <pre className="text-foreground bg-background mt-3 max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
              {result.patchDiff}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}

export function WorkspaceNativeAgent({ repositoryFullName }: { repositoryFullName: string }) {
  const [chooserOpen, setChooserOpen] = useState(false);
  const [agent, setAgent] = useState<AgentId | null>(null);

  if (agent) {
    const close = () => {
      setAgent(null);
      setChooserOpen(false);
    };
    if (agent === "claude")
      return (
        <div className="animate-rise mb-6">
          <NativeWorkspace repositoryFullName={repositoryFullName} onClose={close} />
        </div>
      );
    if (agent === "codex")
      return (
        <div className="animate-rise mb-6">
          <CodexNativeWorkspace repositoryFullName={repositoryFullName} onClose={close} />
        </div>
      );
    if (agent === "cursor")
      return (
        <div className="animate-rise mb-6">
          <NativeCursorWorkspace repositoryFullName={repositoryFullName} onClose={close} />
        </div>
      );
    return (
      <div className="animate-rise mb-6">
        <AgentRunPanel kind={agent} repositoryFullName={repositoryFullName} onClose={close} />
      </div>
    );
  }

  return (
    <div className="mb-6">
      <button
        type="button"
        onClick={() => setChooserOpen((v) => !v)}
        aria-expanded={chooserOpen}
        className="border-border bg-card hover:border-primary/40 group flex w-full items-center justify-between gap-4 rounded-2xl border px-5 py-5 text-left transition-all duration-200 hover:shadow-lg"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span className="bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-xl">
            <Sparkles className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold">Connect your agent</span>
            <span className="text-muted-foreground mt-0.5 block truncate text-[12px]">
              {repositoryFullName}
            </span>
          </span>
        </span>
        <ArrowRight
          className={`text-primary size-4 shrink-0 transition-transform ${chooserOpen ? "rotate-90" : "group-hover:translate-x-0.5"}`}
        />
      </button>

      {chooserOpen && (
        <div className="border-border bg-card animate-rise mt-2 overflow-hidden rounded-2xl border p-2 shadow-2xl">
          {AGENTS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setAgent(item.id)}
              className="hover:bg-surface-2 flex w-full items-center justify-between rounded-xl px-4 py-3 text-left transition-colors"
            >
              <span className="text-[13px] font-medium">{item.name}</span>
              <ArrowRight className="text-muted-foreground size-3.5" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

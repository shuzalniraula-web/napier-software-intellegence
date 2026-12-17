import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Loader2 } from "lucide-react";
import { NativeWorkspace } from "@/components/claude-connect/NativeWorkspace";
import { NativeCursorWorkspace } from "@/components/cursor-connect/NativeCursorWorkspace";
import { CodexNativeWorkspace } from "@/components/codex-connect/CodexNativeWorkspace";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

/**
 * Native coding agents inside the team workspace, scoped to ONE repo:
 * pick a repository, then either open an interactive room (Claude /
 * Codex / Cursor — log in with your own subscription, the official CLI
 * runs in your private per-user workspace) or fire a one-shot run
 * (Gemini / Qwen / OpenCode via the sandbox agent runner, with your
 * connected credential or free models). Napier's gates and verdicts
 * wrap every run; teammates never see your login.
 */

type RoomKind = "claude" | "cursor" | "codex";
type RunKind = "gemini" | "qwen" | "opencode";

const ROOMS: Array<{ id: RoomKind; title: string; detail: string; dot: string }> = [
  {
    id: "claude",
    title: "Claude Code",
    detail: "Your Claude subscription, official CLI in an isolated workspace.",
    dot: "bg-amber-400",
  },
  {
    id: "codex",
    title: "Codex",
    detail:
      "Your ChatGPT/Codex sign-in with the official codex CLI — or connect Free local (Ollama) in Buildspace for zero-cost runs.",
    dot: "bg-emerald-400",
  },
  {
    id: "cursor",
    title: "Cursor",
    detail: "Your Cursor subscription via the official cursor-agent CLI.",
    dot: "bg-sky-400",
  },
];

const RUNNERS: Array<{ id: RunKind; title: string; detail: string; dot: string }> = [
  {
    id: "gemini",
    title: "Gemini CLI",
    detail: "Headless run on your AI Studio key (free tier available).",
    dot: "bg-violet-400",
  },
  {
    id: "qwen",
    title: "Qwen Code",
    detail: "Headless run on your DashScope key.",
    dot: "bg-rose-400",
  },
  {
    id: "opencode",
    title: "OpenCode",
    detail: "Headless run — free models need no key at all.",
    dot: "bg-slate-300",
  },
];

type RunResult = {
  appliedPatch?: boolean;
  patchDiff?: string;
  outputTail?: string;
  credentialSource?: string;
  gates?: Array<{ label: string; passed: boolean }>;
};

function AgentRunPanel({
  kind,
  repositoryFullName,
  onClose,
}: {
  kind: RunKind;
  repositoryFullName: string;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    },
    [],
  );

  const run = async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setStatus("Starting run…");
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
      if (!res.ok || !data?.runId) {
        throw new Error(data?.error ?? `Could not start the run (HTTP ${res.status}).`);
      }
      const runId = data.runId;
      setStatus("Running in the sandbox…");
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
            if (payload.result) {
              setResult(payload.result);
              setStatus(payload.status === "done" ? "Run finished." : "Run finished with errors.");
              if (payload.error) setError(payload.error);
            } else {
              setStatus(null);
              setError(payload.error ?? "The run failed without details.");
            }
          } else if (payload.status) {
            setStatus(`Running… (${payload.status})`);
          }
        } catch {
          // Keep polling; transient network faults must not kill a run.
        }
      }, 2500);
    } catch (cause) {
      setBusy(false);
      setStatus(null);
      setError(cause instanceof Error ? cause.message : "Could not start the run.");
    }
  };

  return (
    <section className="border-border bg-card rounded-2xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        >
          <ArrowLeft className="size-3.5" /> All agents
        </button>
        <p className="font-mono text-[11px]">
          {kind} · {repositoryFullName}
        </p>
      </div>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        placeholder={`Ask ${kind} to do one thing in this repo — it runs in a disposable clone and the gates verify the result…`}
        aria-label={`${kind} prompt`}
        className="border-border bg-surface-2 focus-visible:border-primary/60 mt-3 w-full rounded-xl border px-3 py-2 text-[13px] outline-none"
      />
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || !prompt.trim()}
          className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-semibold disabled:opacity-60"
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {busy ? "Running…" : "Run"}
        </button>
        {status && <span className="text-muted-foreground text-[11px]">{status}</span>}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[12px] leading-relaxed text-rose-300">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-4 space-y-3">
          {result.gates && result.gates.length > 0 && (
            <p className="text-[11px]">
              Gates:{" "}
              {result.gates.map((g) => `${g.label} ${g.passed ? "passed" : "FAILED"}`).join(" · ")}
            </p>
          )}
          {result.outputTail && (
            <pre className="text-muted-foreground bg-surface-2 max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap">
              {result.outputTail}
            </pre>
          )}
          {result.patchDiff && (
            <div>
              <p className="text-muted-foreground font-mono text-[10px] tracking-wide uppercase">
                Patch {result.appliedPatch ? "(applied in clone)" : "(proposed)"}
              </p>
              <pre className="text-foreground bg-surface-2 mt-1 max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed">
                {result.patchDiff}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function WorkspaceNativeAgent({ repositories }: { repositories: string[] }) {
  const [selectedRepo, setSelectedRepo] = useState<string>(repositories[0] ?? "");
  const [openRoom, setOpenRoom] = useState<RoomKind | null>(null);
  const [openRunner, setOpenRunner] = useState<RunKind | null>(null);

  useEffect(() => {
    if (!selectedRepo || !repositories.includes(selectedRepo)) {
      setSelectedRepo(repositories[0] ?? "");
    }
  }, [repositories, selectedRepo]);

  if (openRoom && selectedRepo) {
    return (
      <div className="animate-rise mb-8">
        {openRoom === "claude" ? (
          <NativeWorkspace repositoryFullName={selectedRepo} onClose={() => setOpenRoom(null)} />
        ) : openRoom === "codex" ? (
          <CodexNativeWorkspace
            repositoryFullName={selectedRepo}
            onClose={() => setOpenRoom(null)}
          />
        ) : (
          <NativeCursorWorkspace
            repositoryFullName={selectedRepo}
            onClose={() => setOpenRoom(null)}
          />
        )}
      </div>
    );
  }

  if (openRunner && selectedRepo) {
    return (
      <div className="animate-rise mb-8">
        <AgentRunPanel
          kind={openRunner}
          repositoryFullName={selectedRepo}
          onClose={() => setOpenRunner(null)}
        />
      </div>
    );
  }

  const cardClass =
    "group border-border bg-card hover:border-primary/40 block w-full rounded-2xl border p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-50";

  return (
    <section className="mb-8 space-y-4">
      <div>
        <h3 className="text-xl font-semibold tracking-tight">Native agents in one repo</h3>
        <p className="text-muted-foreground mt-1 max-w-xl text-[13px] leading-relaxed">
          This workspace is your house; the agents are rooms inside it. Open one, log in with your
          own account, and work in a single repository — Napier&apos;s context, gates and verdicts
          wrap every session, and your login stays in your private workspace.
        </p>
      </div>

      {repositories.length === 0 ? (
        <div className="border-border bg-card rounded-2xl border border-dashed p-5">
          <p className="text-sm font-medium">No repository to work in yet.</p>
          <p className="text-muted-foreground mt-1 max-w-md text-xs leading-relaxed">
            Connect a GitHub repository (or install the GitHub App) and it appears here as a
            single-repo native workspace.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5" aria-label="Repository">
            {repositories.map((repository) => (
              <button
                key={repository}
                type="button"
                aria-pressed={selectedRepo === repository}
                onClick={() => setSelectedRepo(repository)}
                className={`max-w-full truncate rounded-full border px-3 py-1.5 font-mono text-[11px] transition-colors ${
                  selectedRepo === repository
                    ? "border-foreground bg-foreground text-background font-medium"
                    : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                }`}
              >
                {repository}
              </button>
            ))}
          </div>

          <p className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
            Interactive rooms — log in and work live
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ROOMS.map((room) => (
              <button
                key={room.id}
                type="button"
                disabled={!selectedRepo}
                onClick={() => setOpenRoom(room.id)}
                className={cardClass}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                    <span aria-hidden="true" className={`size-1.5 rounded-full ${room.dot}`} />
                    Native agent
                  </span>
                  <ArrowUpRight className="text-primary size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
                <span className="mt-2.5 block text-base leading-snug font-semibold">
                  {room.title}
                </span>
                <span className="text-muted-foreground mt-1 block text-[12px] leading-relaxed">
                  {room.detail}
                </span>
                <span className="text-primary mt-3 block text-[11px] font-medium">
                  Open {selectedRepo} workspace
                </span>
              </button>
            ))}
          </div>

          <p className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
            Run once — headless in a disposable clone
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {RUNNERS.map((runner) => (
              <button
                key={runner.id}
                type="button"
                disabled={!selectedRepo}
                onClick={() => setOpenRunner(runner.id)}
                className={cardClass}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium">
                    <span aria-hidden="true" className={`size-1.5 rounded-full ${runner.dot}`} />
                    One-shot run
                  </span>
                  <ArrowUpRight className="text-primary size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
                <span className="mt-2.5 block text-base leading-snug font-semibold">
                  {runner.title}
                </span>
                <span className="text-muted-foreground mt-1 block text-[12px] leading-relaxed">
                  {runner.detail}
                </span>
                <span className="text-primary mt-3 block text-[11px] font-medium">
                  Run in {selectedRepo}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

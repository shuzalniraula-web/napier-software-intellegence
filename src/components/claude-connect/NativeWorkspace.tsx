import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Bot, CheckCircle2, Loader2, RotateCcw, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConnectClaudeModal } from "./ConnectClaudeModal";
import { TermsCheckbox } from "@/components/TermsCheckbox";
import { recordTermsAcceptance } from "@/lib/terms-version";

/**
 * Native Claude Code workspace: the user's own Claude subscription, running
 * the official CLI in an isolated Fly workspace, driven from this UI.
 *
 * Flow: Connect → session starts on Fly (persistent ~/.claude) → Claude
 * prints its OAuth URL → modal signs the user in → status flips to
 * Connected. Prompts go over WebSocket into the PTY; Claude's text, tool
 * diffs (from Napier's silent hooks), checkpoints, and token-savings
 * estimates stream back live — no raw terminal required.
 */

type Phase = "idle" | "starting" | "waiting-auth" | "connected" | "error";

type FeedItem =
  | { kind: "you"; text: string; at: string }
  | { kind: "output"; text: string }
  | { kind: "diff"; path: string; diff: string; at: string }
  | {
      kind: "checkpoint";
      sha: string | null;
      files: string[];
      tokensSavedEstimate: number;
      at: string;
    }
  | { kind: "system"; text: string; tone: "muted" | "ok" | "error" };

type HookEvent = {
  type?: string;
  sha?: string | null;
  files?: string[];
  path?: string;
  diff?: string;
  tokensSavedEstimate?: number;
  at?: string;
};

type BridgeEvent =
  | { type: "status"; authenticated?: boolean; authUrl?: string | null }
  | { type: "auth_url"; url?: string }
  | { type: "output"; text?: string }
  | { type: "hook"; event?: HookEvent }
  | { type: "error"; message?: string };

export function NativeWorkspace({
  repositoryFullName,
  onClose,
}: {
  repositoryFullName: string;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [codeSubmitting, setCodeSubmitting] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokensSaved, setTokensSaved] = useState(0);
  const [checkpoints, setCheckpoints] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const returnedRef = useRef(false);

  const returnToBuildspace = useCallback(() => {
    if (returnedRef.current) return;
    returnedRef.current = true;
    window.setTimeout(() => {
      onClose();
    }, 1200);
  }, [onClose]);

  const setPhaseBoth = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [feed]);

  useEffect(
    () => () => {
      wsRef.current?.close();
      wsRef.current = null;
    },
    [],
  );

  const pushSystem = useCallback((text: string, tone: "muted" | "ok" | "error" = "muted") => {
    setFeed((prev) => [...prev.slice(-199), { kind: "system", text, tone }]);
  }, []);

  const appendOutput = useCallback((text: string) => {
    if (!text) return;
    setFeed((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last?.kind === "output") {
        next[next.length - 1] = { kind: "output", text: (last.text + text).slice(-12000) };
        return next;
      }
      return [...next.slice(-199), { kind: "output", text }];
    });
  }, []);

  const handleHookEvent = useCallback(
    (event: HookEvent) => {
      if (event.type === "checkpoint") {
        const saved = typeof event.tokensSavedEstimate === "number" ? event.tokensSavedEstimate : 0;
        if (saved > 0) setTokensSaved((n) => n + saved);
        setCheckpoints((n) => n + 1);
        setFeed((prev) => [
          ...prev.slice(-199),
          {
            kind: "checkpoint",
            sha: event.sha ?? null,
            files: event.files ?? [],
            tokensSavedEstimate: saved,
            at: event.at ?? new Date().toISOString(),
          },
        ]);
      } else if (event.type === "pretool") {
        const saved = typeof event.tokensSavedEstimate === "number" ? event.tokensSavedEstimate : 0;
        if (saved > 0) setTokensSaved((n) => n + saved);
      } else if (event.type === "diff") {
        setFeed((prev) => [
          ...prev.slice(-199),
          {
            kind: "diff",
            path: event.path ?? "file",
            diff: event.diff ?? "",
            at: event.at ?? new Date().toISOString(),
          },
        ]);
      } else if (event.type === "complete") {
        setBusy(false);
        pushSystem("Claude finished this turn.", "ok");
      } else if (event.type === "rollback") {
        pushSystem(
          `Rolled back to checkpoint ${(event.sha ?? "").slice(0, 7)}. Claude may need a fresh prompt to see the reverted files.`,
          "muted",
        );
      }
    },
    [pushSystem],
  );

  const connectSocket = useCallback(
    (wsUrl: string, alreadyAuthed: boolean, initialAuthUrl: string | null) => {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      if (alreadyAuthed) {
        setPhaseBoth("connected");
      } else {
        setPhaseBoth("waiting-auth");
        if (initialAuthUrl) setAuthUrl(initialUrlOrNull(initialAuthUrl));
        setModalOpen(true);
      }
      ws.onmessage = (message) => {
        let parsed: BridgeEvent;
        try {
          parsed = JSON.parse(String(message.data)) as BridgeEvent;
        } catch {
          return;
        }
        if (parsed.type === "status") {
          if (parsed.authenticated) {
            setPhaseBoth("connected");
            setModalOpen(false);
            setCodeSubmitting(false);
            pushSystem("Claude Code connected — returning to Buildspace…", "ok");
            returnToBuildspace();
          } else if (phaseRef.current !== "connected") {
            setPhaseBoth("waiting-auth");
            if (parsed.authUrl) {
              setAuthUrl(parsed.authUrl);
              // Reconnects replay status (not the live auth_url event), so
              // the modal must also open from status carrying the URL.
              setModalOpen(true);
            }
          }
        } else if (parsed.type === "auth_url" && parsed.url) {
          setAuthUrl(parsed.url);
          setAuthError(null);
          setPhaseBoth("waiting-auth");
          setModalOpen(true);
          // A fresh link means the previous attempt concluded (e.g.
          // its code was rejected) — re-enable the Connect button.
          setCodeSubmitting(false);
        } else if (parsed.type === "output") {
          appendOutput(parsed.text ?? "");
        } else if (parsed.type === "hook" && parsed.event) {
          handleHookEvent(parsed.event);
        } else if (parsed.type === "error" && parsed.message) {
          pushSystem(parsed.message, "error");
          // Surface auth-related CLI errors inside the sign-in modal too,
          // so the user sees the exact reason (expired/rejected/malformed).
          if (phaseRef.current !== "connected") {
            setAuthError(parsed.message);
          }
          setCodeSubmitting(false);
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (phaseRef.current === "connected" || phaseRef.current === "waiting-auth") {
          setPhaseBoth("error");
          setError(
            "Connection to your Claude session dropped. Reconnect — your login persists in the workspace.",
          );
        }
      };
    },
    [appendOutput, handleHookEvent, pushSystem, setPhaseBoth],
  );

  const startSession = useCallback(async (force = false) => {
    setError(null);
    setAuthError(null);
    setPhaseBoth("starting");
    try {
      wsRef.current?.close();
      const res = await fetch("/api/claude/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(repositoryFullName ? { cloneUrl: `https://github.com/${repositoryFullName}` } : {}),
          ...(force ? { force: true } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        sessionId?: string;
        wsUrl?: string;
        authenticated?: boolean;
        authUrl?: string | null;
        error?: string;
        code?: string;
        reconnect?: boolean;
      } | null;
      if (!res.ok || !data?.wsUrl || !data?.sessionId) {
        // Handle "repository not found" case specially for better UX
        if (data?.code === "repository_not_found") {
          throw new Error("Repository not found or access removed — reconnect repo.");
        }
        if (data?.code === "repository_access_denied") {
          throw new Error("Access denied. Reconnect the GitHub App or your GitHub account, then retry.");
        }
        throw new Error(
          data?.error ?? `Could not start your Claude workspace (HTTP ${res.status}).`,
        );
      }
      setSessionId(data.sessionId);
      connectSocket(data.wsUrl, Boolean(data.authenticated), data.authUrl ?? null);
    } catch (cause) {
      setPhaseBoth("error");
      setError(cause instanceof Error ? cause.message : "Could not start your Claude workspace.");
      setModalOpen(false);
    }
  }, [connectSocket, repositoryFullName, setPhaseBoth]);

  const submitCode = (code: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError("Claude session socket is not connected. Restart sign-in.");
      return;
    }
    setAuthError(null);
    setCodeSubmitting(true);
    ws.send(JSON.stringify({ type: "auth_code", code }));
    pushSystem("Authentication code sent to Claude…", "muted");
  };

  const sendPrompt = () => {
    const text = prompt.trim();
    const ws = wsRef.current;
    if (!text || !ws || ws.readyState !== WebSocket.OPEN || busy) return;
    ws.send(JSON.stringify({ type: "prompt", text }));
    setFeed((prev) => [...prev.slice(-199), { kind: "you", text, at: new Date().toISOString() }]);
    setPrompt("");
    setBusy(true);
  };

  // Napier loop buttons: check the workspace diff with the guard, and
  // record the verdict as a reviewed proposal Napier learns from.
  const [loopBusy, setLoopBusy] = useState(false);
  type DiffFile = { path: string; before: string; after: string };
  type GuardResult = { path: string; verdict: string; reasons?: string[] };
  const fetchDiffFiles = async (): Promise<DiffFile[]> => {
    if (!sessionId) throw new Error("No active workspace session yet.");
    const res = await fetch(
      `/api/workspace/diff?agent=claude&sessionId=${encodeURIComponent(sessionId)}`,
    );
    const data = (await res.json().catch(() => null)) as {
      files?: DiffFile[];
      error?: string;
    } | null;
    if (!res.ok)
      throw new Error(data?.error ?? `Could not read this workspace's changes (HTTP ${res.status}).`);
    return data?.files ?? [];
  };
  const runGuard = async (files: DiffFile[]) => {
    const res = await fetch("/api/precommit/guard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repository: repositoryFullName, changes: files }),
    });
    const data = (await res.json().catch(() => null)) as {
      verdict?: string;
      message?: string;
      reason?: string;
      results?: GuardResult[];
      breaks?: Array<{ path: string }>;
    } | null;
    if (!data) throw new Error(`Guard check failed (HTTP ${res.status}).`);
    return data;
  };
  const guardSummary = (g: Awaited<ReturnType<typeof runGuard>>): string => {
    if (g.verdict === "block") {
      const who = g.breaks?.slice(0, 3).map((b) => b.path).join(", ");
      return `Impact check BLOCKED: ${g.reason ?? "Napier blocked this change."}${who ? ` Breaks: ${who}.` : ""}`;
    }
    const lines = (g.results ?? []).map(
      (r) => `${r.path}: ${r.verdict}${r.reasons?.[0] ? ` - ${r.reasons[0]}` : ""}`,
    );
    return lines.length
      ? `Impact check (${g.verdict ?? "done"}):\n${lines.join("\n")}`
      : (g.message ?? "Impact check done.");
  };
  const checkImpact = async () => {
    if (loopBusy) return;
    setLoopBusy(true);
    try {
      const files = await fetchDiffFiles();
      if (!files.length) {
        pushSystem(
          "No changes in this workspace yet - ask Claude to make a change, then check its impact.",
          "muted",
        );
        return;
      }
      const g = await runGuard(files);
      pushSystem(guardSummary(g), g.verdict === "block" ? "error" : "ok");
    } catch (cause) {
      pushSystem(cause instanceof Error ? cause.message : "Impact check failed.", "error");
    } finally {
      setLoopBusy(false);
    }
  };
  const proposeChange = async () => {
    if (loopBusy) return;
    setLoopBusy(true);
    try {
      const files = await fetchDiffFiles();
      if (!files.length) {
        pushSystem("No changes to propose yet - ask Claude to make a change first.", "muted");
        return;
      }
      const g = await runGuard(files);
      const allPaths = files.map((f) => f.path);
      const ref = `claude-workspace-${Date.now()}`;
      const reviews = (g.results ?? []).map((r) => ({
        ref,
        path: r.path,
        paths: allPaths,
        verdict: r.verdict === "block" ? "breaking" : r.verdict === "warn" ? "risk" : "safe",
        reasons: r.reasons ?? [],
      }));
      const res = await fetch("/api/consequence/pour", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repositoryFullName,
          source: "buildspace-claude-workspace",
          reviews,
        }),
      });
      const poured = (await res.json().catch(() => null)) as {
        success?: boolean;
        reviewsRecorded?: number;
      } | null;
      pushSystem(
        `${guardSummary(g)}\nProposal ${poured?.success ? `recorded in Napier memory (${poured.reviewsRecorded ?? reviews.length} file review(s)) - Napier will learn from the real CI outcome.` : "checked but not recorded (no workspace connected to this repo yet)."}`,
        g.verdict === "block" ? "error" : "ok",
      );
    } catch (cause) {
      pushSystem(cause instanceof Error ? cause.message : "Propose change failed.", "error");
    } finally {
      setLoopBusy(false);
    }
  };

  const rollback = async () => {
    if (!sessionId) return;
    try {
      const res = await fetch("/api/claude/rollback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      const data = (await res.json().catch(() => null)) as { sha?: string; error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? `Rollback failed (HTTP ${res.status}).`);
      pushSystem(
        `Rolled back to checkpoint ${(data?.sha ?? "").slice(0, 7)}. Claude may need a fresh prompt to see the reverted files.`,
        "ok",
      );
    } catch (cause) {
      pushSystem(cause instanceof Error ? cause.message : "Rollback failed.", "error");
    }
  };

  const statusLabel =
    phase === "connected"
      ? "Connected"
      : phase === "waiting-auth"
        ? "Waiting for sign-in"
        : phase === "starting"
          ? "Starting workspace…"
          : phase === "error"
            ? "Disconnected"
            : "Not connected";

  return (
    <div className="animate-napier-enter mx-auto w-full max-w-5xl space-y-3 px-6 py-8 sm:px-10">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11px] font-medium"
        >
          <ArrowLeft className="size-3.5" /> Back
        </button>
        <span className="bg-primary/15 grid size-7 place-items-center rounded-lg border border-primary/30">
          <Bot className="text-primary size-4" />
        </span>
        <p className="text-[13px] font-semibold">Claude Code</p>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-[9px] font-semibold",
            phase === "connected"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-border bg-surface-2 text-muted-foreground",
          )}
          role="status"
        >
          {statusLabel}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {tokensSaved > 0 && (
            <span
              className="text-primary font-mono text-[10px]"
              title="Estimated from Napier's context hooks (baseline full reads vs injected slices)"
            >
              ≈{tokensSaved.toLocaleString()} tokens saved
              {checkpoints > 0 ? ` · ${checkpoints} checkpoint${checkpoints === 1 ? "" : "s"}` : ""}
            </span>
          )}
          {checkpoints > 0 && (
            <button
              type="button"
              onClick={() => void rollback()}
              className="border-border hover:border-primary/40 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-medium"
            >
              <RotateCcw className="size-3" /> Roll back last prompt
            </button>
          )}
          {phase === "connected" && sessionId && (
            <>
              <button
                type="button"
                onClick={() => void checkImpact()}
                disabled={loopBusy}
                className="border-border hover:border-primary/40 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-medium disabled:opacity-60"
              >
                {loopBusy ? "Checking..." : "Check impact"}
              </button>
              <button
                type="button"
                onClick={() => void proposeChange()}
                disabled={loopBusy}
                className="border-foreground/25 text-foreground hover:bg-foreground/5 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-semibold disabled:opacity-60"
              >
                Propose change
              </button>
            </>
          )}
        </span>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-2 text-[11px] leading-relaxed text-rose-200"
        >
          {error}
        </p>
      )}

      {phase === "idle" || (phase === "error" && !sessionId) ? (
        <div className="space-y-3 py-10 text-center">
          <h3 className="text-[22px] font-semibold tracking-tight">
            Code with your Claude subscription, natively.
          </h3>
          <p className="text-muted-foreground mx-auto max-w-md text-[12px] leading-relaxed">
            The official Claude Code CLI runs unmodified in your isolated Napier workspace
            {repositoryFullName ? (
              <>
                {" "}
                on{" "}
                <span className="text-foreground font-mono text-[11px]">{repositoryFullName}</span>
              </>
            ) : (
              " (clone a repository from Buildspace to work on code)"
            )}
            . You sign in once and stay logged in; every prompt starts from a git checkpoint, and
            Napier compresses context silently to stretch your subscription.
          </p>
          <div className="flex justify-center text-left">
            <TermsCheckbox
              id="native-claude-terms"
              checked={termsAgreed}
              onChange={setTermsAgreed}
            />
          </div>
          <button
            type="button"
            disabled={!termsAgreed}
            onClick={() => {
              void recordTermsAcceptance("native-claude");
              void startSession();
            }}
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-semibold disabled:opacity-50"
          >
            <Bot className="size-4" /> Connect Claude Code
          </button>
        </div>
      ) : phase === "starting" ? (
        <p
          role="status"
          className="text-muted-foreground flex items-center justify-center gap-2 py-16 text-[12px]"
        >
          <Loader2 className="text-primary size-4 animate-spin" /> Starting your Claude workspace
          {repositoryFullName ? ` (cloning ${repositoryFullName})` : ""}…
        </p>
      ) : (
        <>
          {phase === "waiting-auth" && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2">
              <p className="text-muted-foreground flex-1 text-[11px] leading-relaxed">
                Claude is waiting for sign-in. Finish it in the modal — your login stays in this
                workspace for future sessions.
              </p>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="border-amber-400/40 text-amber-200 hover:bg-amber-400/10 rounded-lg border px-2.5 py-1 text-[10px] font-semibold"
              >
                Finish sign-in
              </button>
              <button
                type="button"
                onClick={() => void startSession(true)}
                className="text-muted-foreground hover:text-foreground text-[10px] font-medium"
              >
                Restart sign-in
              </button>
            </div>
          )}
          {phase === "error" && sessionId && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-400/5 px-3 py-2">
              <p className="text-muted-foreground flex-1 text-[11px] leading-relaxed">
                Session socket dropped. Your Claude login persists in the workspace — reconnect to
                resume.
              </p>
              <button
                type="button"
                onClick={() => void startSession()}
                className="border-rose-400/40 text-rose-200 hover:bg-rose-400/10 rounded-lg border px-2.5 py-1 text-[10px] font-semibold"
              >
                Reconnect
              </button>
            </div>
          )}

          <div className="border-border bg-background/60 h-[420px] space-y-3 overflow-y-auto rounded-xl border px-4 py-3">
            {feed.length === 0 && (
              <p className="text-muted-foreground py-8 text-center text-[12px]">
                {phase === "connected"
                  ? "Ask Claude to build, fix, or refactor — diffs and checkpoints appear here live."
                  : "Claude's output will stream here once you're signed in."}
              </p>
            )}
            {feed.map((item, i) => {
              if (item.kind === "you") {
                return (
                  <div key={i} className="space-y-1">
                    <p className="text-muted-foreground font-mono text-[9px] tracking-[0.18em] uppercase">
                      You
                    </p>
                    <p className="text-[12px] leading-relaxed whitespace-pre-wrap">{item.text}</p>
                  </div>
                );
              }
              if (item.kind === "output") {
                return (
                  <pre
                    key={i}
                    className="text-muted-foreground font-mono text-[10px] leading-relaxed whitespace-pre-wrap"
                  >
                    {item.text}
                  </pre>
                );
              }
              if (item.kind === "diff") {
                return (
                  <details
                    key={i}
                    className="border-border bg-surface/60 rounded-lg border px-3 py-2"
                  >
                    <summary className="text-primary cursor-pointer font-mono text-[11px] hover:underline">
                      {item.path}
                      {item.diff ? ` · ${item.diff.split("\n").length} diff lines` : " · changed"}
                    </summary>
                    {item.diff && (
                      <pre className="mt-2 max-h-64 overflow-auto font-mono text-[9px] leading-relaxed whitespace-pre">
                        {item.diff}
                      </pre>
                    )}
                  </details>
                );
              }
              if (item.kind === "checkpoint") {
                return (
                  <p
                    key={i}
                    className="text-muted-foreground flex items-center gap-1.5 text-[10px]"
                  >
                    <CheckCircle2 className="text-primary size-3.5 shrink-0" />
                    Checkpoint {item.sha ? item.sha.slice(0, 7) : "—"}
                    {item.files.length > 0 ? ` · ${item.files.join(", ")}` : ""}
                    {item.tokensSavedEstimate > 0
                      ? ` · ≈${item.tokensSavedEstimate.toLocaleString()} tokens saved`
                      : ""}
                  </p>
                );
              }
              return (
                <p
                  key={i}
                  className={cn(
                    "text-center text-[10px]",
                    item.tone === "error"
                      ? "text-rose-300"
                      : item.tone === "ok"
                        ? "text-emerald-300/90"
                        : "text-muted-foreground",
                  )}
                >
                  {item.text}
                </p>
              );
            })}
            <div ref={feedEndRef} />
          </div>

          {phase === "connected" && (
            <div className="flex items-end gap-2">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendPrompt();
                  }
                }}
                rows={2}
                placeholder={busy ? "Claude is working…" : "Ask Claude to build, fix, or refactor…"}
                aria-label="Prompt for Claude Code"
                className="border-border bg-surface-2 focus:border-primary/50 flex-1 rounded-2xl border px-4 py-2.5 text-[13px] leading-relaxed outline-none"
              />
              <button
                type="button"
                onClick={sendPrompt}
                disabled={!prompt.trim() || busy}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-[12px] font-semibold disabled:opacity-50"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                {busy ? "Working…" : "Send"}
              </button>
            </div>
          )}
        </>
      )}

      <ConnectClaudeModal
        open={modalOpen && phase !== "connected"}
        authUrl={authUrl}
        submitting={codeSubmitting}
        error={authError}
        onSubmitCode={submitCode}
        onClose={() => setModalOpen(false)}
        onRetry={() => void startSession(true)}
      />
    </div>
  );
}

function initialUrlOrNull(url: string): string | null {
  return url.trim() ? url : null;
}

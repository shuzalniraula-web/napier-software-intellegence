import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Loader2, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion } from "motion/react";
import { SPRING_TACTILE } from "@/lib/motion";

/**
 * Native Codex workspace: the user's own ChatGPT/Codex sign-in, running
 * the official `codex` CLI in an isolated per-user workspace on the
 * sandbox host, driven from this UI — the Codex room of the Napier
 * workspace, alongside the Claude and Cursor rooms.
 *
 * Flow: Connect → session starts (your clone, your persistent
 * CODEX_HOME) → Codex prints its sign-in URL → approve it in the
 * browser → Connected. Prompts and raw keystrokes (trust prompts,
 * menus) go over the WebSocket into the PTY; output streams back.
 * Napier never sees the user's Codex credential on this path.
 */

type Phase = "idle" | "starting" | "waiting-auth" | "connected" | "error";

type FeedItem =
  | { kind: "you"; text: string; at: string }
  | { kind: "output"; text: string }
  | { kind: "system"; text: string; tone: "muted" | "ok" | "error" };

type BridgeEvent =
  | { type: "status"; authenticated?: boolean; authUrl?: string | null; deviceCode?: string | null }
  | { type: "auth_url"; url?: string; deviceCode?: string | null }
  | { type: "output"; text?: string }
  | { type: "error"; message?: string };

export function CodexNativeWorkspace({
  repositoryFullName,
  onClose,
}: {
  repositoryFullName: string;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [starting, setStarting] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);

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
      const last = prev[prev.length - 1];
      if (last?.kind === "output") {
        return [
          ...prev.slice(0, -1),
          { kind: "output", text: (last.text + text).slice(-12000) } as FeedItem,
        ];
      }
      return [...prev.slice(-199), { kind: "output", text } as FeedItem];
    });
  }, []);

  const connectSocket = useCallback(
    (
      wsUrl: string,
      alreadyAuthed: boolean,
      initialAuthUrl: string | null,
      initialDeviceCode: string | null = null,
    ) => {
      setStarting(false);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      if (alreadyAuthed) {
        setPhaseBoth("connected");
      } else {
        setPhaseBoth("waiting-auth");
        if (initialAuthUrl) setAuthUrl(initialAuthUrl);
        if (initialDeviceCode) setDeviceCode(initialDeviceCode);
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
            pushSystem("Codex connected — returning to Buildspace…", "ok");
            returnToBuildspace();
          } else if (phaseRef.current !== "connected") {
            setPhaseBoth("waiting-auth");
            if (parsed.authUrl) setAuthUrl(parsed.authUrl);
            if (parsed.deviceCode) setDeviceCode(parsed.deviceCode);
          }
        } else if (parsed.type === "auth_url" && (parsed.url || parsed.deviceCode)) {
          if (parsed.url) setAuthUrl(parsed.url);
          if (parsed.deviceCode) setDeviceCode(parsed.deviceCode);
          setPhaseBoth("waiting-auth");
        } else if (parsed.type === "output") {
          appendOutput(parsed.text ?? "");
        } else if (parsed.type === "error" && parsed.message) {
          pushSystem(parsed.message, "error");
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (phaseRef.current === "connected" || phaseRef.current === "waiting-auth") {
          setPhaseBoth("error");
          setError(
            "Connection to your Codex session dropped. Reconnect — your login persists in the workspace.",
          );
        }
      };
    },
    [appendOutput, pushSystem, setPhaseBoth],
  );

  const startSession = useCallback(async () => {
    setError(null);
    setStarting(true);
    setPhaseBoth("starting");
    try {
      wsRef.current?.close();
      const res = await fetch("/api/codex/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(repositoryFullName ? { cloneUrl: `https://github.com/${repositoryFullName}` } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        sessionId?: string;
        wsUrl?: string;
        authenticated?: boolean;
        authUrl?: string | null;
        deviceCode?: string | null;
        error?: string;
      } | null;
      if (!res.ok || !data?.wsUrl || !data?.sessionId) {
        throw new Error(
          data?.error ?? `Could not start your Codex workspace (HTTP ${res.status}).`,
        );
      }
      setSessionId(data.sessionId);
      connectSocket(data.wsUrl, Boolean(data.authenticated), data.authUrl ?? null, data.deviceCode ?? null);
    } catch (cause) {
      setStarting(false);
      setPhaseBoth("error");
      setError(cause instanceof Error ? cause.message : "Could not start your Codex workspace.");
    }
  }, [connectSocket, repositoryFullName, setPhaseBoth]);

  // One-tap feel: start the session the moment the workspace opens so the
  // only action left is the single provider-approval tap.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    void startSession();
  }, [startSession]);

  const sendPrompt = () => {
    const text = prompt.trim();
    const ws = wsRef.current;
    if (!text || !ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "prompt", text }));
    setFeed((prev) => [...prev.slice(-199), { kind: "you", text, at: new Date().toISOString() }]);
    setPrompt("");
  };

  const sendEnter = () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "input", text: "\r" }));
  };

  // Napier loop buttons: check the workspace diff with the guard, and
  // record the verdict as a reviewed proposal Napier learns from.
  const [loopBusy, setLoopBusy] = useState(false);
  type DiffFile = { path: string; before: string; after: string };
  type GuardResult = { path: string; verdict: string; reasons?: string[] };
  const fetchDiffFiles = async (): Promise<DiffFile[]> => {
    if (!sessionId) throw new Error("No active workspace session yet.");
    const res = await fetch(
      `/api/workspace/diff?agent=codex&sessionId=${encodeURIComponent(sessionId)}`,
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
          "No changes in this workspace yet - ask Codex to make a change, then check its impact.",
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
        pushSystem("No changes to propose yet - ask Codex to make a change first.", "muted");
        return;
      }
      const g = await runGuard(files);
      const allPaths = files.map((f) => f.path);
      const ref = `codex-workspace-${Date.now()}`;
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
          source: "buildspace-codex-workspace",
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

  return (
    <section className="animate-napier-enter border-border/60 bg-card/60 mx-auto my-8 w-full max-w-5xl rounded-3xl border">
      <header className="border-border/60 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
          >
            <ArrowLeft className="size-3.5" /> All agents
          </button>
          <p className="text-sm font-semibold">
            Codex ·{" "}
            <span className="text-muted-foreground font-mono text-[11px]">
              {repositoryFullName}
            </span>
          </p>
        </div>
        {phase === "connected" && sessionId && (
          <span className="inline-flex items-center gap-2">
            <button
              type="button"
              onClick={() => void checkImpact()}
              disabled={loopBusy}
              className="border-border hover:border-primary/40 rounded-lg border px-2.5 py-1 text-[10px] font-medium disabled:opacity-60"
            >
              {loopBusy ? "Checking..." : "Check impact"}
            </button>
            <button
              type="button"
              onClick={() => void proposeChange()}
              disabled={loopBusy}
              className="border-foreground/25 text-foreground hover:bg-foreground/5 rounded-lg border px-2.5 py-1 text-[10px] font-semibold disabled:opacity-60"
            >
              Propose change
            </button>
          </span>
        )}
        {phase === "connected" ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
            <CheckCircle2 className="size-3.5" /> Connected
          </span>
        ) : phase === "waiting-auth" ? (
          <span className="text-amber-300 text-[11px] font-medium">Waiting for sign-in…</span>
        ) : null}
      </header>

      {phase === "waiting-auth" && (
        <div className="border-b border-border/60 px-4 py-4">
          {authUrl ? (
            <div className="flex flex-col items-start gap-2.5">
              <motion.button
                type="button"
                data-motion-tactile=""
                whileTap={{ scale: 0.96 }}
                transition={SPRING_TACTILE}
                onClick={() => {
                  window.open(authUrl, "_blank");
                  if (deviceCode) {
                    void navigator.clipboard
                      .writeText(deviceCode)
                      .then(() => setCodeCopied(true))
                      .catch(() => {
                        // Clipboard unavailable; code stays visible below.
                      });
                  }
                }}
                className="bg-foreground text-background inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold shadow-lg transition-transform hover:scale-[1.03] active:scale-95"
              >
                Connect Codex with ChatGPT <ArrowUpRight className="size-3.5" />
              </motion.button>
              <p className="text-muted-foreground max-w-lg text-[12px] leading-relaxed">
                One tap opens OpenAI&apos;s page
                {deviceCode
                  ? codeCopied
                    ? " and copies your one-time code — just paste it there (Ctrl+V), sign in, and approve."
                    : " — paste the one-time code below there, sign in, and approve."
                  : " — sign in and approve there."}{" "}
                You&apos;ll come back here automatically connected. Nothing to install.
              </p>
              {deviceCode && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(deviceCode)
                      .then(() => setCodeCopied(true))
                      .catch(() => {});
                  }}
                  className="border-border bg-surface-2 inline-flex items-center gap-2.5 rounded-xl border px-3 py-1.5 font-mono text-[15px] font-semibold tracking-widest transition-colors hover:border-foreground/30"
                  aria-label={`Copy one-time code ${deviceCode}`}
                >
                  {deviceCode}
                  <span className="text-muted-foreground font-sans text-[10px] font-normal tracking-normal">
                    {codeCopied ? "Copied" : "Tap to copy · ~15 min"}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground text-[12px]">Waiting for Codex to print its sign-in link…</p>
          )}
        </div>
      )}

      <div className="max-h-96 min-h-40 space-y-2 overflow-y-auto px-4 py-3">
        {feed.length === 0 && phase === "idle" && (
          <p className="text-muted-foreground text-[12px] leading-relaxed">
            Connect to start Codex in your isolated Napier workspace for this repository. Your
            sign-in persists here across visits — Napier never sees your Codex credential.
          </p>
        )}
        {feed.map((item, i) =>
          item.kind === "output" && phase === "waiting-auth" ? null : item.kind === "you" ? (
            <p key={i} className="text-[12px]">
              <span className="text-primary font-semibold">You: </span>
              {item.text}
            </p>
          ) : item.kind === "system" ? (
            <p
              key={i}
              className={cn(
                "text-[11px]",
                item.tone === "error"
                  ? "text-rose-300"
                  : item.tone === "ok"
                    ? "text-emerald-300"
                    : "text-muted-foreground",
              )}
            >
              {item.text}
            </p>
          ) : (
            <pre
              key={i}
              className="text-muted-foreground font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap"
            >
              {item.text}
            </pre>
          ),
        )}
        <div ref={feedEndRef} />
      </div>

      {error && (
        <p role="alert" className="border-t border-border/60 px-4 py-2 text-[12px] text-rose-300">
          {error}
        </p>
      )}

      <footer className="border-border/60 flex items-center gap-2 border-t px-4 py-3">
        {phase === "idle" || phase === "error" ? (
          <button
            type="button"
            onClick={() => void startSession()}
            disabled={starting}
            className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-semibold disabled:opacity-60"
          >
            {starting && <Loader2 className="size-3.5 animate-spin" />}
            {starting ? "Starting…" : "Connect Codex"}
          </button>
        ) : (
          <>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendPrompt();
              }}
              placeholder={
                phase === "connected"
                  ? "Ask Codex to do something in this repo…"
                  : "Terminal input (menus, trust prompts)…"
              }
              aria-label="Codex prompt"
              className="border-border bg-surface-2 focus-visible:border-primary/60 min-w-0 flex-1 rounded-lg border px-3 py-2 text-[12px] outline-none"
            />
            <button
              type="button"
              onClick={sendPrompt}
              disabled={!prompt.trim()}
              aria-label="Send prompt"
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-semibold disabled:opacity-60"
            >
              <Send className="size-3.5" /> Send
            </button>
            <button
              type="button"
              onClick={sendEnter}
              className="border-border hover:border-primary/40 rounded-lg border px-3 py-2 text-[12px] font-medium"
            >
              Enter
            </button>
          </>
        )}
        {sessionId && (
          <span className="text-muted-foreground hidden font-mono text-[10px] sm:inline">
            {sessionId}
          </span>
        )}
      </footer>
    </section>
  );
}

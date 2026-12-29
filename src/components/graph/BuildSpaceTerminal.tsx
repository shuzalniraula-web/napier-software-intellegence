import { useEffect, useRef, useState } from "react";
import { Bot, PlugZap, RefreshCw, TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Terminal (Build Space container) — a real interactive terminal in the browser, backed by the
 * user's isolated sandbox container (sandbox/Dockerfile). The official,
 * unmodified `claude` and `codex` binaries run inside that container; users
 * authenticate there with their own plans. Napier issues only a short-lived
 * session token to open the socket — no Anthropic/OpenAI credential ever
 * passes through Napier's backend, database, or logs.
 */

type Status = "idle" | "connecting" | "connected" | "disconnected" | "unconfigured";

type PtyTokenResponse = {
  configured: boolean;
  wsUrl?: string;
  token?: string;
  error?: string;
};

export function BuildSpaceTerminal() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<unknown>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<{ fit: () => void } | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let term: { dispose: () => void; write: (data: string) => void; onData: (cb: (data: string) => void) => unknown; focus: () => void } | null =
      null;
    let resizeObserver: ResizeObserver | null = null;

    const connect = async () => {
      const host = hostRef.current;
      if (!host) return;
      setStatus("connecting");
      setNotice(null);
      try {
        const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
          import("@xterm/addon-web-links"),
        ]);
        await import("@xterm/xterm/css/xterm.css");
        if (cancelled || !hostRef.current) return;

        const tokenResp = await fetch("/api/buildspace/pty-token", { method: "POST" });
        const tokenBody = (await tokenResp.json().catch(() => null)) as PtyTokenResponse | null;
        if (cancelled) return;
        if (!tokenBody?.configured || !tokenBody.wsUrl || !tokenBody.token) {
          setStatus("unconfigured");
          setNotice(
            tokenBody?.error ??
              "The Build Space container is not reachable from this deployment yet.",
          );
          return;
        }

        if (!term) {
          const created = new Terminal({
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 13,
            cursorBlink: true,
            theme: {
              background: "#0b0e17",
              foreground: "#e5e7eb",
              cursor: "#22d3ee",
              selectionBackground: "rgba(34,211,238,0.3)",
            },
          });
          term = created as never;
          termRef.current = created;
          const fit = new FitAddon();
          fitRef.current = fit as never;
          created.loadAddon(fit);
          created.loadAddon(new WebLinksAddon());
          created.open(host);
          created.onData((data: string) => {
            if (wsRef.current?.readyState === WebSocket.OPEN)
              wsRef.current.send(JSON.stringify({ type: "data", data }));
          });
          resizeObserver = new ResizeObserver(() => {
            try {
              fit.fit();
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(
                  JSON.stringify({ type: "resize", cols: created.cols, rows: created.rows }),
                );
              }
            } catch {
              // Host detached mid-resize; the next observer tick recovers.
            }
          });
          resizeObserver.observe(host);
          fit.fit();
        }
        term.focus();

        const socket = new WebSocket(
          `${tokenBody.wsUrl.replace(/\/$/, "")}/pty?token=${encodeURIComponent(tokenBody.token)}`,
        );
        ws = socket;
        wsRef.current = socket;
        socket.onopen = () => {
          if (cancelled) return;
          setStatus("connected");
          const current = termRef.current as { cols: number; rows: number } | null;
          if (current)
            socket.send(JSON.stringify({ type: "resize", cols: current.cols, rows: current.rows }));
          term?.focus();
        };
        socket.onmessage = (event) => {
          if (cancelled || !term) return;
          if (typeof event.data === "string") term.write(event.data);
          else if (event.data instanceof Blob)
            void event.data.text().then((text) => term?.write(text));
        };
        socket.onclose = (event) => {
          if (cancelled) return;
          setStatus("disconnected");
          term?.write(
            `\r\n\x1b[33m[Terminal disconnected (code ${event.code}) — your container home is saved. Click Reconnect to continue.]\x1b[0m\r\n`,
          );
        };
        socket.onerror = () => {
          if (!cancelled) setNotice("The terminal socket failed. Check the container is deployed, then Reconnect.");
        };
      } catch (cause) {
        if (cancelled) return;
        setStatus("disconnected");
        setNotice(cause instanceof Error ? cause.message : "Terminal failed to start.");
      }
    };

    void connect();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      ws?.close();
      wsRef.current = null;
      const created = termRef.current as { dispose?: () => void } | null;
      created?.dispose?.();
      termRef.current = null;
      fitRef.current = null;
      if (hostRef.current) hostRef.current.innerHTML = "";
    };
    // Reconnect button bumps attempt; everything else is mount-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const sendCommand = (command: string) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "data", data: `${command}\r` }));
    (termRef.current as { focus?: () => void } | null)?.focus?.();
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="border-b border-white/[0.06] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <TerminalSquare className="size-4" /> Terminal
          </h2>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium",
              status === "connected"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : status === "connecting"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-border bg-surface text-muted-foreground",
            )}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {status === "connected"
              ? "Connected"
              : status === "connecting"
                ? "Connecting…"
                : status === "unconfigured"
                  ? "Not configured"
                  : status === "disconnected"
                    ? "Disconnected"
                    : "Idle"}
          </span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => sendCommand("claude")}
              disabled={status !== "connected"}
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition disabled:opacity-40"
            >
              <Bot className="size-3.5" /> Start Claude Code
            </button>
            <button
              type="button"
              onClick={() => sendCommand("start-codex")}
              disabled={status !== "connected"}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition disabled:opacity-40"
            >
              <PlugZap className="size-3.5" /> Start Codex
            </button>
            <button
              type="button"
              onClick={() => sendCommand("napier monitoring --json")}
              disabled={status !== "connected"}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition disabled:opacity-40"
            >
              <TerminalSquare className="size-3.5" /> Napier Live Status
            </button>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition"
            >
              <RefreshCw className="size-3.5" /> Reconnect
            </button>
          </div>
        </div>
        <p className="text-muted-foreground mt-2 max-w-3xl text-xs leading-relaxed">
          Sign in once directly inside the terminal using your own Claude or ChatGPT plan. Your
          credentials stay privately in your container—Napier never sees or stores them.{" "}
          <span>
            When Codex shows a one-time code (like <code className="font-mono">SZLP-I46J0</code>),
            paste it on the{" "}
            <a
              href="https://auth.openai.com/codex/device"
              target="_blank"
              rel="noreferrer"
              className="text-primary font-medium underline underline-offset-2"
            >
              Codex device sign-in page
            </a>{" "}
            after signing in there — the terminal also prints these steps with a clickable link.
            First time only: enable “device code sign-in” under{" "}
            <a
              href="https://chatgpt.com/settings/security"
              target="_blank"
              rel="noreferrer"
              className="text-primary font-medium underline underline-offset-2"
            >
              ChatGPT Security settings
            </a>
            .
          </span>
        </p>
        {notice && <p className="mt-2 text-xs text-amber-300">{notice}</p>}
      </div>
      <div ref={hostRef} className="min-h-[320px] flex-1 bg-[#0b0e17] p-2" />
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { Bot, ExternalLink, Loader2, X } from "lucide-react";
import { bouncyOverlay } from "@/lib/motion";
import { cn } from "@/lib/utils";

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "claude.ai";
  }
}

/**
 * One-click "Connect Claude Code" modal.
 *
 * The official Claude CLI runs unmodified in the user's Fly workspace and
 * prints its OAuth authorize URL into the PTY. The bridge detects that URL
 * and this modal shows it as a clean "Sign in with Claude" link; the code
 * the user pastes back is piped straight into the CLI's stdin. Napier never
 * asks for a Claude password, API key, or OAuth token — the login lives
 * entirely inside the user's persistent ~/.claude on the sandbox.
 */
export function ConnectClaudeModal({
  open,
  authUrl,
  submitting,
  error,
  onSubmitCode,
  onClose,
  onRetry,
}: {
  open: boolean;
  authUrl: string | null;
  submitting: boolean;
  error?: string | null;
  onSubmitCode: (code: string) => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const [code, setCode] = useState("");
  const [justSent, setJustSent] = useState(false);
  const codeInputRef = useRef<HTMLInputElement | null>(null);

  // A changed link means a fresh attempt (previous code concluded) —
  // clear the "sent" state so the hint resets for the new code.
  useEffect(() => {
    setJustSent(false);
  }, [authUrl]);

  if (!open || typeof document === "undefined") return null;

  const submit = () => {
    const trimmed = code.trim();
    if (!trimmed || submitting) return;
    onSubmitCode(trimmed);
    setCode("");
    setJustSent(true);
  };

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Connect Claude Code"
      variants={bouncyOverlay}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <motion.div
        onClick={(event) => event.stopPropagation()}
        className="border-border bg-surface w-full max-w-md space-y-4 rounded-2xl border p-6"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="flex items-start gap-3">
          <span className="bg-primary/15 grid size-9 shrink-0 place-items-center rounded-xl border border-primary/30">
            <Bot className="text-primary size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold tracking-tight">Connect Claude Code</h2>
            <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
              Sign in once with your Claude subscription. You stay logged in across sessions —
              Napier never sees your password or tokens.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="size-4" />
          </button>
        </div>

        <ol className="space-y-2 text-[12px] leading-relaxed">
          <li className="flex gap-2.5">
            <span className="border-primary/40 text-primary grid size-5 shrink-0 place-items-center rounded-full border font-mono text-[10px]">
              1
            </span>
            <span className="text-muted-foreground">
              Open Claude&apos;s sign-in page and approve access for Claude Code.
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="border-primary/40 text-primary grid size-5 shrink-0 place-items-center rounded-full border font-mono text-[10px]">
              2
            </span>
            <span className="text-muted-foreground">
              After you approve, Claude shows a one-time code in this browser tab — copy the{" "}
              <span className="text-foreground font-medium">whole code</span> (including any{" "}
              <span className="font-mono">#…</span> part) and paste it below within a few minutes.
              It works once, only for the link above. This window stays open and connects
              automatically — you don&apos;t need to install or download anything.
            </span>
          </li>
        </ol>

        {authUrl ? (
          <div className="space-y-1.5">
            <a
              href={authUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                // One tap: approval happens on Claude's page; bring focus
                // back to Napier's paste field ready for the code.
                window.setTimeout(() => codeInputRef.current?.focus(), 60);
              }}
              className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
            >
              Sign in with Claude <ExternalLink className="size-3.5" />
            </a>
            <p className="text-muted-foreground truncate text-center text-[10px]" title={authUrl}>
              Real Claude Code sign-in link (from your workspace CLI):{" "}
              <span className="font-mono">{safeHost(authUrl)}</span>
            </p>
          </div>
        ) : (
          <button
            type="button"
            disabled
            className="bg-surface-2 text-muted-foreground flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
          >
            <Loader2 className="size-4 animate-spin" /> Waiting for Claude&apos;s sign-in link…
          </button>
        )}

        <div className="space-y-2">
          <label
            className="text-muted-foreground block text-[11px] font-medium"
            htmlFor="claude-auth-code"
          >
            Authentication code
          </label>
          <input
            id="claude-auth-code"
            ref={codeInputRef}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text").trim();
              // Claude codes include a '#state' suffix; auto-submit a complete
              // paste so connecting is one action (paste) instead of two.
              if (pasted && pasted.includes("#") && pasted.length > 20 && !submitting) {
                e.preventDefault();
                onSubmitCode(pasted);
                setCode("");
                setJustSent(true);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            placeholder="Paste the code from Claude"
            autoComplete="off"
            spellCheck={false}
            className="border-border bg-surface-2 focus:border-primary/50 w-full rounded-xl border px-3 py-2.5 font-mono text-[13px] outline-none"
          />
          <button
            type="button"
            onClick={submit}
            disabled={!code.trim() || submitting}
            className={cn(
              "bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold disabled:opacity-50",
            )}
          >
            {submitting && <Loader2 className="size-4 animate-spin" />}
            Connect Claude Code
          </button>
          {error && !submitting && (
            <p
              role="alert"
              className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-2 text-[11px] leading-relaxed text-rose-200"
            >
              {error}
            </p>
          )}
          {justSent && (
            <p className="text-muted-foreground text-[11px] leading-relaxed" role="status">
              {submitting
                ? "Code sent to your Claude session — keep this window open while Claude confirms…"
                : "That code wasn't accepted. Napier is fetching a fresh sign-in link above — approve it again and paste the new code (include the whole code, including any #… part)."}
            </p>
          )}
        </div>

        <p className="text-muted-foreground text-center text-[10px] leading-relaxed">
          The official Claude Code CLI runs unmodified in your isolated Napier workspace.{" "}
          <button type="button" onClick={onRetry} className="text-primary hover:underline">
            Restart sign-in
          </button>{" "}
          if the link doesn&apos;t arrive.
        </p>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

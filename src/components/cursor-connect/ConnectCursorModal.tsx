import { useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { Check, Copy, ExternalLink, Loader2, X } from "lucide-react";
import { bouncyOverlay } from "@/lib/motion";

/**
 * One-click "Connect Cursor" modal.
 *
 * The official `cursor-agent` CLI runs unmodified in the user's Fly workspace
 * with `NO_OPEN_BROWSER=1 cursor-agent login`, which prints a
 * `https://cursor.com/loginDeepControl?…` URL and waits. Approving that link
 * in the browser completes the login — there is no code to paste back (unlike
 * Claude's flow). Napier never asks for a Cursor API key, password, or session
 * token: the login lives entirely inside the user's persistent HOME on the
 * sandbox, and the bridge reports `authenticated` once `cursor-agent status`
 * confirms it, which closes this modal automatically.
 */
export function ConnectCursorModal({
  open,
  authUrl,
  onClose,
  onRetry,
}: {
  open: boolean;
  authUrl: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!open || typeof document === "undefined") return null;

  const copyLink = async () => {
    if (!authUrl) return;
    try {
      await navigator.clipboard.writeText(authUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable; the link itself remains visible/selectable.
    }
  };

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Connect Cursor"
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
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold tracking-tight">Connect Cursor</h2>
            <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
              Sign in once with your own Cursor subscription. You stay logged in across sessions —
              Napier never sees your password, API key, or session token.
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
              Open Cursor&apos;s sign-in link and approve access for the Cursor CLI.
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="border-primary/40 text-primary grid size-5 shrink-0 place-items-center rounded-full border font-mono text-[10px]">
              2
            </span>
            <span className="text-muted-foreground">
              Nothing to paste back and nothing to download — approve once and you&apos;re
              automatically connected here in Napier. Your login persists in this workspace.
            </span>
          </li>
        </ol>

        {authUrl ? (
          <>
            <a
              href={authUrl}
              target="_blank"
              rel="noreferrer"
              className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
            >
              Sign in with Cursor <ExternalLink className="size-3.5" />
            </a>
            <div className="flex items-center gap-2">
              <p className="border-border bg-surface-2 text-muted-foreground min-w-0 flex-1 truncate rounded-lg border px-2.5 py-1.5 font-mono text-[10px]">
                {authUrl}
              </p>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="border-border hover:border-primary/40 inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[10px] font-medium"
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            disabled
            className="bg-surface-2 text-muted-foreground flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
          >
            <Loader2 className="size-4 animate-spin" /> Waiting for Cursor&apos;s sign-in link…
          </button>
        )}

        <p className="text-muted-foreground text-center text-[10px] leading-relaxed">
          The official Cursor Agent CLI runs unmodified in your isolated Napier workspace.{" "}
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

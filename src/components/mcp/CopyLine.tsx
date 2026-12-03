import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** One click copies. No typing, no selecting, no mistakes. */
export function CopyLine({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="border-border bg-background flex items-center gap-2 rounded-lg border px-3 py-2">
      <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{label ?? text}</code>
      <button
        type="button"
        aria-label={`Copy ${label ?? text}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          } catch {
            // Clipboard permission denied: the command stays visible to copy by hand.
          }
        }}
        className="text-muted-foreground hover:text-foreground shrink-0"
      >
        {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}
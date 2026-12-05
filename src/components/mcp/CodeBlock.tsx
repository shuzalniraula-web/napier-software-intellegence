import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { TypedCode } from "@/components/mcp/TypedCode";

type Props = {
  title?: string;
  code: string;
  note?: string | undefined;
  /** Decides the label: bash is typed into a terminal, everything else is a file's content. */
  language?: "bash" | "json" | "toml" | "markdown";
  /** Terminal-style character reveal, used when a snippet is first chosen. */
  reveal?: boolean;
};

const KIND: Record<NonNullable<Props["language"]>, { label: string; tone: string }> = {
  bash: { label: "Run in a terminal", tone: "text-primary border-primary/40 bg-primary/10" },
  json: {
    label: "File content, not a terminal command",
    tone: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  },
  toml: {
    label: "File content, not a terminal command",
    tone: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  },
  markdown: {
    label: "Paste into your instruction file",
    tone: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  },
};

/** Clipboard API needs a secure context and permission. Browsers without it
 *  fall back to selecting a hidden textarea; if even that is blocked the user
 *  sees the real error and the code is selected for Ctrl+C instead of being
 *  left with a button that does nothing. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection fallback below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    const ok = await writeClipboard(text);
    setState(ok ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2200);
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={
        state === "failed" ? "Select the code and press Ctrl/Cmd+C" : `Copy ${label.toLowerCase()}`
      }
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
        state === "copied"
          ? "border-primary/50 bg-primary/10 text-primary"
          : state === "failed"
            ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
            : "border-white/10 text-muted-foreground hover:border-primary/40 hover:text-foreground"
      } ${className}`}
    >
      {state === "copied" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {state === "copied" ? "Copied" : state === "failed" ? "Select + copy" : label}
    </button>
  );
}

export function CodeBlock({ title, code, note, language, reveal }: Props) {
  const kind = language ? KIND[language] : null;
  return (
    <figure className="border-primary/25 bg-white/[0.025] border-l-2 py-3 pr-3 pl-4">
      {kind && <div className={`text-[11px] font-semibold ${kind.tone}`}>{kind.label}</div>}
      <figcaption className="flex items-center justify-between gap-3 pt-1.5">
        <span className="text-muted-foreground truncate font-mono text-[11px]">
          {title ?? "Snippet"}
        </span>
        <CopyButton text={code} />
      </figcaption>
      <div title="Click to copy" onClick={() => void writeClipboard(code)}>
        {reveal ? (
          <TypedCode code={code} />
        ) : (
          <pre className="overflow-x-auto pt-2 font-mono text-[12px] leading-relaxed whitespace-pre">
            <code>{code}</code>
          </pre>
        )}
      </div>
      {note && <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed">{note}</p>}
    </figure>
  );
}

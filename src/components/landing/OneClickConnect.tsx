import { useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, Check, Sparkles } from "lucide-react";

import type { Guide, GuideContext } from "@/lib/mcp-guides";
import { writeClipboard } from "@/components/mcp/CodeBlock";
import { SPRING_TACTILE, tactile } from "@/lib/motion";

/** Where each agent expects its MCP config. Terminal agents get the command
 *  copied instead — a file download would not connect anything. */
const CONFIG_FILE: Record<string, string> = {
  cursor: ".mcp.json",
  vscode: ".vscode/mcp.json",
  opencode: "opencode.json",
  windsurf: "mcp.json",
  cline: "cline_mcp_settings.json",
  zed: "settings.json",
  "claude-desktop": "claude_desktop_config.json",
};

type State = "idle" | "working" | "done" | "signin" | "error";

/**
 * The whole connection in one click: create a real access token, render the
 * agent's exact config with it, copy it, and — for file-based agents — hand
 * over correctly named file. Browsers cannot write to a local machine, so the
 * last step is always "paste once" or "drop this file in place"; everything
 * before that happens here.
 */
export function OneClickConnect({ guide, context }: { guide: Guide; context: GuideContext }) {
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<{ code: string; file?: string } | null>(null);

  const deliver = async (code: string, file?: string) => {
    const copied = await writeClipboard(code);
    if (file) {
      const blob = new Blob([code], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setMessage(`${file} downloaded and copied — drop it in place.`);
    } else {
      setMessage(
        copied
          ? "Command copied — paste it in your terminal once."
          : "Select the code above and copy it with Ctrl/Cmd+C.",
      );
    }
  };

  const connect = async () => {
    // Once connected, a second tap re-copies the exact same config — it never
    // silently creates another access token.
    if (state === "done" && prepared) {
      await deliver(prepared.code, prepared.file);
      return;
    }
    setState("working");
    setMessage("");
    try {
      const response = await fetch("/api/mcp-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: `Nykst · ${guide.name}` }),
      });
      if (response.status === 401) {
        setState("signin");
        return;
      }
      const payload = (await response.json()) as { token?: string; error?: string };
      if (!response.ok || !payload.token) {
        setMessage(payload.error ?? "Could not create a token.");
        setState("error");
        return;
      }

      const snippet = guide.snippets[0];
      const code = snippet ? snippet.code({ ...context, token: payload.token }) : "";
      const file = CONFIG_FILE[guide.id];
      setPrepared(file ? { code, file } : { code });
      await deliver(code, file);
      setState("done");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Connection failed. Try again.");
      setState("error");
    }
  };

  if (state === "signin") {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_TACTILE}
        className="mt-4 flex flex-wrap items-center gap-3"
      >
        <p className="text-muted-foreground text-[12px]">
          One sign-in, then one click connects every agent.
        </p>
        <motion.button
          type="button"
          {...tactile}
          onClick={() => window.location.assign("/api/integrations/github/start")}
          className="border-primary/40 bg-primary/10 inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold text-primary"
        >
          Sign in with GitHub <ArrowRight className="size-3" />
        </motion.button>
      </motion.div>
    );
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-3">
        <motion.button
          type="button"
          onClick={() => void connect()}
          disabled={state === "working"}
          {...tactile}
          className="premium-button inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#04222b] disabled:opacity-60"
        >
          {state === "done" ? <Check className="size-3.5" /> : <Sparkles className="size-3.5" />}
          {state === "working"
            ? "Connecting…"
            : state === "done"
              ? "Connected"
              : "Connect in one click"}
        </motion.button>
        {state === "done" && (
          <motion.span
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={SPRING_TACTILE}
            className="text-primary text-[12px]"
          >
            Nykst is in your agent.
          </motion.span>
        )}
      </div>
      {message && (
        <p
          className={`mt-2 text-[11px] ${state === "error" ? "text-amber-300" : "text-muted-foreground"}`}
        >
          {message}
        </p>
      )}
    </div>
  );
}

import { useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, Check, Download, Sparkles } from "lucide-react";

import type { Guide, GuideContext } from "@/lib/mcp-guides";
import { writeClipboard } from "@/components/mcp/CodeBlock";
import { SPRING_TACTILE, tactile } from "@/lib/motion";

/** Where each agent expects its MCP config when no install link exists. */
const CONFIG_FILE: Record<string, string> = {
  opencode: "opencode.json",
  windsurf: "mcp_config.json",
  cline: "cline_mcp_settings.json",
  zed: "settings.json",
  "claude-desktop": "claude_desktop_config.json",
};

const SERVER_NAME = "nykst";
const TERMINAL_AGENTS = new Set(["claude-code", "codex", "gemini", "other"]);

/**
 * Cursor's documented one-click install link. Its config is the server object
 * only — the name travels in `name`, and the token rides in `headers`.
 * cursor://anysphere.cursor-deeplink/mcp/install?name=...&config=<base64>
 */
function cursorInstallLink(url: string, token: string) {
  const config = { url, headers: { Authorization: `Bearer ${token}` } };
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(
    btoa(JSON.stringify(config)),
  )}`;
}

/**
 * VS Code's documented link, wrapped in the official HTTPS redirect so a web
 * page can open it. The JSON here is URL-encoded and carries its own name.
 * vscode:mcp/install?{json}  →  vscode.dev/redirect?url=...
 */
function vscodeInstallLink(url: string, token: string) {
  const config = {
    name: SERVER_NAME,
    type: "http",
    url,
    headers: { Authorization: `Bearer ${token}` },
  };
  const direct = `vscode:mcp/install?${encodeURIComponent(JSON.stringify(config))}`;
  return `https://vscode.dev/redirect?url=${encodeURIComponent(direct)}`;
}

function isMac() {
  if (typeof navigator === "undefined") return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  return /mac|iphone|ipad/i.test(platform ?? navigator.platform ?? navigator.userAgent);
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

type State = "idle" | "working" | "done" | "signin" | "error";

/**
 * Open the agent, confirm once, and Nykst is in. Cursor and VS Code have real
 * install links that do exactly that. Terminal agents get a double-click
 * installer containing their exact command. Everything else gets a correctly
 * named config file — a browser cannot write to a local machine, and pretending
 * otherwise would be the kind of claim we do not make.
 */
export function OneClickConnect({ guide, context }: { guide: Guide; context: GuideContext }) {
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<{
    code: string;
    install?: string;
    file?: string;
    terminal?: boolean;
  } | null>(null);

  const deliver = async (
    code: string,
    options: { install?: string; file?: string; terminal?: boolean; token?: string; url?: string },
  ) => {
    const copied = await writeClipboard(code);
    if (options.install) {
      // The install link opens the agent, which asks for one confirmation.
      window.location.assign(options.install);
      setMessage(`Opening ${guide.name} — confirm Nykst in the window that appears.`);
      return;
    }
    if (options.terminal && options.token && options.url) {
      const mac = isMac();
      const script = mac
        ? `#!/bin/bash\n# Nykst · ${guide.name} — double-click to connect.\nset -e\n${code}\necho "Nykst connected. Restart your agent or run /mcp to confirm."\n`
        : `# Nykst · ${guide.name} — right-click and Run with PowerShell.\n${code}\nWrite-Host "Nykst connected. Restart your agent or run /mcp to confirm."\n`;
      download(mac ? "connect-nykst.command" : "connect-nykst.ps1", script, "text/plain");
      setMessage(
        copied
          ? "Installer downloaded — double-click it (or Run with PowerShell) once."
          : "Select the code above and copy it with Ctrl/Cmd+C.",
      );
      return;
    }
    if (options.file) {
      download(options.file, code, "application/json");
      setMessage(`${options.file} downloaded and copied — drop it in place.`);
      return;
    }
    setMessage(
      copied
        ? "Command copied — paste it in your terminal once."
        : "Select the code above and copy it with Ctrl/Cmd+C.",
    );
  };

  const connect = async () => {
    if (state === "done" && prepared) {
      await deliver(prepared.code, prepared);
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

      const token = payload.token;
      const url = context.url;
      // Terminal guides carry a macOS and a Windows command — choose the one
      // that matches the machine instead of always shipping the first.
      const snippet =
        TERMINAL_AGENTS.has(guide.id) && !isMac()
          ? (guide.snippets.find((item) => /windows|powershell/i.test(item.title)) ??
            guide.snippets[0])
          : guide.snippets[0];
      const code = snippet ? snippet.code({ ...context, token }) : "";
      const install =
        guide.id === "cursor"
          ? cursorInstallLink(url, token)
          : guide.id === "vscode"
            ? vscodeInstallLink(url, token)
            : undefined;
      const file = CONFIG_FILE[guide.id];
      const options = {
        code,
        token,
        url,
        terminal: TERMINAL_AGENTS.has(guide.id),
        ...(install ? { install } : {}),
        ...(file ? { file } : {}),
      };
      setPrepared(options);
      await deliver(code, options);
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
              : guide.id === "cursor" || guide.id === "vscode"
                ? `Open in ${guide.name}`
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
      {state === "done" && prepared?.install && (
        <a
          href={prepared.install}
          className="text-muted-foreground mt-2 inline-flex items-center gap-1.5 text-[11px] hover:text-foreground"
        >
          <ArrowRight className="size-3" /> Reopen {guide.name} to finish the install
        </a>
      )}
      {state === "done" && prepared?.terminal && (
        <button
          type="button"
          onClick={() => void deliver(prepared.code, prepared)}
          className="text-muted-foreground mt-2 inline-flex items-center gap-1.5 text-[11px] hover:text-foreground"
        >
          <Download className="size-3" /> Download the installer again
        </button>
      )}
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

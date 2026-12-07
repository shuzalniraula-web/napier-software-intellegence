import { useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, Check, ClipboardCopy, Sparkles, Terminal } from "lucide-react";

import type { Guide, GuideContext } from "@/lib/mcp-guides";
import { writeClipboard } from "@/components/mcp/CodeBlock";
import { SPRING_TACTILE, tactile } from "@/lib/motion";

const SERVER_NAME = "nykst";
const TERMINAL_AGENTS = new Set(["claude-code", "codex", "gemini", "other"]);

/** Agents whose config lives in a local JSON file the user edits by hand. */
const CONFIG_FILE: Record<string, string> = {
  opencode: "opencode.json",
  windsurf: "mcp_config.json",
  cline: "cline_mcp_settings.json",
  zed: "settings.json",
  "claude-desktop": "claude_desktop_config.json",
};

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

type State = "idle" | "working" | "done" | "signin" | "error";

type Prepared = {
  code: string;
  install?: string;
  /** Agents we can genuinely deep-link into on one click. */
  deepLinked: boolean;
};

/**
 * Connect Nykst to the agent that was clicked.
 *
 * Cursor and VS Code have real one-click install links — clicking "Connect"
 * opens the agent and it asks for a single confirmation. Every other agent
 * needs a command typed into a terminal or a config file edited by hand, and a
 * browser cannot do that for the user. For those, "Connect" prepares the exact
 * command and shows the numbered steps to run it — never a mystery download.
 */
export function OneClickConnect({ guide, context }: { guide: Guide; context: GuideContext }) {
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);

  const deepLinked = guide.id === "cursor" || guide.id === "vscode";
  const isTerminal = TERMINAL_AGENTS.has(guide.id);
  const configFile = CONFIG_FILE[guide.id];

  const copy = async (code: string) => {
    const ok = await writeClipboard(code);
    setCopied(ok);
    setMessage(ok ? "Command copied — paste it where step 2 below says." : "Copy failed — select the code and copy manually.");
  };

  const connect = async () => {
    if (state === "done" && prepared) {
      if (prepared.deepLinked) window.location.assign(prepared.install!);
      else await copy(prepared.code);
      return;
    }
    setState("working");
    setMessage("");
    setCopied(false);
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

      const next: Prepared = {
        code,
        deepLinked,
        ...(install ? { install } : {}),
      };
      setPrepared(next);

      if (next.deepLinked && next.install) {
        window.location.assign(next.install);
        setMessage(`Opening ${guide.name} — confirm Nykst in the window that appears.`);
      } else {
        await copy(code);
      }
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

  // After a successful connect, show the exact steps for THIS agent. Cursor and
  // VS Code deep-linked already; the rest get numbered instructions with the
  // command ready to paste.
  if (state === "done" && prepared) {
    const steps: string[] = prepared.deepLinked
      ? [
          `${guide.name} is opening now.`,
          `Confirm "Nykst" in the permission window it shows.`,
          guide.verify,
        ]
      : isTerminal
        ? [
            `Open your terminal.`,
            `Paste the command below (already on your clipboard) and run it.`,
            `Restart ${guide.name}, then ${guide.verify.toLowerCase()}`,
          ]
        : configFile
          ? [
              `Open your ${configFile} config file.`,
              `Add the nykst server block below to it, then save.`,
              guide.verify,
            ]
          : guide.steps.length
            ? guide.steps
            : [guide.verify];

    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_TACTILE}
        className="mt-4 space-y-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300">
            <Check className="size-3.5" /> Token created
          </span>
          <motion.button
            type="button"
            {...tactile}
            onClick={() => void (prepared.deepLinked
              ? window.location.assign(prepared.install!)
              : copy(prepared.code))}
            className="border-primary/40 bg-primary/10 inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold text-primary"
          >
            {prepared.deepLinked ? (
              <>
                <ArrowRight className="size-3" /> Open {guide.name} again
              </>
            ) : copied ? (
              <>
                <Check className="size-3.5" /> Copied
              </>
            ) : (
              <>
                <ClipboardCopy className="size-3" /> Copy command again
              </>
            )}
          </motion.button>
        </div>

        <ol className="text-muted-foreground space-y-2 text-[12px] leading-relaxed">
          {steps.map((step, index) => (
            <li key={index} className="flex gap-2.5">
              <span className="bg-primary/10 text-primary mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        {!prepared.deepLinked && (
          <pre className="border-border bg-surface-2 text-foreground/90 overflow-x-auto rounded-lg border p-3 text-[11px]">
            <code>{prepared.code}</code>
          </pre>
        )}

        {guide.caveat && (
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            <span className="text-amber-300">Note:</span> {guide.caveat}
          </p>
        )}
        {message && (
          <p className="text-[11px] text-emerald-300/90">{message}</p>
        )}
        {!prepared.deepLinked && (
          <p className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px]">
            <Terminal className="size-3" /> After step {steps.length}, {guide.name} lists nykst and its tools.
          </p>
        )}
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
          {state === "working" ? (
            <ClipboardCopy className="size-3.5" />
          ) : (
            <Sparkles className="size-3.5" />
          )}
          {state === "working"
            ? "Preparing…"
            : deepLinked
              ? `Connect ${guide.name} in one click`
              : `Connect ${guide.name}`}
        </motion.button>
      </div>
      {state === "error" && message && (
        <p className="mt-2 text-[11px] text-amber-300">{message}</p>
      )}
    </div>
  );
}
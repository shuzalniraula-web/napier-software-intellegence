import { useState } from "react";
import { Bot, Download, Terminal, Workflow, X } from "lucide-react";
import { CodeBlock, CopyButton } from "@/components/mcp/CodeBlock";
import { CopyLine } from "@/components/mcp/CopyLine";
import { cn } from "@/lib/utils";

/**
 * "Connect Your Agent" — the three ways an external agent operates Napier:
 * the Agent Skill (SKILL.md), the napier CLI, and native MCP / function
 * calling. Rendered on /mcp and as a modal from the Graph header, so it is
 * one click away inside Buildspace and Co Work as well.
 */

type Tab = "skill" | "cli" | "mcp";

const TABS: Array<{ id: Tab; label: string; icon: typeof Bot }> = [
  { id: "skill", label: "Agent Skill", icon: Bot },
  { id: "cli", label: "CLI + Bash", icon: Terminal },
  { id: "mcp", label: "MCP / Function Calling", icon: Workflow },
];

export function ConnectAgent({
  endpoint,
  token,
}: {
  /** Full MCP endpoint URL, e.g. https://…/api/mcp */
  endpoint: string;
  /** Real napier_ token when the page already minted one; otherwise null. */
  token?: string | null;
}) {
  const [tab, setTab] = useState<Tab>("skill");
  const origin = endpoint.replace(/\/api\/mcp$/, "");
  const bearer = token ?? "YOUR_NAPIER_TOKEN";
  const skillInstall = [
    `mkdir -p ~/.claude/skills/napier`,
    `curl -fsSL ${origin}/api/skills/napier -o ~/.claude/skills/napier/SKILL.md`,
  ].join("\n");
  const cliInstall = [
    `git clone https://github.com/shuzalniraula-web/napier-software-intellegence.git napier`,
    `cd napier && npm i -g .`,
    `export NAPIER_TOKEN="${bearer}"`,
    `export NAPIER_REPO="owner/repo"`,
  ].join("\n");
  const cliUse = [
    `napier health --json`,
    `napier monitoring --repo owner/repo --json`,
    `napier incidents --json`,
    `napier check https://your-production.example/health --repo owner/repo --json`,
  ].join("\n");
  const claudeCodeConfig = JSON.stringify(
    {
      mcpServers: {
        napier: {
          type: "http",
          url: endpoint,
          headers: { Authorization: `Bearer ${bearer}` },
        },
      },
    },
    null,
    2,
  );
  const codexConfig = [
    `[mcp_servers.napier]`,
    `url = "${endpoint}"`,
    `bearer_token_env_var = "NAPIER_TOKEN"`,
  ].join("\n");
  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        napier: { url: endpoint, headers: { Authorization: `Bearer ${bearer}` } },
      },
    },
    null,
    2,
  );

  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Agent connection modes">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
              tab === id
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border bg-surface text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "skill" && (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground text-[13px] leading-relaxed">
            One file teaches Claude Code when to check live monitoring, GitHub events and incidents —
            and when to stay out of the way. Install it once, use it in every project.
          </p>
          <CodeBlock
            title="Install the skill (one command)"
            language="bash"
            code={skillInstall}
            note="Project-scoped instead? Swap ~/.claude/skills for ./.claude/skills in your repo. The repo also ships the same file at .claude/skills/napier/SKILL.md."
          />
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`${origin}/api/skills/napier`}
              className="border-border bg-surface hover:bg-surface-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
            >
              <Download className="size-3.5" /> Download SKILL.md
            </a>
            <CopyButton text={skillInstall} label="Copy install command" />
          </div>
        </div>
      )}

      {tab === "cli" && (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground text-[13px] leading-relaxed">
            The <code className="font-mono text-[12px]">napier</code> CLI wraps the same APIs for
            bash, CI and sandboxes. Every command takes <code className="font-mono text-[12px]">--json</code> and
            prints only JSON on stdout, ready to pipe into <code className="font-mono text-[12px]">jq</code>.
          </p>
          <CodeBlock
            title="Install + authenticate (token lives in your env, never in a file)"
            language="bash"
            code={cliInstall}
            note="Create the scoped token on this page first. No token? health still works; monitoring commands need one."
          />
          <CodeBlock title="Everyday commands" language="bash" code={cliUse} />
        </div>
      )}

      {tab === "mcp" && (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground text-[13px] leading-relaxed">
            Native function calling over Streamable HTTP — the same typed tools, including{" "}
            <code className="font-mono text-[12px]">get_monitoring_status</code>,{" "}
            <code className="font-mono text-[12px]">list_incidents</code> and{" "}
            <code className="font-mono text-[12px]">trigger_health_check</code>. Non-MCP agents can
            read the identical contracts at <code className="font-mono text-[12px]">/api/mcp/tools.json</code>.
          </p>
          <CopyLine text={endpoint} label={`${endpoint}  ·  Streamable HTTP`} />
          <CodeBlock
            title=".mcp.json — Claude Code"
            language="json"
            code={claudeCodeConfig}
            note="On claude.ai / ChatGPT, skip the header entirely: add the URL as a connector and sign in with GitHub (OAuth)."
          />
          <CodeBlock title="~/.codex/config.toml — Codex" language="toml" code={codexConfig} />
          <CodeBlock title="~/.cursor/mcp.json — Cursor" language="json" code={cursorConfig} />
        </div>
      )}
    </div>
  );
}

export function ConnectAgentSection({
  endpoint,
  token,
}: {
  endpoint: string;
  token?: string | null;
}) {
  return (
    <section className="border-border bg-card/50 mt-10 rounded-2xl border p-5">
      <h2 className="text-base font-semibold tracking-tight">Connect Your Agent</h2>
      <p className="text-muted-foreground mt-1 text-[13px] leading-relaxed">
        Three ways in — an Agent Skill, a CLI for bash, and native MCP function calling. Same
        account, same evidence.
      </p>
      <div className="mt-4">
        <ConnectAgent endpoint={endpoint} token={token} />
      </div>
    </section>
  );
}

export function ConnectAgentModal({
  endpoint,
  onClose,
}: {
  endpoint: string;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Connect your agent"
    >
      <div
        className="border-border bg-card max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Connect Your Agent</h2>
            <p className="text-muted-foreground mt-1 text-[13px] leading-relaxed">
              Skill, CLI, or MCP — the same Napier evidence for Claude Code, Codex, Cursor and any
              other MCP client.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted-foreground hover:text-foreground shrink-0 rounded-lg p-1.5"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="mt-4">
          <ConnectAgent endpoint={endpoint} />
        </div>
      </div>
    </div>
  );
}

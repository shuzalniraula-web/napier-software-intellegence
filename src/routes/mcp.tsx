import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, GitBranch } from "lucide-react";
import { CodeBlock, CopyButton } from "@/components/mcp/CodeBlock";
import { CopyLine } from "@/components/mcp/CopyLine";
import { TokenPanel } from "@/components/mcp/TokenPanel";
import {
  AGENT_RULES,
  GITHUB_APP_INSTALL_URL,
  GUIDES,
  PRODUCTION_ORIGIN,
  RULE_FILES,
  TOKEN_PLACEHOLDER,
  TOOLS,
  TOOL_GROUPS,
} from "@/lib/mcp-guides";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/mcp")({
  head: () => ({
    meta: [
      { title: "Connect Nykst to your AI coding agent — MCP guide" },
      {
        name: "description",
        content:
          "Setup guides for Claude Code, Cursor, VS Code, Codex, Gemini CLI, Windsurf, Cline, Zed and Claude Desktop. Let your AI agent ask Nykst what a change will break before it writes code.",
      },
      { property: "og:title", content: "Connect Nykst to your AI coding agent" },
      {
        property: "og:description",
        content: "Your agent asks Nykst what a change will break before it writes code.",
      },
    ],
  }),
  component: McpGuidePage,
});

/**
 * The guide used to be nine screens long and opened with a picture of the
 * whole board. The board is a product tour, not a setup step, so it moved
 * out of the way. What remains is the shortest path to a working agent,
 * with the deeper material available when someone actually needs it.
 */

/** One plain instruction per agent. One line to copy, then one question to ask. */
const QUICK: Record<string, string> = {
  "claude-code": "Run this once in a terminal. Nykst then works in every project.",
  cursor: "Paste this into ~/.cursor/mcp.json. That is the whole setup.",
  vscode: "Paste this into .vscode/mcp.json. VS Code asks for the token itself.",
  codex: "Run this once in a terminal, then restart Codex.",
  gemini: "Run this once in a terminal, then restart Gemini CLI.",
  opencode: "Paste this into opencode.json. That is the whole setup.",
  windsurf: "Paste this into Windsurf's MCP config. That is the whole setup.",
  cline: "Paste this into Cline's MCP settings. That is the whole setup.",
  zed: "Paste this into Zed's settings.json. That is the whole setup.",
  "claude-desktop": "Paste this into Claude Desktop's config, then restart it.",
  other: "Add this HTTP server to your agent's MCP settings.",
};

function Step({
  n,
  title,
  hint,
  children,
}: {
  n: number;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="py-5">
      <div className="flex items-start gap-3.5">
        <span className="border-primary/40 bg-primary/10 text-primary mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-semibold">
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <p className="text-muted-foreground mt-1 text-[13px] leading-relaxed">{hint}</p>
        </div>
      </div>
      {children && <div className="mt-4 sm:pl-9">{children}</div>}
    </section>
  );
}

function More({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <details className="premium-hover border-border bg-card/40 group rounded-2xl border">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">{hint}</span>
        </span>
        <ChevronDown className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className="border-border space-y-4 border-t px-5 py-5">{children}</div>
    </details>
  );
}

function McpGuidePage() {
  const [origin, setOrigin] = useState(PRODUCTION_ORIGIN);
  const [token, setToken] = useState<string | null>(null);
  const [activeId, setActiveId] = useState(GUIDES[0]!.id);

  useEffect(() => {
    setOrigin(window.location.origin);
    const syncFromHash = () => {
      const fromHash = window.location.hash.replace(/^#/, "");
      if (GUIDES.some((guide) => guide.id === fromHash)) setActiveId(fromHash);
    };
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const guide = GUIDES.find((item) => item.id === activeId) ?? GUIDES[0]!;
  const ctx = useMemo(
    () => ({ url: `${origin}/api/mcp`, token: token ?? TOKEN_PLACEHOLDER }),
    [origin, token],
  );

  const choose = (id: string) => {
    setActiveId(id);
    window.history.replaceState(null, "", `#${id}`);
  };

  return (
    <main className="nykst-surface bg-background text-foreground min-h-screen">
      <header className="premium-header border-border sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="text-[13px] font-semibold tracking-normal">Nykst</span>
        </Link>
        <nav className="flex items-center gap-4 text-xs">
          <Link to="/graph" className="text-muted-foreground hover:text-foreground">
            Graph
          </Link>
          <Link to="/" className="text-muted-foreground hover:text-foreground">
            Home
          </Link>
        </nav>
      </header>

      <div className="mx-auto w-full max-w-2xl px-4 pt-12 pb-24 sm:px-6 sm:pt-16">
        <p className="text-primary font-mono text-[10px] tracking-normal">AI agents (MCP)</p>
        <h1 className="font-display mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Let your agent see what Nykst knows.
        </h1>
        <p className="text-muted-foreground mt-3 text-[15px] leading-relaxed">
          Before your agent writes code, Nykst tells it what could break. Three steps, about two
          minutes.
        </p>

        <div className="mt-10 space-y-7">
          <Step
            n={1}
            title="Map a repository"
            hint="Nykst can only answer about repositories you have mapped. You choose what it reads. It never writes to your code."
          >
            <Link
              to="/"
              className="bg-primary text-primary-foreground inline-flex rounded-lg px-4 py-2 text-xs font-semibold"
            >
              Connect GitHub
            </Link>
          </Step>

          <Step
            n={2}
            title="Create an access token"
            hint="This lets your agent read the analysis of your repositories and nothing else. Nykst stores only a hash."
          >
            <TokenPanel token={token} onCreated={setToken} />
          </Step>

          <Step
            n={3}
            title="Add Nykst to your agent"
            hint="Copy one line. Ask one question. Everything else is optional."
          >
            <div
              role="tablist"
              aria-label="AI coding agents"
              className="border-border flex flex-wrap gap-1.5 border-b pb-3"
            >
              {GUIDES.map((item) => (
                <button
                  key={item.id}
                  role="tab"
                  aria-selected={item.id === guide.id}
                  onClick={() => choose(item.id)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                    item.id === guide.id
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-surface hover:text-foreground",
                  )}
                >
                  {item.name}
                </button>
              ))}
            </div>

            <div role="tabpanel" className="mt-4">
              {/* One line, one paste. Everything else is tucked away below. */}
              <p className="text-[14px] font-medium">{QUICK[guide.id] ?? guide.summary}</p>
              {!token && (
                <p className="border-l-2 border-amber-500/40 bg-amber-500/[0.04] mt-3 py-2 pl-4 text-xs leading-relaxed text-amber-300">
                  This contains {TOKEN_PLACEHOLDER}. Create a token in step 2 and it fills in
                  itself.
                </p>
              )}

              {guide.snippets[0] && (
                <div className="mt-4">
                  <CodeBlock
                    title={guide.snippets[0].title}
                    language={guide.snippets[0].language}
                    code={guide.snippets[0].code(ctx)}
                  />
                </div>
              )}

              <p className="text-primary mt-3 text-[12px]">Check: {guide.verify}</p>

              {/* The fastest path to value, ready to paste into the agent. */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                <div>
                  <p className="text-[13px] font-semibold">Now ask your agent</p>
                  <p className="text-muted-foreground text-[11px]">
                    This is where the value starts.
                  </p>
                </div>
                <CopyLine
                  text="Using Nykst, tell me what this change would break before I write it."
                  label="Copy this prompt"
                />
              </div>

              <details className="group mt-4">
                <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center gap-1.5 text-[11px] [&::-webkit-details-marker]:hidden">
                  More options and details
                  <ChevronDown className="size-3 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-3 space-y-4">
                  <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-[12px] leading-relaxed">
                    {guide.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  {guide.snippets.slice(1).map((snippet) => (
                    <CodeBlock
                      key={snippet.title}
                      title={snippet.title}
                      language={snippet.language}
                      code={snippet.code(ctx)}
                      note={snippet.note}
                    />
                  ))}
                </div>
              </details>
            </div>
          </Step>
        </div>

        <div className="mt-10 space-y-6">
          <More
            title="What your agent can ask Nykst"
            hint={`${TOOLS.length} tools, four jobs. Your agent calls them on its own, or you can name one.`}
          >
            {TOOL_GROUPS.map((group) => (
              <div key={group.id}>
                <h3 className="text-xs font-semibold">{group.title}</h3>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                  {group.blurb}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {TOOLS.filter((tool) => tool.group === group.id).map((tool) => (
                    <li key={tool.name} className="bg-white/[0.02] px-3 py-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <code className="text-primary font-mono text-[11px]">{tool.name}</code>
                        <span className="text-muted-foreground text-[10px]">{tool.example}</span>
                      </div>
                      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                        {tool.summary}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </More>

          <More
            title="Protect every pull request"
            hint="One paste gives your agent the whole picture. A required check stops a breaking edit before it merges."
          >
            <CodeBlock
              title="Add to your agent instruction file"
              language="markdown"
              code={AGENT_RULES}
            />
            <ul className="text-muted-foreground space-y-1 text-[11px]">
              {RULE_FILES.map((item) => (
                <li key={item.file}>
                  <span className="text-foreground font-mono">{item.file}</span> for {item.tool}
                </li>
              ))}
            </ul>
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold"
            >
              <GitBranch className="size-3.5" /> Turn on protection
            </a>
            <div className="space-y-1.5 py-2 pl-4 border-l-2 border-primary/25">
              <p className="text-xs font-semibold">Also on your own machine</p>
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                One command stops a risky change before it leaves your laptop.
              </p>
              <CopyLine text="npm run nykst:hook" />
            </div>
          </More>

          <More
            title="Float Nykst in any browser tab"
            hint="The same board can float over any page you control. No token, no extension, no build step."
          >
            <CodeBlock
              title="Add one line before the closing body tag"
              language="json"
              code={`<script src="${PRODUCTION_ORIGIN}/nykst-float.js"></script>`}
              note="The bubble drags anywhere and remembers where you left it."
            />
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              No access to the page source? Make a bookmark and paste this into its URL field.
            </p>
            <div className="flex items-start gap-2 bg-white/[0.025] px-3 py-2">
              <code className="text-primary min-w-0 flex-1 break-all font-mono text-[10px] leading-relaxed">
                {`javascript:(function(){var s=document.createElement('script');s.src='${PRODUCTION_ORIGIN}/nykst-float.js';document.body.appendChild(s)})()`}
              </code>
              <CopyButton
                text={`javascript:(function(){var s=document.createElement('script');s.src='${PRODUCTION_ORIGIN}/nykst-float.js';document.body.appendChild(s)})()`}
              />
            </div>
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              In a terminal agent the same board opens as a companion window beside your terminal,
              through the artifact links in your chat.
            </p>
          </More>

          <More
            title="Troubleshooting"
            hint="The usual four problems and exactly what to do about them."
          >
            <dl className="space-y-3 text-[13px]">
              <div>
                <dt className="font-medium">Error 401 or a token message</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  No token was sent, it is still the placeholder, it does not start with nyk_, or it
                  was revoked. Create a new token in step 2 and paste it in.
                </dd>
              </div>
              <div>
                <dt className="font-medium">Command not found</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  The tool is not installed yet. Check with claude --version, codex --version or
                  gemini --version. On Windows open a new terminal after installing and use the
                  PowerShell snippet.
                </dd>
              </div>
              <div>
                <dt className="font-medium">An error in VS Code</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  Run MCP: List Servers from the command palette, choose nykst, then Show Output. It
                  prints the exact reason.
                </dd>
              </div>
              <div>
                <dt className="font-medium">No repository has been analyzed yet</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  Map a repository first. If it was mapped before code analysis existed, open the
                  graph and press Re-analyze. Answers come from the last mapping.
                </dd>
              </div>
            </dl>
          </More>
        </div>
      </div>
    </main>
  );
}

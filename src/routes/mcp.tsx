import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, GitBranch } from "lucide-react";

import { CodeBlock } from "@/components/mcp/CodeBlock";
import { CopyLine } from "@/components/mcp/CopyLine";
import { FloatingInstall } from "@/components/mcp/FloatingInstall";
import { TokenPanel } from "@/components/mcp/TokenPanel";
import { ConnectAgentSection } from "@/components/mcp/ConnectAgent";
import { AGENT_RULES, GITHUB_APP_INSTALL_URL, RULE_FILES } from "@/lib/mcp-guides";

export const Route = createFileRoute("/mcp")({
  head: () => ({
    meta: [
      { title: "Connect Napier to your AI coding agent — MCP guide" },
      {
        name: "description",
        content:
          "Create a token, ask your agent one question, and protect every pull request with Napier's evidence.",
      },
      { property: "og:title", content: "Connect Napier to your AI coding agent" },
      {
        property: "og:description",
        content: "Your agent asks Napier what a change will break before it writes code.",
      },
    ],
  }),
  component: McpGuidePage,
});

/**
 * The short path: a token, one question, and protection. Agent-by-agent setup
 * lives on the main dashboard where people already are — repeating the whole
 * catalogue here made this page feel like a manual instead of a step.
 */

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
  const [token, setToken] = useState<string | null>(null);
  // The tool list is read from the live public discovery endpoint, so this
  // page can never drift from what the server actually exposes.
  const [tools, setTools] = useState<string[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);
  const endpoint =
    typeof window === "undefined"
      ? "https://napier-software-intelligence.shuzalniraula.workers.dev/api/mcp"
      : `${window.location.origin}/api/mcp`;

  useEffect(() => {
    let alive = true;
    fetch("/api/mcp/tools")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && Array.isArray(data?.tools)) setTools(data.tools as string[]);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setToolsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="nykst-surface bg-background text-foreground min-h-screen">
      <header className="premium-header border-border sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="text-[13px] font-semibold tracking-normal">Napier</span>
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
          Let your agent see what Napier knows.
        </h1>
        <p className="text-muted-foreground mt-3 text-[15px] leading-relaxed">
          One token, one click to connect your agent, one guard on every pull request. About a
          minute. Claude and ChatGPT connect with GitHub sign-in (OAuth) instead — no token to
          paste.
        </p>

        {/* The widget used to be discoverable only by reading a comment inside
            Napier-float.js, and this page repeated its own intro in a stray
            paragraph. The install is now the first thing on the page: try the
            bubble here, then copy the one line that puts it on any site. */}
        <div className="mt-8">
          <FloatingInstall />
        </div>

        <div className="mt-10 space-y-7">
          <Step
            n={1}
            title="Create an access token"
            hint="This lets your agent read the analysis of your repositories and nothing else. Napier stores only a hash."
          >
            <TokenPanel token={token} onCreated={setToken} />
          </Step>
        </div>

        <ConnectAgentSection endpoint={endpoint} token={token} />

        {/* The two things a person actually needs to paste into an agent:
            the endpoint and the exact tools it exposes. */}
        <section className="border-border bg-card/50 mt-10 rounded-2xl border p-5">
            <h2 className="text-sm font-semibold">The endpoint and the tools</h2>
            <p className="text-muted-foreground mt-1 text-[12px] leading-relaxed">
              Paste this URL into your agent's MCP config and send the token as{" "}
              <code className="font-mono text-[11px]">Authorization: Bearer &lt;token&gt;</code>. In
              Claude and ChatGPT there is nothing to paste: add the URL as a connector and sign
              in.
            </p>
            <div className="border-border bg-background mt-3 flex items-center gap-2 rounded-lg border px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{endpoint}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(endpoint)}
                className="text-primary shrink-0 text-[11px] hover:underline"
              >
                Copy
              </button>
            </div>
            <div className="mt-4">
              <p className="text-[10px] font-semibold tracking-wide uppercase">
                Tools available now
                {tools.length ? ` · ${tools.length}` : ""}
              </p>
              {toolsLoading ? (
                <p className="text-muted-foreground mt-2 text-[11px]">Reading the live tool list…</p>
              ) : tools.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tools.map((tool) => (
                    <span
                      key={tool}
                      className="border-border bg-surface rounded-full border px-2.5 py-1 font-mono text-[10px]"
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground mt-2 text-[11px]">
                  The tool list could not be read. The endpoint is still live.
                </p>
              )}
            </div>
          </section>

          <div className="mt-10 space-y-6">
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
              <CopyLine text="npm run napier:hook" />
            </div>
          </More>

          <More
            title="Troubleshooting"
            hint="The usual four problems and exactly what to do about them."
          >
            <dl className="space-y-3 text-[13px]">
              <div>
                <dt className="font-medium">Error 401 or a token message</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  No token was sent, it is still a placeholder, it does not start with napier_, or it
                  was revoked. Create a new token above and use it in your agent.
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
                  Run MCP: List Servers from the command palette, choose napier, then Show Output. It
                  prints the exact reason.
                </dd>
              </div>
              <div>
                <dt className="font-medium">No repository has been analyzed yet</dt>
                <dd className="text-muted-foreground mt-1 leading-relaxed">
                  Connect a repository from the main dashboard. If it was mapped before code
                  analysis existed, open the graph and press Re-analyze. Answers come from the last
                  mapping.
                </dd>
              </div>
            </dl>
          </More>
        </div>
      </div>
    </main>
  );
}

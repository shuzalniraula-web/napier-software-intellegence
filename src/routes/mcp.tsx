import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { GitBranch, LoaderCircle } from "lucide-react";
import { CodeBlock } from "@/components/mcp/CodeBlock";
import { CopyLine } from "@/components/mcp/CopyLine";
import { TokenPanel } from "@/components/mcp/TokenPanel";
import { NykstBoard } from "@/components/NykstBoard";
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

function StepHeading({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="border-primary/40 bg-primary/10 text-primary mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-semibold">
        {n}
      </span>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {children && (
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed">{children}</p>
        )}
      </div>
    </div>
  );
}

function McpGuidePage() {
  const [origin, setOrigin] = useState(PRODUCTION_ORIGIN);
  const [token, setToken] = useState<string | null>(null);
  const [activeId, setActiveId] = useState(GUIDES[0]!.id);

  useEffect(() => {
    setOrigin(window.location.origin);
    // Links like /mcp#cursor pick the tab, on first load and when the hash changes later.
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
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border bg-card/80 sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="glow-ring bg-primary size-2 rounded-full" />
          <span className="text-[13px] font-semibold tracking-[0.24em]">Nykst</span>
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

      <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-24 sm:px-6 sm:pt-16">
        <section className="mb-14" aria-label="The Nykst dashboard">
          <p className="text-primary font-mono text-[10px] tracking-[0.28em] uppercase">
            The floating Nykst
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">
            Everything you get — one person, one team, and the evidence
          </h2>
          <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
            This is the board your agents see. Three tabs: what works alone, what only a team gets,
            and the facts behind any file. Here they explain Nykst; inside your coding agent they are
            operational.
          </p>
          <div className="mt-5 flex justify-center">
            <NykstBoard variant="dashboard" standalone />
          </div>
        </section>
        <p className="text-primary font-mono text-[10px] tracking-[0.28em] uppercase">
          Model Context Protocol
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
          Use Nykst inside your AI coding agent
        </h1>
        <p className="text-muted-foreground mt-4 text-base leading-relaxed">
          Before your agent edits a file, it can ask Nykst what that change will break: which files
          import it, which pages and API routes it reaches, which tests cover it, and which database
          tables and services it touches. It takes a few minutes to set up and works with any agent
          that supports MCP.
        </p>

        <section className="mt-12 space-y-4">
          <StepHeading n={1} title="Map a repository">
            Nykst can only answer about repositories you have mapped. Connect GitHub, choose a
            repository and press Start mapping. You choose which repositories Nykst can read, and it
            never writes to them.
          </StepHeading>
          <div className="pl-9">
            <Link
              to="/"
              className="border-border bg-surface hover:bg-surface-2 inline-block rounded-lg border px-4 py-2 text-xs font-semibold transition-colors"
            >
              Connect GitHub and map a repo →
            </Link>
          </div>
        </section>

        <section className="mt-12 space-y-4">
          <StepHeading n={2} title="Create an access token">
            The token lets your agent read the analysis of your repositories, and nothing else.
            Nykst stores only a hash of it. You can revoke it here at any time.
          </StepHeading>
          <div className="pl-9">
            <TokenPanel token={token} onCreated={setToken} />
          </div>
        </section>

        <section className="mt-12 space-y-4">
          <StepHeading n={3} title="Add Nykst to your agent">
            Pick your tool.
          </StepHeading>

          <div className="pl-0 sm:pl-9">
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
                      : "border-border text-muted-foreground hover:text-foreground hover:bg-surface",
                  )}
                >
                  {item.name}
                </button>
              ))}
            </div>

            <div role="tabpanel" className="mt-5 space-y-5">
              <div>
                <h3 className="text-base font-semibold">{guide.name}</h3>
                <p className="text-muted-foreground mt-1 text-sm">{guide.summary}</p>
              </div>

              {!token && (
                <p className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-300">
                  The snippets below contain {TOKEN_PLACEHOLDER}. Create a token in step 2 and they
                  fill in automatically.
                </p>
              )}

              <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm leading-relaxed">
                {guide.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>

              {guide.snippets.map((snippet) => (
                <CodeBlock
                  key={snippet.title}
                  title={snippet.title}
                  language={snippet.language}
                  code={snippet.code(ctx)}
                  note={snippet.note}
                />
              ))}

              <p className="text-sm">
                <span className="text-primary font-semibold">Check it worked: </span>
                <span className="text-muted-foreground">{guide.verify}</span>
              </p>
              {guide.caveat && (
                <p className="text-muted-foreground border-border rounded-lg border border-dashed px-3 py-2 text-xs leading-relaxed">
                  {guide.caveat}
                </p>
              )}
            </div>
          </div>
        </section>

        <section className="mt-12 space-y-4">
          <StepHeading n={4} title="What your agent can do with Nykst">
            Ten tools, four jobs. Your agent calls them on its own, or you can name one.
          </StepHeading>
          <div className="space-y-8 pl-0 sm:pl-9">
            {TOOL_GROUPS.map((group) => (
              <div key={group.id}>
                <h3 className="text-base font-semibold">{group.title}</h3>
                <p className="text-muted-foreground mt-1 text-sm leading-relaxed">{group.blurb}</p>
                <ul className="mt-3 space-y-2">
                  {TOOLS.filter((tool) => tool.group === group.id).map((tool) => (
                    <li
                      key={tool.name}
                      className="border-border bg-surface rounded-xl border px-4 py-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <code className="text-primary font-mono text-[13px]">{tool.name}</code>
                        <span className="text-muted-foreground text-[11px]">“{tool.example}”</span>
                      </div>
                      <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
                        {tool.summary}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-12 space-y-4">
          <StepHeading n={5} title="Make your agent check Nykst automatically">
            One paste, and your agent gets the whole picture before its first answer: the code map,
            what your company already learned here, and the guard policy. Then every change starts
            with a check — and a breaking edit is stopped before it is written.
          </StepHeading>
          <div className="space-y-3 pl-0 sm:pl-9">
            <CodeBlock
              title="Add to your agent's instruction file"
              language="markdown"
              code={AGENT_RULES}
            />
            <ul className="text-muted-foreground space-y-1 text-xs">
              {RULE_FILES.map((item) => (
                <li key={item.file}>
                  <span className="text-foreground font-mono">{item.file}</span> for {item.tool}
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-xs leading-relaxed">
              Words make an agent want to check. This makes it impossible not to — the pull request
              gets a failing check, and the comment tells you why. One click, nothing to install.
            </p>
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
            >
              <GitBranch className="size-4" /> Turn on protection →
            </a>
            <p className="text-muted-foreground text-xs leading-relaxed">
              Every pull request then gets a Nykst check and a comment on the diff: what breaks, what
              happened here before, and the tests to run. Mark{" "}
              <span className="text-foreground font-mono">Nykst</span> as a required check in branch
              protection and a breaking change cannot merge.
            </p>
            <div className="border-border bg-surface/40 space-y-2 rounded-xl border p-4">
              <p className="text-xs font-semibold">Also on your own machine</p>
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                One command stops a risky change before it ever leaves your laptop.
              </p>
              <CopyLine text="npm run nykst:hook" />
            </div>
          </div>
        </section>

        <section className="mt-12 space-y-4">
          <StepHeading n={6} title="Float Nykst in any browser tab">
            The same board that lives inside your coding agent can float over any web page — like
            the Loom bubble while recording. No token, no extension, no build step.
          </StepHeading>
          <div className="pl-0 space-y-4 sm:pl-9">
            <CodeBlock
              title="Add one line to any page you control"
              language="html"
              code={`<script src="${PRODUCTION_ORIGIN}/nykst-float.js"></script>`}
              note="Paste before </body>. The bubble drags anywhere and remembers where you left it."
            />
            <div className="border-border bg-surface/40 space-y-2 rounded-xl border p-4">
              <p className="text-xs font-semibold">No access to the page source?</p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Make a bookmark anywhere, then paste this into its URL field. Click the bookmark on
                any page and the bubble appears.
              </p>
              <CodeBlock
                title="Bookmarklet URL"
                language="text"
                code={`javascript:(function(){var s=document.createElement('script');s.src='${PRODUCTION_ORIGIN}/nykst-float.js';document.body.appendChild(s)})()`}
                note="Browsers only run bookmarklets from a real bookmark — pasting into the address bar will not work."
              />
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              Inside a coding agent you already have this: the MCP tools return an artifact link, and
              every artifact opens the same three-tab board. Terminal agents such as Claude Code,
              Codex CLI and OpenCode have no browser window to float over — there, the bubble&apos;s
              equivalent is the <span className="text-foreground font-mono">/companion</span> window
              beside your terminal and the artifact links in your chat.
            </p>
          </div>
        </section>

        <section className="border-border mt-14 border-t pt-8">
          <h2 className="text-base font-semibold">Troubleshooting and safety</h2>
          <dl className="mt-4 space-y-4 text-sm">
            <div>
              <dt className="font-medium">Error 401, or “token” in the message</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                Nykst tells you what is wrong: no token sent, the token is still the placeholder
                YOUR_Nykst_TOKEN, it doesn't start with nyk_, or it was revoked. Create a new token
                in step 2 and paste it in place of the placeholder.
              </dd>
            </div>
            <div>
              <dt className="font-medium">“command not found” or the command does nothing</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                The tool itself isn't installed yet. Check with claude --version, codex --version or
                gemini --version. On Windows, open a new terminal after installing, and use
                PowerShell: the export command only exists on macOS and Linux, so use the Windows
                PowerShell snippet where there is one.
              </dd>
            </div>
            <div>
              <dt className="font-medium">An error in VS Code</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                Run MCP: List Servers from the command palette, choose nykst, and pick Show Output.
                It prints the exact reason. Send that text to us if it isn't clear.
              </dd>
            </div>
            <div>
              <dt className="font-medium">“No repository has been analyzed yet”</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                Map a repository first (step 1). If Nykst says the repository was mapped before code
                analysis existed, open the graph and press Re-analyze.
              </dd>
            </div>
            <div>
              <dt className="font-medium">The answers look out of date</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                Nykst answers from the last time you mapped the repository. Press Re-analyze in the
                graph after you push changes.
              </dd>
            </div>
            <div>
              <dt className="font-medium">What can the token do?</dt>
              <dd className="text-muted-foreground mt-1 leading-relaxed">
                Read the analysis of repositories you mapped: file paths, names of functions and
                exports, import connections, commit and pull request titles. It cannot read file
                contents or change anything on GitHub. Revoke it above whenever you want.
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </main>
  );
}

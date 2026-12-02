import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { GithubConnectPanel } from "@/components/graph/GithubConnectPanel";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { cn } from "@/lib/utils";
import {
  githubConnectedLocally,
  rememberGithubConnected,
} from "@/lib/github-connection";
import { Menu, X } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Nykst — The Operating System for Your Company's Software" },
      {
        name: "description",
        content:
          "Nykst builds one living system model of your company's software so you can see what a change will break before it ships. AI agents work from that same evidence.",
      },
      {
        property: "og:title",
        content: "Nykst — The Operating System for Your Company's Software",
      },
      {
        property: "og:description",
        content:
          "One living system model for your whole company. Connect GitHub, see what breaks before you ship, and review changes with AI agents grounded in evidence.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [githubConnected, setGithubConnected] = useState(false);
  const [checkingGithub, setCheckingGithub] = useState(true);
  const [githubNotice, setGithubNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const githubResult = params.get("github");
    if (githubConnectedLocally()) setGithubConnected(true);
    if (githubResult === "connected") {
      rememberGithubConnected();
      setGithubConnected(true);
    }
    if (githubResult === "requested")
      setGithubNotice(
        "Access requested. An owner of that organization has to approve Nykst on GitHub first.",
      );
    if (githubResult === "expired")
      setGithubNotice("That GitHub sign-in link expired. Click Connect GitHub to try again.");
    if (githubResult === "failed")
      setGithubNotice(
        `GitHub sign-in failed: ${params.get("reason") ?? "unknown error"}. Please try again.`,
      );
    // Drop the result from the address bar so a refresh does not replay it.
    if (githubResult) window.history.replaceState(null, "", window.location.pathname);
    void fetch("/api/integrations/github/organizations")
      .then((response) => {
        if (!active) return;
        if (response.ok) {
          rememberGithubConnected();
          setGithubConnected(true);
        } else if (githubConnectedLocally()) {
          setGithubNotice(
            "We couldn't verify GitHub right now. Your saved repositories are still here — retry in a moment.",
          );
        }
      })
      .catch(() => {
        if (active && githubConnectedLocally())
          setGithubNotice(
            "We couldn't verify GitHub right now. Your saved repositories are still here.",
          );
      })
      .finally(() => {
        if (active) setCheckingGithub(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const menuItems = [
    ["/about", "About Nykst", "The intelligence layer above your software."],
    ["/advantages", "Advantages of using Nykst", "Why understanding compounds across the organization."],
    ["/value", "Value that Nykst gives", "What becomes easier, safer, and more explainable."],
    ["/lessons", "Lessons", "What software organizations learn from their systems."],
  ] as const;

  const connect = async () => {
    // Reuse an existing valid connection instead of restarting OAuth.
    try {
      const response = await fetch("/api/integrations/github/organizations");
      if (response.ok) {
        rememberGithubConnected();
        setGithubConnected(true);
        return;
      }
    } catch {
      // Fall through to the GitHub connect flow.
    }
    window.location.assign("/api/integrations/github/start");
  };

  return (
    <main className="relative min-h-screen overflow-hidden">
      {menuOpen && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm" onClick={() => setMenuOpen(false)}>
          <aside className="bg-card border-border animate-rise absolute top-0 right-0 flex h-full w-[min(360px,88vw)] flex-col border-l p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div><span className="text-primary text-[10px] font-mono tracking-[0.24em]">Explore Nykst</span><h2 className="mt-1 text-lg font-semibold">A clearer way into the system</h2></div>
              <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className="text-muted-foreground hover:text-foreground rounded-lg p-2"><X className="size-4" /></button>
            </div>
            <nav className="mt-5 space-y-2">
              {menuItems.map(([to, label, hint]) => <Link key={to} to={to} onClick={() => setMenuOpen(false)} className="group block rounded-xl border border-border p-4 transition hover:border-primary/50 hover:bg-primary/5"><span className="font-medium group-hover:text-primary">{label}</span><span className="text-muted-foreground mt-1 block text-xs leading-relaxed">{hint}</span><span className="text-primary mt-3 block text-[11px] font-mono">Open page →</span></Link>)}
            </nav>
          </aside>
        </div>
      )}

      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "var(--gradient-hero)" }}
      />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <span
          className="aurora size-[520px]"
          style={{ background: "var(--primary)", opacity: 0.18, top: "-14%", left: "-8%" }}
        />
        <span
          className="aurora size-[420px]"
          style={{
            background: "var(--node-capability)",
            opacity: 0.14,
            top: "22%",
            right: "-10%",
            animationDelay: "-6s",
          }}
        />
        <span
          className="aurora size-[380px]"
          style={{
            background: "var(--node-service)",
            opacity: 0.12,
            bottom: "-12%",
            left: "34%",
            animationDelay: "-11s",
          }}
        />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-grid" />

      <header className="relative mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-6">
        <div className="flex items-center gap-2.5">
          <span className="glow-ring bg-primary block size-2.5 rounded-full" />
          <span className="text-[15px] font-semibold tracking-[0.24em]">Nykst</span>
        </div>
        <nav className="flex w-full items-center gap-2 overflow-x-auto pb-0.5 text-xs sm:w-auto sm:gap-4 sm:text-sm">
          <ApiSettingsButton />
          <Link
            to="/mcp"
            className="text-muted-foreground hover:text-foreground shrink-0 whitespace-nowrap rounded-lg px-2 py-2 font-medium transition-colors"
          >
            AI agents (MCP)
          </Link>
          <button
            onClick={() => setMenuOpen(true)}
            aria-label="Open information menu"
            className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-lg border p-2.5 transition-colors"
          >
            <Menu className="size-4" />
          </button>
        </nav>
      </header>

      <section className="relative mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-6 sm:pt-16 sm:pb-24">
        <div className="grid gap-8 md:grid-cols-[1.1fr_0.9fr] md:items-center lg:gap-10">
          <div>
            <p className="animate-rise text-primary text-xs tracking-[0.3em] uppercase font-mono">
              The operating system for your company's software
            </p>
            <h1
              className="animate-rise text-gradient mt-5 max-w-4xl text-4xl leading-[1.08] font-semibold tracking-tight lg:text-5xl xl:text-6xl"
              style={{ animationDelay: "80ms" }}
            >
              Know the consequences before you change anything.
            </h1>
            <p
              className="animate-rise text-muted-foreground mt-5 max-w-2xl text-sm leading-relaxed sm:mt-6 sm:text-base"
              style={{ animationDelay: "160ms" }}
            >
              Connect one repository — or bring your whole team. Nykst builds one living system model
              of your company's software: every service, dependency, decision and production signal.
              See what a change could break, let AI agents work from that same context, and ship with
              confidence. No folder browsing. No guesswork.
            </p>
          </div>
          <div className="animate-rise" style={{ animationDelay: "180ms" }}>
            <SystemMapVisual />
          </div>
        </div>

        <div className="animate-rise mt-10 sm:mt-14" style={{ animationDelay: "240ms" }}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-sm font-medium">Choose how you want to work</h2>
            <span className="text-muted-foreground text-xs">
              Same system either way. Start alone, grow into a team.
            </span>
          </div>
          {githubNotice && (
            <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-300">
              {githubNotice}
            </p>
          )}

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="border-border bg-card/50 rounded-2xl border p-5">
              <div className="flex items-start gap-3">
                <span className="border-primary/30 bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-xl border text-sm font-semibold">
                  1
                </span>
                <div>
                  <h3 className="text-sm font-semibold">Just me — one repository</h3>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    Map a repository and see what a change breaks before you ship it.
                  </p>
                </div>
              </div>
              <div className="mt-4">
                <GithubConnectPanel
                  connected={githubConnected}
                  checking={checkingGithub}
                  onConnect={connect}
                  compact
                />
              </div>
            </section>

            <section className="border-primary/20 bg-primary/[0.035] relative overflow-hidden rounded-2xl border p-5">
              <div className="pointer-events-none absolute -top-16 right-0 size-48 rounded-full bg-primary/10 blur-3xl" />
              <div className="relative">
                <div className="flex items-start gap-3">
                  <span className="border-primary/30 bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-xl border text-sm font-semibold">
                    2
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold">My team — one system</h3>
                    <p className="text-muted-foreground mt-1 max-w-md text-xs leading-relaxed">
                      Multiple people, multiple repositories, one shared memory. Every change is
                      checked against the whole team's code, and the outcome is learned once for
                      everyone.
                    </p>
                  </div>
                </div>
                <Link
                  to="/team"
                  search={{ workspaceId: undefined }}
                  className="bg-primary text-primary-foreground hover:bg-primary-glow mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold"
                >
                  Open Team Workspace <span aria-hidden="true">→</span>
                </Link>
              </div>
            </section>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-muted-foreground text-xs">
              Just looking? See a living system in action — no GitHub needed.
            </span>
            <a
              href="/graph?demo=1"
              className="group text-primary hover:text-primary-glow inline-flex items-center gap-1 text-xs font-semibold"
            >
              Explore demo
              <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">
                →
              </span>
            </a>
          </div>
        </div>

        <div id="ai-agents" className="mt-24 flex flex-wrap items-center justify-between gap-5">
          <div className="max-w-lg">
            <h2 className="text-sm font-medium">Nykst inside your AI coding agent</h2>
            <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
              Connect Claude Code, Cursor, VS Code, Codex and more over MCP. Your agent asks Nykst
              what a change will break before it writes code.
            </p>
          </div>
          <Link
            to="/mcp"
            className="border-border bg-surface hover:bg-surface-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors"
          >
            Setup guide for every agent →
          </Link>
        </div>
      </section>
    </main>
  );
}

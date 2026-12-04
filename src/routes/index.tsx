import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { GithubConnectPanel } from "@/components/graph/GithubConnectPanel";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";

import { cn } from "@/lib/utils";
import { githubConnectedLocally, rememberGithubConnected } from "@/lib/github-connection";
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
    [
      "/advantages",
      "Advantages of using Nykst",
      "Why understanding compounds across the organization.",
    ],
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
    <main className="nykst-landing relative min-h-screen overflow-hidden">
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm"
          onClick={() => setMenuOpen(false)}
        >
          <aside
            className="bg-card border-border animate-rise absolute top-0 right-0 flex h-full w-[min(360px,88vw)] flex-col border-l p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div>
                <span className="text-primary text-[10px] font-mono tracking-normal">
                  Explore Nykst
                </span>
                <h2 className="mt-1 text-lg font-semibold">A clearer way into the system</h2>
              </div>
              <button
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="text-muted-foreground hover:text-foreground rounded-lg p-2"
              >
                <X className="size-4" />
              </button>
            </div>
            <nav className="mt-5 space-y-2">
              {menuItems.map(([to, label, hint]) => (
                <Link
                  key={to}
                  to={to}
                  onClick={() => setMenuOpen(false)}
                  className="group block rounded-xl border border-border p-4 transition hover:border-primary/50 hover:bg-primary/5"
                >
                  <span className="font-medium group-hover:text-primary">{label}</span>
                  <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                    {hint}
                  </span>
                  <span className="text-primary mt-3 block text-[11px] font-mono">Open page →</span>
                </Link>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* No aurora blobs, no grid overlay, no hero gradient: three coloured
          circles and a texture read as noise on a white ground, and they pull
          the eye off the type. The one tint lives on the hero section. */}
      <header className="relative mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-6">
        <div className="flex flex-col leading-none">
          <span className="text-[17px] font-bold tracking-[0.02em] text-foreground">NYKST</span>
          <span className="mt-1 font-mono text-[8px] tracking-[0.34em] text-white/40 uppercase">
            Software intelligence
          </span>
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

      <section className="nykst-landing-hero relative mx-auto max-w-6xl px-5 pt-14 pb-24 sm:px-6 sm:pt-20 sm:pb-28">
        <div className="grid items-center gap-10 md:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div className="animate-rise">
            <h1 className="text-[2.6rem] leading-[1.06] font-bold tracking-[-0.02em] text-foreground sm:text-5xl lg:text-[3.4rem]">
              The first living system
              <br />
              that knows itself.
            </h1>
            <p className="text-muted-foreground mt-6 max-w-lg text-[15px] leading-relaxed">
              Nykst remembers what your company learned from every change — so the next one starts
              from what is already known.
            </p>

            {/* Primary action glows cyan; the secondary stays a quiet outline. */}
            <div className="mt-9 flex flex-wrap items-center gap-3">
              {githubConnected ? (
                <Link
                  to="/graph"
                  className="inline-flex items-center gap-2 rounded-full bg-cyan-300 px-7 py-3 text-sm font-semibold text-[#04222b] shadow-[0_0_32px_-6px_rgba(34,211,238,0.85)] transition-transform hover:-translate-y-0.5"
                >
                  Begin
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={connect}
                  className="inline-flex items-center gap-2 rounded-full bg-cyan-300 px-7 py-3 text-sm font-semibold text-[#04222b] shadow-[0_0_32px_-6px_rgba(34,211,238,0.85)] transition-transform hover:-translate-y-0.5"
                >
                  Begin
                </button>
              )}
              <a
                href="/graph?demo=1"
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-7 py-3 text-sm font-semibold text-foreground transition-colors hover:border-white/40 hover:bg-white/5"
              >
                Explore the system
              </a>
            </div>

            {githubNotice && (
              <p className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {githubNotice}
              </p>
            )}

            {checkingGithub && (
              <p className="text-muted-foreground mt-5 text-xs">Checking your GitHub connection…</p>
            )}

            {githubConnected && (
              <div className="mt-6">
                <GithubConnectPanel
                  connected={githubConnected}
                  checking={checkingGithub}
                  onConnect={connect}
                />
              </div>
            )}
          </div>

          <div className="animate-rise" style={{ animationDelay: "180ms" }}>
            <SystemMapVisual />
          </div>
        </div>

        {/* Trust bar: one hairline, a live status dot, and the promise. */}
        <div className="border-border mt-14 border-t pt-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <span className="flex items-center gap-2.5">
              <span
                className={
                  githubConnected
                    ? "bg-positive size-2 rounded-full shadow-[0_0_10px_var(--positive)]"
                    : "bg-muted-foreground size-2 rounded-full"
                }
              />
              <span
                className={
                  githubConnected ? "font-medium text-foreground" : "text-muted-foreground"
                }
              >
                {githubConnected ? "GitHub ready" : "GitHub not connected"}
              </span>
            </span>
            <span className="text-muted-foreground">All data stays private. Always.</span>
            <Link
              to="/team"
              search={{ workspaceId: undefined }}
              className="text-muted-foreground hover:text-foreground ml-auto font-medium transition-colors"
            >
              Work as a team →
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

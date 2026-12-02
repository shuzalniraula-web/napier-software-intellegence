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
    const elements = document.querySelectorAll(".nykst-reveal");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            entry.target.classList.add("nykst-revealed");
            observer.unobserve(entry.target);
          }
      },
      { threshold: 0.18, rootMargin: "0px 0px -40px 0px" },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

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

      <section className="nykst-hero relative mx-auto max-w-6xl px-4 pt-16 pb-24 sm:px-6 sm:pt-24 sm:pb-32">
        <div className="nykst-glow nykst-glow-a" aria-hidden="true" />
        <div className="nykst-glow nykst-glow-b" aria-hidden="true" />
        {[
          "{ }", "∴", "∑", "v1.2", "↗", "⟶", "01", "Δ",
        ].map((mark, i) => (
          <span key={i} className="nykst-mark" style={{ "--i": i } as React.CSSProperties} aria-hidden="true">
            {mark}
          </span>
        ))}

        <div className="relative mx-auto max-w-3xl text-center">
          <p className="animate-rise text-primary font-mono text-[10px] tracking-[0.32em] uppercase">
            Nykst — Software intelligence
          </p>
          <h1
            className="animate-rise mt-7 text-4xl leading-[1.06] font-semibold tracking-tight sm:text-6xl lg:text-7xl"
            style={{ animationDelay: "80ms" }}
          >
            Know the <span className="text-gradient">consequences</span>
            <br />
            before you change anything.
          </h1>
          <p
            className="animate-rise text-muted-foreground mx-auto mt-6 max-w-xl text-sm leading-relaxed sm:text-base"
            style={{ animationDelay: "160ms" }}
          >
            One living memory of what actually happened in your code — shared by every person and
            every agent on your team.
          </p>

          <div className="animate-rise mt-9 flex flex-col items-center gap-4" style={{ animationDelay: "240ms" }}>
            {githubNotice && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {githubNotice}
              </p>
            )}
            <div className="nykst-glass mx-auto w-full max-w-xl">
              <GithubConnectPanel
                connected={githubConnected}
                checking={checkingGithub}
                onConnect={connect}
                bare
              />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs">
              <Link
                to="/team"
                search={{ workspaceId: undefined }}
                className="text-primary underline underline-offset-4"
              >
                Work as a team →
              </Link>
              <a href="/graph?demo=1" className="text-muted-foreground hover:text-foreground">
                Explore the demo →
              </a>
            </div>
          </div>
        </div>

        <div className="nykst-reveal relative mx-auto mt-24 max-w-4xl sm:mt-32">
          <p className="text-primary font-mono text-[10px] tracking-[0.28em] uppercase text-center">
            One system
          </p>
          <h2 className="mt-4 text-center text-2xl font-semibold tracking-tight sm:text-4xl">
            Your code, your people, your outcomes — in one place.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {[
              { n: "01", title: "See the map", body: "What connects to what, across every repository your team owns." },
              { n: "02", title: "Check the change", body: "The exact before and after, against the whole team's code." },
              { n: "03", title: "Learn the outcome", body: "What CI actually did — remembered for the next person." },
            ].map((step) => (
              <div key={step.n} className="nykst-glass nykst-step rounded-2xl p-5">
                <p className="text-primary font-mono text-[10px] tracking-[0.2em]">{step.n}</p>
                <h3 className="mt-3 text-sm font-semibold">{step.title}</h3>
                <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

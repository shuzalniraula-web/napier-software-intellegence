import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";
import { cn } from "@/lib/utils";
import { rememberGithubConnected } from "@/lib/github-connection";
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
  const [githubNotice, setGithubNotice] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const githubResult = params.get("github");
    if (githubResult === "connected") rememberGithubConnected();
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
  }, []);

  const menuItems = [
    ["/about", "About Nykst", "The intelligence layer above your software."],
    ["/advantages", "Advantages of using Nykst", "Why understanding compounds across the organization."],
    ["/value", "Value that Nykst gives", "What becomes easier, safer, and more explainable."],
    ["/lessons", "Lessons", "What software organizations learn from their systems."],
  ] as const;

  const connect = () => {
    window.location.assign("/api/integrations/github/start");
  };

  return (
    <main className="relative min-h-screen overflow-hidden">
      {menuOpen && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm" onClick={() => setMenuOpen(false)}>
          <aside className="bg-card border-border animate-rise absolute top-0 right-0 flex h-full w-[min(360px,88vw)] flex-col border-l p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div><span className="text-primary text-[10px] font-mono tracking-normal">Explore Nykst</span><h2 className="mt-1 text-lg font-semibold">A clearer way into the system</h2></div>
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
          <span className="text-[15px] font-semibold tracking-normal">Nykst</span>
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

      <section className="relative mx-auto max-w-6xl px-5 pt-14 pb-20 sm:px-6 sm:pt-20">
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          {/* Left: the promise, in the order a person reads it. */}
          <div className="animate-rise">
            <a
              href="/graph?demo=1"
              className="border-border text-muted-foreground hover:border-primary/40 hover:text-foreground inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] transition-colors"
            >
              <span className="bg-primary size-1.5 rounded-full" />
              Explore a live system model
            </a>

            <h1 className="mt-6 text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl lg:text-[3.25rem]">
              Know the consequences
              <br />
              <span className="text-muted-foreground">before you change anything.</span>
            </h1>

            <p className="text-muted-foreground mt-6 max-w-lg text-sm leading-relaxed">
              Nykst reads your real code with the TypeScript compiler, then remembers what every
              change actually broke. The next change — yours, or your agent's — starts from what the
              company already knows.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href="/api/integrations/github/start"
                className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors hover:bg-primary-hover"
              >
                Connect GitHub
                <span aria-hidden="true">→</span>
              </a>
              <a
                href="/graph?demo=1"
                className="border-border text-foreground hover:bg-surface-2 inline-flex items-center rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors"
              >
                See how it works
              </a>
            </div>

            {githubNotice && (
              <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-300/90">
                {githubNotice}
              </p>
            )}

            {/* Three facts, separated by rules — not three identical cards. */}
            <dl className="border-border mt-9 grid max-w-lg grid-cols-3 gap-x-6 gap-y-4 border-t pt-5">
              {[
                ["1 call", "an agent gets the whole map, the lessons and the guard policy"],
                ["file:line", "every verdict names exactly what breaks, never a guess"],
                ["0 setup", "read-only access, no key, no install"],
              ].map(([figure, caption]) => (
                <div key={figure} className="min-w-0">
                  <dt className="font-mono text-base font-semibold whitespace-nowrap">{figure}</dt>
                  <dd className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                    {caption}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Right: the product itself, where the reference shot put a phone. */}
          <div className="animate-rise" style={{ animationDelay: "160ms" }}>
            <div className="border-border bg-card/60 overflow-hidden rounded-xl border">
              <div className="border-border flex items-center gap-2 border-b px-4 py-2.5">
                <span className="bg-primary size-1.5 rounded-full" />
                <span className="text-[11px] font-medium">Your system model</span>
                <span className="text-muted-foreground ml-auto font-mono text-[10px]">
                  read-only
                </span>
              </div>
              <div className="p-3">
                <SystemMapVisual />
              </div>
            </div>
          </div>
        </div>

        {/* The strip the reference used for customer logos: evidence, not decoration. */}
        <div className="border-border mt-16 border-t pt-6">
          <p className="text-muted-foreground text-[11px]">
            What the map shows, from the compiler — not from file names
          </p>
          <div className="text-muted-foreground mt-4 flex flex-wrap items-center gap-x-8 gap-y-3 font-mono text-[11px]">
            {[
              "375 source files",
              "996 import edges",
              "10 external services",
              "12 data resources",
              "1 import cycle",
            ].map((fact) => (
              <span key={fact} className="flex items-center gap-2">
                <span className="bg-primary/70 size-1 rounded-full" />
                {fact}
              </span>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

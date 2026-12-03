import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { GithubConnectPanel } from "@/components/graph/GithubConnectPanel";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";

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

/**
 * The first thing a person does: name a repository. Nykst accepts a URL or
 * owner/repo, validates it before they press anything, and says exactly what
 * happens next — no forms, no settings, no jargon.
 */
function PasteRepo({ onStart }: { onStart: (repo: string) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState("");

  const parsed =
    value
      .trim()
      .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
      .replace(/\.git$/i, "")
      .replace(/^tags\//, "")
      .split(/[?#]/)[0]!
      .split("/")
      .filter(Boolean);
  const valid = parsed.length === 2 && /^[\w.-]+$/.test(parsed[0]!) && /^[\w.-]+$/.test(parsed[1]!);

  if (chosen)
    return (
      <div className="border-primary/25 bg-primary/5 rounded-xl border px-4 py-3">
        <p className="text-sm">
          <span className="font-mono text-primary">{chosen}</span> it is.
        </p>
        <p className="text-muted-foreground mt-1 text-[12px] leading-relaxed">
          Nykst reads your real code with the TypeScript compiler — one click below, read-only, no
          key. Then you will see what connects to what and what breaks before you touch it.
        </p>
      </div>
    );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) {
          setError("Paste a GitHub link, like github.com/vercel/next.js");
          return;
        }
        setError("");
        setChosen(`${parsed[0]}/${parsed[1]}`);
        onStart(`${parsed[0]}/${parsed[1]}`);
      }}
      className="flex flex-col gap-2 sm:flex-row sm:items-center"
    >
      <label className="sr-only" htmlFor="nykst-repo">
        GitHub repository
      </label>
      <input
        id="nykst-repo"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="github.com/your-company/your-repo"
        autoComplete="off"
        spellCheck={false}
        className="border-border bg-card/60 focus:border-primary/50 min-w-0 flex-1 rounded-xl border px-4 py-3 font-mono text-sm outline-none transition-colors placeholder:text-muted-foreground/60"
      />
      <button
        type="submit"
        disabled={!value.trim()}
        className="bg-primary text-primary-foreground shrink-0 rounded-xl px-5 py-3 text-sm font-semibold transition-opacity disabled:opacity-40"
      >
        See what breaks →
      </button>
      {error && <p className="text-[11px] text-amber-400 sm:basis-full">{error}</p>}
    </form>
  );
}

function Landing() {
  const [preferredRepository, setPreferredRepository] = useState("");
  useEffect(() => {
    try {
      setPreferredRepository(localStorage.getItem("nykst.pendingRepo") ?? "");
    } catch {
      // Storage is optional.
    }
  }, []);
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

      <section className="relative mx-auto max-w-5xl px-5 pt-20 pb-24 sm:px-6 sm:pt-28 sm:pb-32">
        <div className="grid items-center gap-8 md:grid-cols-[1.05fr_0.95fr] lg:gap-12">
          <div className="animate-rise">
            <p className="text-primary font-mono text-[10px] tracking-[0.3em] uppercase">
              Nykst — Software intelligence
            </p>
            <h1 className="mt-6 text-4xl leading-[1.1] font-semibold tracking-tight sm:text-5xl">
              Know the consequences
              <br />
              before you change anything.
            </h1>
            <p className="text-muted-foreground mt-6 max-w-xl text-sm leading-relaxed">
              Nykst remembers what your company learned from every change — so the next one starts
              from what is already known.
            </p>
          </div>
          <div className="animate-rise" style={{ animationDelay: "180ms" }}>
            <SystemMapVisual />
          </div>
        </div>

        <div className="border-border mt-12 border-t pt-8">
          <div className="animate-rise" style={{ animationDelay: "120ms" }}>
            <p className="text-muted-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
              Begin
            </p>
            {githubNotice && (
              <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {githubNotice}
              </p>
            )}
            <div className="mt-5">
              <PasteRepo
                onStart={(repo) => {
                  try {
                    localStorage.setItem("nykst.pendingRepo", repo);
                  } catch {
                    // Storage is optional; the person can still type it in the picker.
                  }
                }}
              />
            </div>
            <div className="mt-5">
              <GithubConnectPanel
                connected={githubConnected}
                checking={checkingGithub}
                onConnect={connect}
                preferredRepository={preferredRepository || undefined}
                bare
              />
            </div>
            <div className="text-muted-foreground mt-6 flex flex-wrap gap-x-6 gap-y-2 text-xs">
              <Link
                to="/team"
                search={{ workspaceId: undefined }}
                className="text-primary underline underline-offset-4"
              >
                Work as a team →
              </Link>
              <a href="/graph?demo=1" className="hover:text-foreground">
                Explore the demo →
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

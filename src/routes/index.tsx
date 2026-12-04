import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { ProviderPicker } from "@/components/landing/ProviderPicker";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";

import { cn } from "@/lib/utils";
import { githubConnectedLocally, rememberGithubConnected } from "@/lib/github-connection";
import { ArrowRight, Menu, X } from "lucide-react";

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

/** Spring physics, not keyframes: the hero assembles itself the way a real
    product boots — each element lands with weight, then settles. */
const cascade = {
  hidden: { opacity: 0, y: 26, filter: "blur(8px)" },
  show: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { type: "spring" as const, stiffness: 90, damping: 18, mass: 0.9 },
  },
};

const cascadeParent = {
  hidden: {},
  show: { transition: { staggerChildren: 0.09, delayChildren: 0.05 } },
};

/** Whether the intro animation has already been seen this session. */
const hasSeenIntro = () => localStorage.getItem("nykst_intro_seen") === "1";
const markIntroSeen = () => localStorage.setItem("nykst_intro_seen", "1");

/** The core landing UI — everything that appears after the intro. */
const LandingContent = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [githubConnected, setGithubConnected] = useState(false);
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
      });
    return () => {
      active = false;
    };
  }, []);

  // A quiet light that follows the pointer across the hero. It lives behind
  // the copy, so the type stays plain and the page still feels responsive.
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>(".nykst-landing-hero");
    if (!hero || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        const rect = hero.getBoundingClientRect();
        hero.style.setProperty("--mx", `${((event.clientX - rect.left) / rect.width) * 100}%`);
        hero.style.setProperty("--my", `${((event.clientY - rect.top) / rect.height) * 100}%`);
        hero.data.pointer = "on";
        frame = 0;
      });
    };
    const onLeave = () => {
      hero.data.pointer = "off";
    };
    hero.addEventListener("pointermove", onMove);
    hero.addEventListener("pointerleave", onLeave);
    return () => {
      hero.removeEventListener("pointermove", onMove);
      hero.removeEventListener("pointerleave", onLeave);
      if (frame) cancelAnimationFrame(frame);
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
    ["/lessons", "Insights", "What software organizations learn from their systems."],
  ] as const;

  const connect = async () => {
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
      <header className="premium-header relative mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-6">
        <div className="flex flex-col leading-none">
          <span className="font-display text-[19px] font-semibold tracking-[-0.03em] text-foreground">
            Nykst
          </span>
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
        <div className="nykst-ambient-drift" aria-hidden="true" />
        <div className="grid items-center gap-10 md:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <motion.div
            variants={cascadeParent}
            initial="hidden"
            animate="show"
            className="flex flex-col"
          >
            <motion.h1
              variants={cascade}
              className="font-display text-[2.7rem] leading-[1.03] font-semibold tracking-[-0.045em] text-foreground sm:text-5xl lg:text-[3.9rem]"
            >
              The first living system
              <br />
              that knows itself.
            </motion.h1>
            <motion.p
              variants={cascade}
              className="text-muted-foreground mt-6 max-w-lg text-[16px] leading-[1.7]"
            >
              Your entire company's software system in one living map.
            </motion.p>

            {/* Primary action glows cyan; the secondary stays a quiet outline. */}
            <motion.div variants={cascade} className="mt-9 flex flex-wrap items-center gap-3">
              {githubConnected ? (
                <Link
                  to="/graph"
                  className="premium-button inline-flex items-center gap-2 rounded-full px-7 py-3 text-sm font-semibold text-[#04222b]"
                >
                  Begin <ArrowRight className="size-3.5" />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => (githubConnected ? undefined : setProviderOpen(true))}
                  className="premium-button inline-flex items-center gap-2 rounded-full px-7 py-3 text-sm font-semibold text-[#04222b]"
                >
                  Begin <ArrowRight className="size-3.5" />
                </button>
              )}
              <a
                href="/team"
                className="premium-hover inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.035] px-7 py-3 text-sm font-semibold text-foreground backdrop-blur-xl hover:bg-white/[0.07]"
              >
                Team workspace <ArrowRight className="size-3.5 text-muted-foreground" />
              </a>
            </motion.div>

            {githubNotice && (
              <motion.p
                variants={cascade}
                className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
              >
                {githubNotice}
              </motion.p>
            )}
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 30 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 70, damping: 20, delay: 0.25 }}
          >
            <SystemMapVisual />
          </motion.div>
        </div>

        {/* Trust bar: a live status dot and the promise, no separating rule. */}
        <div className="mt-14 pt-5">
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
          </div>
        </div>
      </section>

      {/* Begin asks where the code lives before it asks for a connection. */}
      <ProviderPicker
        open={providerOpen}
        onClose={() => setProviderOpen(false)}
        onPickGithub={() => {
          setProviderOpen(false);
          void connect();
        }}
      />
    </main>
  );
};

/** Top-level Landing component — shows a 2.5s brand entrance animation once
    per session (like Aston Martin's pre-dashboard video), then reveals the
    dashboard. */
function Landing() {
  const [introDone, setIntroDone] = useState(false);

  useEffect(() => {
    // Reduced motion: no entrance animation, straight to the dashboard.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setIntroDone(true);
      return;
    }

    // If already marked as seen, skip straight to the dashboard.
    if (hasSeenIntro()) {
      setIntroDone(true);
      return;
    }

    // Play the 2.5s intro, then mark as seen and show the dashboard.
    const timeout = setTimeout(() => {
      markIntroSeen();
      setIntroDone(true);
    }, 2500);
    return () => clearTimeout(timeout);
  }, []);

  // If the intro hasn't completed yet, show the animation; otherwise show content.
  if (introDone === false) return <IntroAnimation />;
  return <LandingContent />;
}

/** Brand entrance animation — the reference clip's motion rebuilt for Nykst:
    a cyan arc extends into an open ring, the N mark scales in inside it, then
    the Nykst wordmark slides in on the right. Charcoal ground, ambient light,
    film grain — the same Nykst the dashboard is. 2.5 seconds, once per session. */
const IntroAnimation = () => {
  return (
    <main className="nykst-landing relative flex min-h-screen items-center justify-center overflow-hidden">
      {/* Ambient light breathes behind the lockup while it assembles. */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.85, 0.6] }}
        transition={{ duration: 2.5, times: [0, 0.45, 1] }}
        style={{
          background:
            "radial-gradient(ellipse 38% 34% at 50% 50%, rgb(34 211 238 / 0.16), transparent 70%), radial-gradient(ellipse 30% 26% at 50% 50%, rgb(167 139 250 / 0.1), transparent 70%)",
        }}
      />

      {/* The lockup: ring + N mark, then the wordmark to the right. */}
      <div className="relative flex items-center gap-7 sm:gap-9">
        {/* Phase 1: an arc extends into an open ring — the reference's opening
            motion. pathLength draws the stroke from nothing to an 88% arc. */}
        <motion.div
          initial={{ scale: 0.55, rotate: -50, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{
            scale: { type: "spring", stiffness: 110, damping: 15, delay: 0.12 },
            rotate: { duration: 1.1, ease: [0.16, 1, 0.3, 1], delay: 0.12 },
            opacity: { duration: 0.3, delay: 0.12 },
          }}
          className="relative flex size-[132px] items-center justify-center sm:size-[168px]"
        >
          <svg
            viewBox="0 0 200 200"
            className="absolute inset-0 size-full"
            fill="none"
            aria-hidden="true"
          >
            <motion.circle
              cx="100"
              cy="100"
              r="88"
              stroke="#22d3ee"
              strokeWidth="3"
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 0.88 }}
              transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
              style={{ filter: "drop-shadow(0 0 14px rgb(34 211 238 / 0.5))" }}
            />
          </svg>

          {/* Phase 2: the N mark settles inside the ring. The source logo is
              black on white — invert + screen paints it near-white on charcoal. */}
          <motion.img
            src="/nykst-mark.png"
            alt="Nykst"
            width={704}
            height={704}
            initial={{ opacity: 0, scale: 0.68, filter: "blur(10px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            transition={{ duration: 0.75, delay: 0.85, ease: [0.16, 1, 0.3, 1] }}
            className="mix-blend-screen invert drop-shadow-[0_0_20px_rgba(34,211,238,0.45)] size-[62px] sm:size-[78px]"
          />
        </motion.div>

        {/* Phase 3: the wordmark slides in on the right of the mark. */}
        <motion.span
          initial={{ opacity: 0, x: -30, filter: "blur(8px)" }}
          animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
          transition={{ duration: 0.85, delay: 1.25, ease: [0.16, 1, 0.3, 1] }}
          className="font-display text-[3.4rem] leading-none font-semibold tracking-[-0.045em] text-[#f0f3f7] sm:text-[4.4rem]"
        >
          Nykst
        </motion.span>
      </div>
    </main>
  );
};

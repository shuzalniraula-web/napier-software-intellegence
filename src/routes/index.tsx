import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion, type Variants } from "motion/react";
import { SystemMapVisual } from "@/components/brand/SystemMapVisual";
import { ProviderPicker } from "@/components/landing/ProviderPicker";
import { ScrollStory } from "@/components/landing/ScrollStory";
import { ApiSettingsButton } from "@/components/graph/ApiSettings";
import { FreeModelLibrary } from "@/components/FreeModelLibrary";
import { openApiSettings } from "@/lib/ai-client";

import { cn } from "@/lib/utils";
import { hasNavigatedThisPageLoad } from "@/lib/entrance";
import { githubConnectedLocally, rememberGithubConnected } from "@/lib/github-connection";
import { ArrowRight, Menu, X } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Napier — Software Intelligence for Your Company" },
      {
        name: "description",
        content:
          "Napier builds one living system model of your company's software so you can see what a change will break before it ships. AI agents work from that same evidence.",
      },
      {
        property: "og:title",
        content: "Napier — Software Intelligence for Your Company",
      },
      {
        property: "og:description",
        content:
          "One living system model for your whole company. Connect GitHub, see what breaks before you ship, and review changes with AI agents grounded in evidence.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      // The entrance animation shows this mark within its first second, so it
      // must never wait behind other requests on a cold cache.
      {
        rel: "preload",
        href: "/nykst-mark.png",
        as: "image",
        type: "image/png",
        fetchPriority: "high",
      },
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

/** The entrance animation plays on every open of Napier, the way Netflix plays
    its ta-dum every time the app opens — it is a brand moment, not a tutorial.
    It never replays mid-session: in-app navigation does not reload the page,
    so only a genuine open (fresh tab, bookmark, refresh) sees it. */

/** The GitHub status check, shared so it starts while the entrance animation
    plays. Otherwise the trust dot waits behind the whole intro before its
    first request, and the dashboard lands with stale "not connected" text.
    A ReadableStream response body can only be consumed once, and both
    consumers only read ok, so one in-flight promise serves both. */
let orgsRequest: Promise<Response> | null = null;
const checkGithubOrgs = () => (orgsRequest ??= fetch("/api/integrations/github/organizations"));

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
        "Access requested. An owner of that organization has to approve Napier on GitHub first.",
      );
    if (githubResult === "expired")
      setGithubNotice("That GitHub sign-in link expired. Click Connect GitHub to try again.");
    if (githubResult === "failed")
      setGithubNotice(
        `GitHub sign-in failed: ${params.get("reason") ?? "unknown error"}. Please try again.`,
      );
    // Drop the result from the address bar so a refresh does not replay it.
    if (githubResult) window.history.replaceState(null, "", window.location.pathname);
    void checkGithubOrgs()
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
    const hero = document.querySelector<HTMLElement>(".napier-landing-hero");
    if (!hero || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        const rect = hero.getBoundingClientRect();
        hero.style.setProperty("--mx-px", `${event.clientX - rect.left}px`);
        hero.style.setProperty("--my-px", `${event.clientY - rect.top}px`);
        hero.dataset["pointer"] = "on";
        frame = 0;
      });
    };
    const onLeave = () => {
      hero.dataset["pointer"] = "off";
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
    ["/demo", "See how it works", "Five real steps — click through the whole product."],
    ["/about", "About Napier", "The intelligence layer above your software."],
    [
      "/advantages",
      "Advantages of using Napier",
      "Why understanding compounds across the organization.",
    ],
    ["/value", "Value that Napier gives", "What becomes easier, safer, and more explainable."],
    ["/lessons", "Insights", "What software organizations learn from their systems."],
    // These pages were fully built and reading real stored data, but nothing in
    // the app linked to any of them: a visitor could not reach /loop, /safer or
    // /intelligence from any navigation, so three finished features were
    // invisible. They are listed here, where the rest of the reading lives.
    ["/graph?demo=1", "Demo company", "See Napier on a real repository without connecting GitHub."],
    ["/loop", "The loop", "What Napier predicted, what happened, and what it is still waiting on."],
    ["/safer", "Getting safer over time", "The break-rate trend, measured against CI."],
    [
      "/intelligence",
      "Repository intelligence",
      "Structure, dependencies and services read from your own code.",
    ],
    [
      "/scan",
      "Scan any file for bugs",
      "Paste source, get real findings with line numbers — no AI key.",
    ],
    [
      "/analyze",
      "Analyze any repository",
      "Run Napier's engine over any public GitHub repo. Measured, not invented.",
    ],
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
    <main className="napier-landing relative min-h-screen overflow-x-hidden">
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
                  Explore Napier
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
                <button
                  key={to}
                  type="button"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button === 0) window.location.assign(to);
                  }}
                  className="group block w-full rounded-xl border border-border p-4 text-left transition hover:border-primary/50 hover:bg-primary/5"
                >
                  <span className="font-medium group-hover:text-primary">{label}</span>
                  <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                    {hint}
                  </span>
                  <span className="text-primary mt-3 block text-[11px] font-mono">Open page →</span>
                </button>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* No aurora blobs, no grid overlay, no hero gradient: three coloured
          circles and a texture read as noise on a white ground, and they pull
          the eye off the type. The one tint lives on the hero section. */}
      <header className="premium-header relative w-full">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-6 lg:px-10">
          <div className="flex flex-col leading-none">
            <span className="font-display text-[19px] font-semibold tracking-[-0.03em] text-foreground">
              Napier
            </span>
            <span className="mt-1 font-mono text-[8px] tracking-[0.34em] text-white/40 uppercase">
              Software Intelligence
            </span>
          </div>
          <nav className="flex w-full items-center gap-2 overflow-x-auto pb-0.5 text-xs sm:w-auto sm:gap-4 sm:text-sm">
            <Link
              to="/membership"
              className="text-muted-foreground hover:text-foreground shrink-0 whitespace-nowrap rounded-lg px-2 py-2 font-medium transition-colors"
            >
              Membership
            </Link>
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
        </div>
      </header>

      <section className="napier-landing-hero relative w-full">
        <div className="napier-ambient-drift" aria-hidden="true" />
        <div className="mx-auto max-w-7xl px-5 pt-14 pb-24 sm:px-6 sm:pt-20 sm:pb-28 lg:px-10">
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
            </div>
          </div>
        </div>
      </section>

      {/* Free models, learned from OpenCode: pick one and it just works. */}
      <section className="mx-auto w-full max-w-5xl px-5 py-16 sm:px-8">
        <p className="text-primary font-mono text-[10px] tracking-[0.22em] uppercase">
          Free models
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Pick a free model. Start coding in Napier.
        </h2>
        <p className="text-muted-foreground mt-3 max-w-xl text-[14px] leading-relaxed">
          No card, no maze. The $0 OpenCode models run in Napier today with no key at all — tap “Use
          free” and Buildspace opens with it preselected. Everything else here needs only a free API
          key (60-second signup), never a paid plan to start.
        </p>
        <div className="mt-8">
          <FreeModelLibrary onOpenConnect={() => openApiSettings()} />
        </div>
      </section>

      {/* Two scrolls, then the closing line. No feature maze. */}
      <ScrollStory />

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

/** The display faces the wordmark needs, loaded before the intro starts.
    document.fonts.ready alone is not enough: nothing has USED the display
    face while the charcoal hold is up, so its load has not even begun and
    the gate resolves too early. The wordmark then renders in the fallback
    face and swaps mid-animation — the name visibly narrows and, because the
    lockup is centered, the whole mark-plus-word lockup drifts sideways. */
const loadIntroFonts = async () => {
  try {
    if (!document.fonts) return;
    await Promise.all([
      document.fonts.load('600 4rem "Satoshi"'),
      document.fonts.load('600 4rem "Space Grotesk"'),
    ]);
    await document.fonts.ready;
  } catch {
    // Fonts are polish; the entrance plays either way.
  }
};

/** Top-level Landing component — the brand entrance plays on every open of
    Napier, then reveals the dashboard. Three phases: waiting for the display
    font (so the wordmark never swaps faces mid-animation), the intro itself,
    and the dashboard. Reduced motion is the only skip. */
function Landing() {
  const [phase, setPhase] = useState<"fonts" | "intro" | "done">("fonts");

  useEffect(() => {
    // Reduced motion is the only reason to skip: this is a brand moment, so
    // everyone else sees it on every open.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPhase("done");
      return;
    }

    // Arriving by navigation (back button, the Napier link, a deep link, then
    // home) is not opening Napier — the entrance already had its moment on this
    // page load. Replaying it here is the thing that irritates.
    if (hasNavigatedThisPageLoad()) {
      setPhase("done");
      return;
    }

    let cancelled = false;
    let started = false;
    let introTimer = 0;

    const beginIntro = () => {
      if (started || cancelled) return;
      started = true;
      setPhase("intro");
      // Warm the GitHub status while the animation plays, so the trust dot is
      // decided by the time the dashboard lands.
      void checkGithubOrgs();
      introTimer = window.setTimeout(() => {
        if (cancelled) return;
        setPhase("done");
      }, INTRO_MS);
    };

    // Start once the display faces are truly loaded. The grace is a second,
    // not half: a cold cache that outruns it would start the wordmark in the
    // fallback face and swap mid-animation — the name visibly narrows and the
    // centered lockup drifts. Never stall a real user on fonts, but never let
    // the swap happen either.
    const grace = window.setTimeout(beginIntro, 1000);
    void loadIntroFonts().then(beginIntro);

    return () => {
      cancelled = true;
      window.clearTimeout(grace);
      if (introTimer) window.clearTimeout(introTimer);
    };
  }, []);

  // Before the font is ready, hold true black — the theater lights are still
  // down. The beats then start on time instead of racing the webfont.
  if (phase === "fonts")
    return <main className="napier-landing min-h-screen" style={{ backgroundColor: "#000000" }} />;
  if (phase === "intro") return <IntroAnimation />;
  return <LandingContent />;
}

/** Napier entrance — a slow, steady, 120fps-feeling reveal.
 *
 * The mark and the name are the whole point: they arrive slowly, hold still
 * for over two seconds, and only then give way to the dashboard. No sharp
 * spark, no bounce, no early vanish — one continuous expo-out glide throughout.
 *
 * Beats (11s total):
 * 0.0 — Dark ground, a soft cyan bloom breathes in.
 * 0.5 — Four soft cyan ovals orbit slowly, then dissolve inward (no spark).
 * 3.2 — A soft green ring blooms and fades.
 * 3.6 — The N mark grows in slowly and steadily (2.4s), blur clearing.
 * 4.6 — "Napier" letters rise in gently (2.4s total), no stamp, no bounce.
 * 7.0 — "SOFTWARE INTELLIGENCE" fades in.
 * 7.9 → 10.2 — HOLD. Fully visible, perfectly still, for 2.3 seconds.
 * 10.2 — The lockup lifts and dissolves into the dashboard. Never a cut.
 */
const INTRO_MS = 11000;

const INTRO_GROUND = "#06070a";
const PRIMARY = "#22d3ee";
const GLOW = "#67e8f9";
const POSITIVE = "#22c55e";

/** One expo-out ease for every beat — this is what makes it feel like one
 *  continuous, silky motion rather than a stack of unrelated animations. */
const SILK = [0.16, 1, 0.3, 1] as const;

/** Soft orbit: ovals drift in and dissolve away, never snapping to a point. */
function orbitKeys(phase: number, radius: number) {
  const steps = 32;
  const xs: number[] = [];
  const ys: number[] = [];
  const opacity: number[] = [];
  const scale: number[] = [];
  const rotate: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const p = i / steps;
    const angle = phase + p * Math.PI * 2.4;
    const r = radius * Math.pow(1 - p, 1.7);
    xs.push(Math.cos(angle) * r);
    ys.push(Math.sin(angle) * r * 0.85);
    // Smooth bell: fade in at the start, fade out completely by the end.
    opacity.push(p < 0.12 ? p / 0.12 : Math.pow(Math.max(0, 1 - p) / 0.88, 1.5));
    scale.push(p < 0.1 ? 0.6 + (0.4 * p) / 0.1 : 1 - (0.7 * Math.max(0, p - 0.55)) / 0.45);
    rotate.push(p * 300);
  }
  return { xs, ys, opacity, scale, rotate };
}

const PARTICLES = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((phase, i) => ({
  ...orbitKeys(phase, 78 + (i % 2) * 14),
  delay: i * 0.08,
}));

/** Letters glide up and clear — no overshoot, no stamp. */
const letterVariant: Variants = {
  hidden: { opacity: 0, y: 20, filter: "blur(12px)" },
  show: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 1.4, ease: SILK },
  },
};

const letterParent = {
  hidden: {},
  show: { transition: { staggerChildren: 0.2, delayChildren: 4.6 } },
};

/** Hold at full opacity through 10.2s, then dissolve. The name never
 *  disappears early — it stays long enough to become the last impression. */
const liftVariant: Variants = {
  hidden: { y: 0, opacity: 1 },
  show: {
    y: [0, 0, -12],
    opacity: [1, 1, 0],
    transition: {
      duration: INTRO_MS / 1000,
      times: [0, 10.2 / 11, 1],
      ease: SILK,
    },
  },
};

const sublineVariant: Variants = {
  hidden: { opacity: 0, y: 8, filter: "blur(8px)" },
  show: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.9, delay: 7.0, ease: SILK },
  },
};

const IntroAnimation = () => {
  return (
    <main
      className="napier-landing relative flex min-h-screen items-center justify-center overflow-hidden"
      style={{ backgroundColor: INTRO_GROUND }}
    >
      {/* Soft breathing bloom — the whole screen feels alive, not a hard cut. */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.7, 0.55, 0.7], scale: [1, 1.04, 1, 1.04] }}
        transition={{ duration: 6, times: [0, 0.2, 0.7, 1], ease: SILK, repeat: Infinity }}
        style={{
          background:
            "radial-gradient(ellipse 55% 50% at 50% 50%, rgb(34 211 238 / 0.12), transparent 72%), radial-gradient(ellipse 40% 36% at 50% 62%, rgb(139 92 246 / 0.1), transparent 72%)",
        }}
      />

      {/* Soft orbiting ovals — they dissolve inward, with no sharp point. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        {PARTICLES.map((p, i) => (
          <motion.div
            key={i}
            className="absolute size-[48px] rounded-[50%] sm:size-[58px]"
            style={{
              background: `linear-gradient(145deg, ${GLOW} 0%, ${PRIMARY} 55%, #0891b2 100%)`,
              boxShadow: `0 0 40px ${PRIMARY}33`,
              filter: "blur(1px)",
            }}
            initial={{ x: p.xs[0]!, y: p.ys[0]!, opacity: 0, scale: 0.6, rotate: 0 }}
            animate={{ x: p.xs, y: p.ys, opacity: p.opacity, scale: p.scale, rotate: p.rotate }}
            transition={{ duration: 3.2, delay: p.delay, ease: SILK }}
          />
        ))}

        {/* Soft green ring blooms and fades — a halo, not a hard line. */}
        <motion.div
          className="absolute h-[30px] w-[240px] rounded-[50%] border-2"
          style={{ borderColor: POSITIVE, boxShadow: `0 0 30px ${POSITIVE}4d`, opacity: 0.5 }}
          initial={{ scaleX: 0, scaleY: 0.35, opacity: 0, rotate: -12 }}
          animate={{
            scaleX: [0, 1.05, 1],
            scaleY: [0.35, 1, 0.85],
            opacity: [0, 0.5, 0.5, 0],
            rotate: [-12, 6],
          }}
          transition={{ duration: 2.4, delay: 3.2, ease: SILK }}
        />
      </div>

      {/* The lockup — N mark + name, both slow and steady. */}
      <motion.div
        variants={liftVariant}
        initial="hidden"
        animate="show"
        className="relative flex flex-col items-center"
      >
        <motion.div
          className="size-[126px] sm:size-[152px]"
          style={{
            background: `linear-gradient(160deg, ${GLOW} 0%, ${PRIMARY} 48%, #0891b2 100%)`,
            WebkitMaskImage: "url(/nykst-mark.png)",
            maskImage: "url(/nykst-mark.png)",
            WebkitMaskSize: "contain",
            maskSize: "contain",
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
            WebkitMaskPosition: "center",
            maskPosition: "center",
            filter: `drop-shadow(0 5px 0 ${PRIMARY}2e) drop-shadow(0 0 34px ${PRIMARY}66)`,
            willChange: "transform, opacity, filter",
          }}
          initial={{ scale: 0.86, opacity: 0, y: 20, filter: "blur(18px)" }}
          animate={{ scale: 1, opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ duration: 2.4, delay: 3.6, ease: SILK }}
        />

        <motion.div
          variants={letterParent}
          initial="hidden"
          animate="show"
          className="font-display mt-2 flex text-[3.4rem] leading-none font-bold tracking-[-0.05em] sm:text-[5rem]"
          style={{ willChange: "transform, opacity, filter" }}
        >
          {"Napier".split("").map((letter, index) => (
            <motion.span
              key={`${letter}-${index}`}
              variants={letterVariant}
              className="relative inline-block"
            >
              <span
                className="absolute inset-0 translate-y-[6px] text-[#04222b]"
                aria-hidden="true"
              >
                {letter}
              </span>
              <span
                className="relative bg-clip-text text-transparent"
                style={{
                  backgroundImage: `linear-gradient(180deg, ${GLOW} 0%, ${PRIMARY} 55%, #0891b2 100%)`,
                }}
              >
                {letter}
              </span>
            </motion.span>
          ))}
        </motion.div>

        <motion.span
          variants={sublineVariant}
          initial="hidden"
          animate="show"
          className="mt-4 font-mono text-[10px] font-medium tracking-[0.42em] uppercase sm:text-xs"
          style={{ color: GLOW }}
        >
          Software Intelligence
        </motion.span>
      </motion.div>
    </main>
  );
};

import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { githubConnectedLocally, rememberGithubConnected } from "@/lib/github-connection";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Napier — Software Intelligence" },
      {
        name: "description",
        content:
          "Napier builds a living map of your software so you can see what a change will break before it ships.",
      },
      { property: "og:title", content: "Napier — Software Intelligence" },
      {
        property: "og:description",
        content:
          "A living system map for your codebase. Understand impact, remember incidents, and ship with confidence.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  component: Landing,
});

const NAV = [
  { label: "Our approach", href: "#approach" },
  { label: "For engineering teams", href: "#teams" },
  { label: "Why Napier", href: "#why" },
] as const;

const APPROACH = [
  {
    n: "01",
    title: "Map the whole system",
    body: "Napier reads your repositories and builds one living model of services, files, and the connections between them.",
  },
  {
    n: "02",
    title: "Remember how things break",
    body: "Incidents, reviews, and past changes stay attached to the code they touched, so lessons do not disappear with people.",
  },
  {
    n: "03",
    title: "Check before you write",
    body: "See the real blast radius of a change before it lands. Know what depends on what, before the pull request.",
  },
  {
    n: "04",
    title: "Work beside the tools you use",
    body: "Napier meets engineers where they already work, bringing the same evidence into the agents and workflows you trust.",
  },
  {
    n: "05",
    title: "Fix it before it ships",
    body: "Catch risky changes while they are still cheap. Review with context, not guesswork.",
  },
  {
    n: "06",
    title: "Your knowledge stays yours",
    body: "The system knowledge Napier builds belongs to your team. It compounds over time instead of walking out the door.",
  },
] as const;

const TEAM_PANELS = [
  {
    id: "01",
    tab: "System memory",
    title: "Nothing learned is lost",
    body: "Every incident, decision, and fix becomes part of the system's memory. New engineers see what happened before, not just what exists now.",
    disc: 1,
  },
  {
    id: "02",
    tab: "Connection graph",
    title: "Every link in plain sight.",
    body: "See how services, files, and teams connect across the whole codebase. The relationships that used to live in people's heads become visible to everyone.",
    disc: 2,
  },
  {
    id: "03",
    tab: "Change guard",
    title: "Problems stop at the door",
    body: "Before a change ships, Napier shows what it touches and what it could break. Reviews get faster because the evidence is already there.",
    disc: 0,
  },
] as const;

const WITHOUT = [
  "Tribal knowledge that leaves with people",
  "Outdated diagrams nobody trusts",
  "Guesswork in every code review",
  "The same incidents, repeated",
];

const WITH = [
  "Visible blast radius before merge",
  "Current architecture, always alive",
  "Focused reviews with real evidence",
  "Lessons that carry forward",
];

const QUESTIONS = [
  "Who else depends on this?",
  "Has this failed before?",
  "Is someone already on it?",
];

const DARK_SLIDES = [
  {
    kicker: "The Napier difference",
    title: "See what others miss",
    body: "Most tools show you code. Napier shows you the system around the code — the dependencies, the history, and the risk — so every change is made with eyes open.",
  },
  {
    kicker: "The Napier difference",
    title: "Computed, not guessed",
    body: "Napier builds its answers from your real repositories, real history, and real connections. No hand-drawn maps. No stale wikis. Just the system, as it is.",
  },
] as const;

function useGithub() {
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const result = params.get("github");
    if (githubConnectedLocally()) setConnected(true);
    if (result === "connected") {
      rememberGithubConnected();
      setConnected(true);
    }
    if (result === "requested")
      setNotice("Access requested. An owner needs to approve Napier on GitHub first.");
    if (result === "expired") setNotice("That GitHub sign-in expired. Please try again.");
    if (result === "failed")
      setNotice(`GitHub sign-in failed: ${params.get("reason") ?? "unknown error"}.`);
    if (result) window.history.replaceState(null, "", window.location.pathname);
    void fetch("/api/integrations/github/organizations")
      .then((r) => {
        if (!active) return;
        if (r.ok) {
          rememberGithubConnected();
          setConnected(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const connect = async () => {
    try {
      const r = await fetch("/api/integrations/github/organizations");
      if (r.ok) {
        rememberGithubConnected();
        setConnected(true);
        return;
      }
    } catch {}
    window.location.assign("/api/integrations/github/start");
  };
  return { connected, notice, connect };
}

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function NapierWordmark({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={cn(
          "grid size-8 place-items-center rounded-xl text-[13px] font-bold",
          dark ? "bg-violet-500 text-white shadow-[0_0_24px_rgba(139,92,246,0.45)]" : "bg-violet-600 text-white",
        )}
      >
        N
      </div>
      <span className={cn("text-[15px] font-semibold tracking-[-0.02em]", dark ? "text-white" : "text-[#1a1433]")}>
        Napier
      </span>
    </div>
  );
}

type GNode = { id: number; x: number; y: number; z: number; r: number; hub?: boolean };
type GEdge = { a: number; b: number };

function buildSphere(): { nodes: GNode[]; edges: GEdge[] } {
  // Fibonacci sphere for even distribution
  const nodes: GNode[] = [];
  const N = 26;
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = phi * i;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    const hub = i < 5 || i % 7 === 0;
    nodes.push({ id: i, x, y, z, r: hub ? 5.5 : 3.2 + ((i % 3) * 0.6), hub });
  }
  // connect near neighbors
  const edges: GEdge[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const dists = nodes
      .map((n, j) => ({ j, d: (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 + (n.z - nodes[i].z) ** 2 }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, i % 5 === 0 ? 4 : 3);
    for (const { j } of dists) {
      if (!edges.some((e) => (e.a === i && e.b === j) || (e.a === j && e.b === i))) {
        edges.push({ a: i, b: j });
      }
    }
  }
  return { nodes, edges };
}

const SPHERE = buildSphere();

function GraphSphereHero() {
  const reduce = useReducedMotion();
  const [t, setT] = useState(0);
  useEffect(() => {
    if (reduce) return;
    let raf = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      if (start == null) start = now;
      setT((now - start) / 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduce]);

  const rot = t * 0.18;
  const tilt = 0.32;
  const size = 620;
  const cx = size / 2;
  const cy = size / 2;
  const R = 210;

  const projected = useMemo(() => {
    return SPHERE.nodes.map((n) => {
      // rotate around Y then tilt around X
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const x1 = n.x * cos - n.z * sin;
      const z1 = n.x * sin + n.z * cos;
      const y1 = n.y * Math.cos(tilt) - z1 * Math.sin(tilt);
      const z2 = n.y * Math.sin(tilt) + z1 * Math.cos(tilt);
      const depth = (z2 + 1.4) / 2.4; // 0..1
      const persp = 0.78 + depth * 0.32;
      return {
        ...n,
        sx: cx + x1 * R * persp,
        sy: cy + y1 * R * persp * 0.92,
        depth,
        z2,
      };
    });
  }, [rot]);

  const byId = new Map(projected.map((p) => [p.id, p]));

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[680px]">
      {/* capsule glow behind */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ width: "78%", height: "62%" }}
      >
        <div
          className="absolute inset-0 rounded-[999px]"
          style={{
            background:
              "radial-gradient(ellipse 70% 65% at 50% 45%, rgba(120,170,255,0.42) 0%, rgba(88,120,255,0.28) 28%, rgba(56,72,180,0.18) 48%, rgba(20,30,90,0.0) 72%)",
            filter: "blur(8px)",
            boxShadow:
              "0 0 120px 40px rgba(99,130,255,0.18), inset 0 0 80px rgba(180,210,255,0.12)",
          }}
        />
        {/* glossy capsule shell */}
        <div
          className="absolute left-[8%] top-[10%] h-[78%] w-[84%] rounded-[999px]"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(140,180,255,0.10) 18%, rgba(60,90,200,0.06) 45%, rgba(20,30,90,0.02) 70%, rgba(120,160,255,0.10) 100%)",
            border: "1px solid rgba(170,200,255,0.18)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -20px 60px rgba(40,60,160,0.18), 0 30px 120px rgba(40,70,200,0.20)",
            backdropFilter: "blur(2px)",
          }}
        />
        {/* top highlight */}
        <div
          className="absolute left-[20%] top-[14%] h-[18%] w-[58%] rounded-[999px]"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0.0) 100%)",
            filter: "blur(2px)",
          }}
        />
        {/* inner floor glow */}
        <div
          className="absolute bottom-[12%] left-[18%] h-[28%] w-[64%] rounded-[999px]"
          style={{
            background: "radial-gradient(ellipse 70% 80% at 50% 100%, rgba(120,160,255,0.28), transparent 70%)",
            filter: "blur(10px)",
          }}
        />
      </div>

      {/* ambient bloom */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 45% 40% at 50% 50%, rgba(120,150,255,0.18), transparent 68%)",
        }}
      />

      <svg viewBox={`0 0 ${size} ${size}`} className="relative z-10 h-full w-full">
        <defs>
          <radialGradient id="nodeGlow" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#eaf2ff" />
            <stop offset="45%" stopColor="#9dc2ff" />
            <stop offset="100%" stopColor="#4f7df0" />
          </radialGradient>
          <radialGradient id="nodeGlowHub" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="35%" stopColor="#c7dcff" />
            <stop offset="100%" stopColor="#6ea0ff" />
          </radialGradient>
          <filter id="softGlow">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="lineGlow">
            <feGaussianBlur stdDeviation="1.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* outer orbit ring */}
        <ellipse cx={cx} cy={cy} rx={R + 38} ry={(R + 38) * 0.42} fill="none" stroke="rgba(140,170,255,0.10)" strokeWidth="1" />
        <ellipse cx={cx} cy={cy} rx={R + 38} ry={(R + 38) * 0.42} fill="none" stroke="rgba(140,170,255,0.06)" strokeWidth="6" style={{ filter: "blur(4px)" }} />

        {/* edges */}
        {SPHERE.edges.map((e, i) => {
          const a = byId.get(e.a)!;
          const b = byId.get(e.b)!;
          const alpha = 0.08 + ((a.depth + b.depth) / 2) * 0.28;
          return (
            <line
              key={i}
              x1={a.sx}
              y1={a.sy}
              x2={b.sx}
              y2={b.sy}
              stroke={`rgba(170, 200, 255, ${alpha.toFixed(3)})`}
              strokeWidth={0.8 + ((a.depth + b.depth) / 2) * 0.8}
              filter={alpha > 0.22 ? "url(#lineGlow)" : undefined}
            />
          );
        })}

        {/* nodes sorted by depth so front draws last */}
        {[...projected]
          .sort((a, b) => a.depth - b.depth)
          .map((n) => {
            const alpha = 0.35 + n.depth * 0.65;
            const pulse = 1 + Math.sin(t * 1.4 + n.id * 0.7) * 0.06;
            const r = n.r * (0.85 + n.depth * 0.35) * (n.hub ? pulse : 1);
            return (
              <g key={n.id} opacity={alpha}>
                {n.hub && (
                  <circle cx={n.sx} cy={n.sy} r={r * 2.8} fill={n.depth > 0.5 ? "rgba(140,180,255,0.18)" : "rgba(100,140,255,0.10)"} style={{ filter: "blur(6px)" }} />
                )}
                <circle
                  cx={n.sx}
                  cy={n.sy}
                  r={r}
                  fill={n.hub ? "url(#nodeGlowHub)" : "url(#nodeGlow)"}
                  filter={n.depth > 0.45 ? "url(#softGlow)" : undefined}
                />
                <circle cx={n.sx - r * 0.28} cy={n.sy - r * 0.28} r={Math.max(0.8, r * 0.28)} fill="rgba(255,255,255,0.7)" />
              </g>
            );
          })}
      </svg>

      {/* floating label chips */}
      <div className="pointer-events-none absolute inset-0 z-20">
        {[
          { label: "auth", x: "18%", y: "28%", d: 0 },
          { label: "api", x: "74%", y: "30%", d: 0.6 },
          { label: "db", x: "72%", y: "68%", d: 1.1 },
          { label: "ui", x: "20%", y: "70%", d: 1.6 },
        ].map((tag) => (
          <motion.span
            key={tag.label}
            className="absolute rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-mono text-[9px] tracking-[0.16em] text-white/55 backdrop-blur-md"
            style={{ left: tag.x, top: tag.y }}
            animate={reduce ? undefined : { y: [0, -6, 0], opacity: [0.55, 0.85, 0.55] }}
            transition={{ duration: 4.5, delay: tag.d, repeat: Infinity, ease: "easeInOut" }}
          >
            {tag.label}
          </motion.span>
        ))}
      </div>
    </div>
  );
}

function Landing() {
  const reduce = useReducedMotion();
  const { connected, notice, connect } = useGithub();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeTeam, setActiveTeam] = useState(0);
  const [activeQuestion, setActiveQuestion] = useState(0);
  const [darkSlide, setDarkSlide] = useState(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // auto-rotate team panel
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setActiveTeam((v) => (v + 1) % TEAM_PANELS.length), 3400);
    return () => window.clearInterval(id);
  }, [reduce]);

  // auto-rotate questions
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setActiveQuestion((v) => (v + 1) % QUESTIONS.length), 2600);
    return () => window.clearInterval(id);
  }, [reduce]);

  const team = TEAM_PANELS[activeTeam];
  const reveal = {
    hidden: { opacity: 0, y: 24 },
    show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] } },
  };

  return (
    <main className="min-h-screen bg-[#F6F3FF] text-[#1a1433]">
      {/* NAV */}
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-50 transition-all duration-300",
          scrolled
            ? "bg-[#F6F3FF]/82 backdrop-blur-xl border-b border-[#e7e1f5]/80 shadow-[0_4px_24px_rgba(30,20,60,0.04)]"
            : "bg-transparent",
        )}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8">
          <a href="#" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="flex items-center">
            <NapierWordmark dark={!scrolled} />
          </a>

          <nav className="hidden items-center gap-8 md:flex">
            {NAV.map((item) => (
              <button
                key={item.href}
                onClick={() => scrollToId(item.href.slice(1))}
                className={cn(
                  "text-[13px] transition-colors",
                  scrolled ? "text-[#5f587a] hover:text-[#1a1433]" : "text-white/72 hover:text-white",
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <button
              onClick={() => scrollToId("why")}
              className="hidden sm:inline-flex items-center gap-2 rounded-full bg-violet-600 px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_30px_rgba(124,92,255,0.35)] transition hover:bg-violet-500"
            >
              See the difference <ArrowUpRight className="size-3.5" />
            </button>
            <button
              className={cn(
                "inline-flex size-10 items-center justify-center rounded-full border md:hidden transition-colors",
                scrolled ? "border-[#d9d1ea] bg-white/70 text-[#1a1433]" : "border-white/10 bg-white/[0.04] text-white",
              )}
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Menu"
            >
              {menuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {menuOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="border-t border-white/[0.06] bg-[#0b1020]/95 px-5 py-5 backdrop-blur-xl md:hidden"
            >
              <div className="flex flex-col gap-4">
                {NAV.map((item) => (
                  <button
                    key={item.href}
                    onClick={() => { setMenuOpen(false); scrollToId(item.href.slice(1)); }}
                    className="text-left text-[14px] text-white/80"
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  onClick={() => { setMenuOpen(false); connected ? window.location.assign("/graph") : void connect(); }}
                  className="mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-violet-600 px-5 py-3 text-[13px] font-semibold text-white"
                >
                  {connected ? "Open graph" : "Connect GitHub"} <ArrowRight className="size-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* HERO (dark Manas-style, graph sphere visual) */}
      <section className="relative overflow-hidden bg-[#0b1020] text-white">
        {/* background atmosphere */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_55%_at_50%_40%,rgba(76,100,220,0.22),transparent_62%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_35%_35%_at_70%_50%,rgba(120,160,255,0.16),transparent_70%)]" />
          <div className="absolute bottom-0 left-0 right-0 h-40 bg-gradient-to-b from-transparent to-[#0b1020]" />
          {/* subtle stars/noise */}
          <div className="absolute inset-0 opacity-[0.18]" style={{ backgroundImage: "radial-gradient(rgba(255,255,255,0.7) 0.7px, transparent 0.7px)", backgroundSize: "120px 120px" }} />
        </div>

        <div className="relative mx-auto grid min-h-[100svh] max-w-7xl items-center gap-8 px-5 pb-16 pt-28 sm:px-8 lg:grid-cols-[1fr_1.1fr] lg:gap-6 lg:pt-24">
          <motion.div
            variants={{ hidden: {}, show: { transition: { staggerChildren: 0.1, delayChildren: 0.05 } } }}
            initial="hidden"
            animate="show"
            className="relative z-20 max-w-2xl"
          >
            <motion.p
              variants={reveal}
              className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-4 py-1.5 text-[11px] tracking-[0.08em] text-white/70 backdrop-blur"
            >
              <span className="size-1.5 rounded-full bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.9)]" />
              Software intelligence for real systems
            </motion.p>

            <motion.h1
              variants={reveal}
              className="font-display text-[3.2rem] font-semibold leading-[0.98] tracking-[-0.045em] sm:text-[4.4rem] lg:text-[5.4rem]"
            >
              <span className="block text-white">Napier makes</span>
              <span className="block text-[#a78bfa]">change safe</span>
            </motion.h1>

            <motion.p
              variants={reveal}
              className="mt-7 max-w-lg text-[16px] leading-[1.8] text-white/62 sm:text-[17px]"
            >
              Napier builds a living map of your software, so every team can see how
              things connect, what a change will touch, and what to fix before it ships.
            </motion.p>

            <motion.div variants={reveal} className="mt-10 flex flex-wrap items-center gap-4">
              <button
                onClick={() => scrollToId("approach")}
                className="inline-flex items-center gap-2 rounded-full bg-violet-600 px-7 py-3.5 text-[14px] font-semibold text-white shadow-[0_10px_40px_rgba(124,92,255,0.35)] transition hover:bg-violet-500"
              >
                Explore our approach <ArrowDown className="size-4" />
              </button>
              <button
                onClick={() => (connected ? window.location.assign("/graph") : void connect())}
                className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.04] px-7 py-3.5 text-[14px] font-semibold text-white/90 backdrop-blur transition hover:bg-white/[0.08]"
              >
                {connected ? "Open your graph" : "Connect GitHub"} <ArrowRight className="size-4" />
              </button>
            </motion.div>

            {notice && (
              <motion.p variants={reveal} className="mt-5 max-w-md rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[12px] text-amber-200">
                {notice}
              </motion.p>
            )}

            <motion.div variants={reveal} className="mt-14 flex items-center gap-8 text-[12px] text-white/38">
              <span className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-emerald-400/80" />Real repository evidence</span>
              <span className="hidden sm:flex items-center gap-2"><span className="size-1.5 rounded-full bg-violet-400/80" />Always current</span>
            </motion.div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
            className="relative z-10"
          >
            <GraphSphereHero />
            <p className="mt-2 text-center font-mono text-[10px] tracking-[0.18em] text-white/28 uppercase">
              A living map of your system
            </p>
          </motion.div>
        </div>
      </section>

      {/* OUR APPROACH */}
      <section id="approach" className="scroll-mt-24 bg-[#F6F3FF] px-5 py-24 sm:px-8 sm:py-28">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
            variants={reveal}
            className="max-w-2xl"
          >
            <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-600 uppercase">Our approach</p>
            <h2 className="mt-5 font-display text-[2.4rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1a1433] sm:text-[3.5rem]">
              Built to understand,
              <br />
              not just to scan.
            </h2>
            <p className="mt-5 max-w-xl text-[16px] leading-[1.8] text-[#5f587a]">
              Napier turns scattered code, history, and team knowledge into one system you can actually reason about.
            </p>
          </motion.div>

          <div className="mt-14 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {APPROACH.map((card, i) => (
              <motion.article
                key={card.n}
                initial={{ opacity: 0, y: 26 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.65, delay: (i % 3) * 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="group rounded-[28px] border border-[#e7e1f5] bg-white/70 p-7 shadow-[0_1px_2px_rgba(26,20,51,0.02)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_50px_rgba(88,63,160,0.08)]"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="inline-flex rounded-full bg-[#efeaff] px-3 py-1 font-mono text-[11px] font-medium tracking-[0.08em] text-violet-700">
                    {card.n}
                  </span>
                  <span className="grid size-9 place-items-center rounded-xl bg-[#f7f4ff] text-violet-500 ring-1 ring-[#ebe5f8]">
                    <span className="size-2 rounded-full bg-violet-400/80" />
                  </span>
                </div>
                <h3 className="mt-8 text-[20px] font-semibold tracking-[-0.02em] text-[#1a1433]">{card.title}</h3>
                <p className="mt-3 text-[14px] leading-[1.75] text-[#66607f]">{card.body}</p>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* BUILT FOR SERIOUS ENGINEERING TEAMS */}
      <section id="teams" className="scroll-mt-24 bg-[#F6F3FF] px-5 pb-24 sm:px-8 sm:pb-28">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
            variants={reveal}
            className="mb-10 max-w-2xl"
          >
            <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-600 uppercase">For engineering teams</p>
            <h2 className="mt-5 font-display text-[2.4rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1a1433] sm:text-[3.5rem]">
              Built for serious
              <br />
              engineering teams
            </h2>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className="grid gap-8 rounded-[36px] border border-[#e7e1f5] bg-white/75 p-6 shadow-[0_8px_40px_rgba(64,45,120,0.05)] backdrop-blur sm:p-10 lg:grid-cols-[280px_1fr_1fr] lg:gap-10"
          >
            {/* left tabs */}
            <div className="space-y-6">
              {TEAM_PANELS.map((p, i) => {
                const active = i === activeTeam;
                return (
                  <button
                    key={p.id}
                    onClick={() => setActiveTeam(i)}
                    className="group block w-full text-left"
                  >
                    <div className="flex items-center gap-4">
                      <span className={cn("font-mono text-[12px]", active ? "text-violet-600" : "text-[#a8a1bf]")}>{p.id}</span>
                      <span className={cn("text-[18px] font-medium tracking-[-0.01em]", active ? "text-[#1a1433]" : "text-[#8a84a3] group-hover:text-[#4f4868]")}>
                        {p.tab}
                      </span>
                    </div>
                    <div className="mt-3 ml-9 h-px w-full bg-[#ece8f6]">
                      <motion.div
                        className="h-px bg-violet-500"
                        initial={false}
                        animate={{ width: active ? "100%" : "0%" }}
                        transition={{ duration: active ? 3.2 : 0.25, ease: "linear" }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* middle disc visual */}
            <div className="relative flex min-h-[320px] items-center justify-center">
              <div className="relative h-[300px] w-[260px]">
                {[0, 1, 2].map((slot) => {
                  // slot 0 top, 1 middle, 2 bottom
                  const y = slot * 92;
                  const isActive = team.disc === slot;
                  return (
                    <motion.div
                      key={slot}
                      className="absolute left-0 right-0"
                      animate={{ top: y, scale: isActive ? 1 : 0.98, opacity: 1 }}
                      transition={{ type: "spring", stiffness: 120, damping: 18 }}
                    >
                      <div
                        className={cn(
                          "mx-auto flex h-[84px] w-[240px] items-center justify-center rounded-[50%] border text-[13px] font-semibold tracking-[0.22em]",
                          isActive
                            ? "border-violet-300/60 bg-gradient-to-b from-[#a78bfa] to-[#7c5cff] text-white shadow-[0_18px_50px_rgba(124,92,255,0.35)]"
                            : "border-[#ddd6ef] bg-gradient-to-b from-[#fbfaff] to-[#efeaf8] text-[#8b84a5] shadow-[0_8px_20px_rgba(50,35,90,0.06)]",
                        )}
                        style={{ transform: "perspective(700px) rotateX(62deg)" }}
                      >
                        <span style={{ transform: "rotateX(-62deg) translateY(-2px)" }}>MEMORY</span>
                      </div>
                    </motion.div>
                  );
                })}
                {/* subtle vertical connector */}
                <div className="absolute left-1/2 top-[70px] h-[170px] w-px -translate-x-1/2 bg-gradient-to-b from-violet-300/30 via-violet-300/20 to-transparent" />
              </div>
            </div>

            {/* right copy */}
            <div className="flex items-center">
              <AnimatePresence mode="wait">
                <motion.div
                  key={team.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.35 }}
                  className="max-w-md"
                >
                  <p className="text-[12px] font-semibold tracking-[0.18em] text-violet-600 uppercase">{team.tab}</p>
                  <h3 className="mt-5 font-display text-[2rem] font-semibold leading-[1.15] tracking-[-0.03em] text-[#1a1433] sm:text-[2.6rem]">
                    {team.title}
                  </h3>
                  <p className="mt-5 text-[15px] leading-[1.85] text-[#66607f]">{team.body}</p>
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      </section>

      {/* COMPARISON */}
      <section id="why" className="scroll-mt-24 bg-[#F6F3FF] px-5 pb-24 sm:px-8 sm:pb-28">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
            variants={reveal}
            className="mx-auto max-w-3xl text-center"
          >
            <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-600 uppercase">Why Napier</p>
            <h2 className="mt-5 font-display text-[2.4rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1a1433] sm:text-[3.5rem]">
              From scattered signals
              <br />
              to one clear view.
            </h2>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.7 }}
            className="mx-auto mt-14 grid max-w-6xl gap-6 rounded-[36px] border border-[#e7e1f5] bg-white/70 p-6 shadow-[0_8px_40px_rgba(64,45,120,0.05)] sm:p-10 lg:grid-cols-[1fr_auto_1fr]"
          >
            <div>
              <p className="text-[13px] font-semibold tracking-[0.08em] text-[#8a84a3]">Without a shared map</p>
              <ul className="mt-6 space-y-4">
                {WITHOUT.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-[15px] leading-[1.7] text-[#5f587a]">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#cfc7e3]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-center py-4 lg:px-4">
              <div className="relative flex items-center gap-3 lg:flex-col">
                <div className="hidden h-px w-16 bg-gradient-to-r from-transparent to-violet-300/60 lg:block lg:h-16 lg:w-px lg:bg-gradient-to-b" />
                <div className="grid size-16 place-items-center rounded-full bg-gradient-to-b from-[#a78bfa] to-[#7c5cff] text-white shadow-[0_14px_40px_rgba(124,92,255,0.35)]">
                  <span className="text-[18px] font-bold">N</span>
                </div>
                <div className="hidden h-px w-16 bg-gradient-to-r from-violet-300/60 to-transparent lg:block lg:h-16 lg:w-px lg:bg-gradient-to-b" />
              </div>
            </div>

            <div>
              <p className="text-[13px] font-semibold tracking-[0.08em] text-violet-700">With Napier</p>
              <ul className="mt-6 space-y-4">
                {WITH.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-[15px] leading-[1.7] text-[#332d4a]">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700">
                      <Check className="size-3" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </motion.div>
          <p className="mt-6 text-center text-[13px] text-[#7b7593]">From scattered signals to one verified view.</p>
        </div>
      </section>

      {/* QUESTIONS + ORB */}
      <section className="bg-[#F6F3FF] px-5 pb-24 sm:px-8 sm:pb-32">
        <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[1fr_1fr]">
          <motion.div
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.2 }}
            variants={reveal}
          >
            <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-600 uppercase">Built for the real questions</p>
            <h2 className="mt-5 font-display text-[2.2rem] font-semibold leading-[1.1] tracking-[-0.04em] text-[#1a1433] sm:text-[3.2rem]">
              The answers your
              <br />
              team actually needs.
            </h2>

            <div className="mt-10 space-y-2">
              {QUESTIONS.map((q, i) => {
                const active = i === activeQuestion;
                return (
                  <button
                    key={q}
                    onClick={() => setActiveQuestion(i)}
                    className={cn(
                      "flex w-full items-center gap-4 rounded-2xl px-5 py-5 text-left transition-all",
                      active ? "bg-white shadow-[0_8px_30px_rgba(88,63,160,0.08)]" : "hover:bg-white/50",
                    )}
                  >
                    <span className={cn("h-10 w-1 rounded-full transition-colors", active ? "bg-violet-500" : "bg-transparent")} />
                    <span className={cn("text-[18px] tracking-[-0.01em] sm:text-[20px]", active ? "font-medium text-[#1a1433]" : "text-[#8a84a3]")}>
                      {q}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.8 }}
            className="relative mx-auto flex aspect-square w-full max-w-[520px] items-center justify-center"
          >
            <div className="absolute inset-[8%] rounded-full bg-[radial-gradient(circle_at_35%_30%,#ffffff_0%,#ece6ff_28%,#d9cff8_55%,#cfc0f3_100%)] shadow-[0_30px_100px_rgba(124,92,255,0.18)]" />
            <div className="absolute inset-[8%] rounded-full border border-white/70" />
            <div className="absolute inset-[18%] rounded-full bg-[radial-gradient(circle_at_50%_35%,rgba(255,255,255,0.95),rgba(255,255,255,0.0)_68%)]" />
            <div className="absolute inset-[2%] rounded-full border border-violet-200/40" />
            <div className="relative z-10 px-10 text-center">
              <p className="font-display text-[2rem] font-semibold leading-[1.15] tracking-[-0.03em] text-[#2a2244] sm:text-[2.8rem]">
                Answers before
                <br />
                the merge.
              </p>
              <p className="mx-auto mt-5 max-w-[260px] text-[14px] leading-[1.75] text-[#6a6285]">
                Napier brings the context to the moment it matters most.
              </p>
            </div>
          </motion.div>
        </div>
      </section>

      {/* DARK SLIDE PANEL */}
      <section className="bg-[#F6F3FF] px-5 pb-20 sm:px-8 sm:pb-28">
        <div className="mx-auto max-w-7xl">
          <div className="relative overflow-hidden rounded-[40px] bg-[#241a57] px-7 py-12 text-white shadow-[0_24px_80px_rgba(36,26,87,0.28)] sm:px-12 sm:py-16 lg:px-16 lg:py-20">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute -right-20 -top-20 size-80 rounded-full bg-violet-400/10 blur-3xl" />
              <div className="absolute bottom-0 left-1/3 h-48 w-[40%] rounded-full bg-indigo-300/10 blur-3xl" />
            </div>

            <div className="relative grid items-end gap-10 lg:grid-cols-[1fr_auto]">
              <div className="min-h-[220px] max-w-3xl">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={darkSlide}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.4 }}
                  >
                    <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-200/70 uppercase">
                      {DARK_SLIDES[darkSlide].kicker}
                    </p>
                    <h2 className="mt-6 font-display text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.04em] text-white sm:text-[4rem]">
                      {DARK_SLIDES[darkSlide].title}
                    </h2>
                    <p className="mt-6 max-w-2xl text-[16px] leading-[1.85] text-white/62 sm:text-[17px]">
                      {DARK_SLIDES[darkSlide].body}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>

              <div className="flex items-center gap-5">
                <div className="relative grid size-16 place-items-center">
                  <svg viewBox="0 0 64 64" className="absolute inset-0 size-full -rotate-90">
                    <circle cx="32" cy="32" r="28" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2" />
                    <motion.circle
                      cx="32" cy="32" r="28" fill="none" stroke="#d8b86a" strokeWidth="2" strokeLinecap="round"
                      strokeDasharray="176"
                      initial={false}
                      animate={{ strokeDashoffset: darkSlide === 0 ? 88 : 18 }}
                      transition={{ duration: 0.5, ease: "easeOut" }}
                    />
                  </svg>
                  <button
                    onClick={() => setDarkSlide((v) => (v === 0 ? 1 : 0))}
                    className="relative grid size-12 place-items-center rounded-full border border-white/20 bg-white/[0.04] text-white transition hover:bg-white/[0.1]"
                    aria-label={darkSlide === 0 ? "Next" : "Previous"}
                  >
                    {darkSlide === 0 ? <ArrowRight className="size-5" /> : <ArrowLeft className="size-5" />}
                  </button>
                </div>
                <div className="text-[12px] text-white/45">
                  <span className="text-white/80">0{darkSlide + 1}</span> / 02
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FINAL CTA / FOOTER */}
      <footer className="border-t border-[#e6e0f2] bg-[#F6F3FF] px-5 py-14 sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 md:flex-row md:items-end">
          <div>
            <NapierWordmark />
            <p className="mt-5 max-w-md text-[15px] leading-[1.8] text-[#66607f]">
              Software intelligence for teams who want to understand what they build.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a href="/about" className="text-[13px] text-[#66607f] transition hover:text-[#1a1433]">About</a>
            <a href="/demo" className="text-[13px] text-[#66607f] transition hover:text-[#1a1433]">Demo</a>
            <a href="/mcp" className="text-[13px] text-[#66607f] transition hover:text-[#1a1433]">MCP</a>
            <button
              onClick={() => (connected ? window.location.assign("/graph") : void connect())}
              className="ml-2 inline-flex items-center gap-2 rounded-full bg-violet-600 px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_30px_rgba(124,92,255,0.28)] transition hover:bg-violet-500"
            >
              {connected ? "Open graph" : "Connect GitHub"} <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>
        <div className="mx-auto mt-10 flex max-w-7xl items-center justify-between gap-4 border-t border-[#e6e0f2] pt-6 text-[12px] text-[#8a84a3]">
          <span>© {new Date().getFullYear()} Napier</span>
          <span className="font-mono tracking-[0.08em]">Built for change you can trust.</span>
        </div>
      </footer>
    </main>
  );
}

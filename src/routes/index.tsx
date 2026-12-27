import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Check, Menu, X } from "lucide-react";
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
const WITH_NAPIER = [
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
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const result = params.get("github");
    if (githubConnectedLocally()) setConnected(true);
    if (result === "connected") {
      rememberGithubConnected();
      setConnected(true);
    }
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
  return { connected, connect };
}

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function Wordmark() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-8 place-items-center rounded-xl bg-[#7c5cff] text-[13px] font-bold text-white shadow-[0_6px_18px_rgba(124,92,255,0.28)]">
        N
      </div>
      <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#1f1838]">Napier</span>
    </div>
  );
}

/* ---------- graph visual (replaces the prototype's system-map card) ---------- */
type GNode = { id: number; x: number; y: number; z: number; r: number; hub?: boolean; label?: string };
type GEdge = { a: number; b: number };

function buildSphere(): { nodes: GNode[]; edges: GEdge[] } {
  const nodes: GNode[] = [];
  const N = 28;
  const phi = Math.PI * (3 - Math.sqrt(5));
  const labels = ["auth", "api", "db", "web", "worker", "billing", "events"];
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = phi * i;
    const hub = i < 5 || i % 6 === 0;
    nodes.push({
      id: i,
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      r: hub ? 5.2 : 3.1 + (i % 3) * 0.55,
      hub,
      ...(hub && labels[i % labels.length] ? { label: labels[i % labels.length] } : {}),
    });
  }
  const edges: GEdge[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const near = nodes
      .map((n, j) => ({ j, d: (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 + (n.z - nodes[i].z) ** 2 }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, i % 5 === 0 ? 4 : 3);
    for (const { j } of near) {
      if (!edges.some((e) => (e.a === i && e.b === j) || (e.a === j && e.b === i))) edges.push({ a: i, b: j });
    }
  }
  return { nodes, edges };
}
const SPHERE = buildSphere();

function GraphVisual() {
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

  const size = 620;
  const cx = size / 2;
  const cy = size / 2;
  const R = 210;
  const rot = t * 0.16;
  const tilt = 0.38;

  const projected = useMemo(() => {
    return SPHERE.nodes.map((n) => {
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const x1 = n.x * cos - n.z * sin;
      const z1 = n.x * sin + n.z * cos;
      const y1 = n.y * Math.cos(tilt) - z1 * Math.sin(tilt);
      const z2 = n.y * Math.sin(tilt) + z1 * Math.cos(tilt);
      const depth = (z2 + 1.4) / 2.4;
      const persp = 0.8 + depth * 0.28;
      return { ...n, sx: cx + x1 * R * persp, sy: cy + y1 * R * persp * 0.9, depth, z2 };
    });
  }, [rot]);
  const byId = new Map(projected.map((p) => [p.id, p]));

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[640px]">
      {/* soft capsule glow behind (Manas-like, but subtle for light hero) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div
          className="absolute left-1/2 top-1/2 h-[58%] w-[76%] -translate-x-1/2 -translate-y-1/2 rounded-[999px]"
          style={{
            background:
              "radial-gradient(ellipse 70% 65% at 50% 45%, rgba(167,139,250,0.30) 0%, rgba(124,92,255,0.18) 32%, rgba(124,92,255,0.08) 52%, rgba(124,92,255,0.0) 74%)",
            filter: "blur(10px)",
          }}
        />
        <div
          className="absolute left-[12%] top-[16%] h-[64%] w-[76%] rounded-[999px]"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0.72) 0%, rgba(221,210,255,0.28) 24%, rgba(196,176,255,0.12) 55%, rgba(255,255,255,0.35) 100%)",
            border: "1px solid rgba(167,139,250,0.18)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.9), 0 24px 80px rgba(124,92,255,0.12)",
          }}
        />
        <div className="absolute left-[22%] top-[19%] h-[14%] w-[52%] rounded-[999px] bg-white/55 blur-[2px]" />
      </div>

      <svg viewBox={`0 0 ${size} ${size}`} className="relative z-10 h-full w-full">
        <defs>
          <radialGradient id="ng" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="45%" stopColor="#cbbdff" />
            <stop offset="100%" stopColor="#7c5cff" />
          </radialGradient>
          <radialGradient id="ngHub" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="35%" stopColor="#dcd2ff" />
            <stop offset="100%" stopColor="#6f56e8" />
          </radialGradient>
          <filter id="sg"><feGaussianBlur stdDeviation="2.2" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>

        <ellipse cx={cx} cy={cy} rx={R + 34} ry={(R + 34) * 0.42} fill="none" stroke="rgba(124,92,255,0.13)" strokeWidth="1" />
        <ellipse cx={cx} cy={cy + 6} rx={R + 8} ry={(R + 8) * 0.42} fill="none" stroke="rgba(124,92,255,0.07)" strokeWidth="1" strokeDasharray="4 7" />

        {SPHERE.edges.map((e, i) => {
          const a = byId.get(e.a)!;
          const b = byId.get(e.b)!;
          const alpha = 0.08 + ((a.depth + b.depth) / 2) * 0.22;
          return (
            <line
              key={i}
              x1={a.sx} y1={a.sy} x2={b.sx} y2={b.sy}
              stroke={`rgba(124, 92, 255, ${alpha.toFixed(3)})`}
              strokeWidth={0.8 + ((a.depth + b.depth) / 2) * 0.9}
            />
          );
        })}

        {[...projected].sort((a, b) => a.depth - b.depth).map((n) => {
          const alpha = 0.45 + n.depth * 0.55;
          const pulse = 1 + Math.sin(t * 1.3 + n.id * 0.7) * 0.05;
          const r = n.r * (0.86 + n.depth * 0.34) * (n.hub ? pulse : 1);
          return (
            <g key={n.id} opacity={alpha}>
              {n.hub && <circle cx={n.sx} cy={n.sy} r={r * 2.6} fill="rgba(124,92,255,0.10)" style={{ filter: "blur(5px)" }} />}
              <circle cx={n.sx} cy={n.sy} r={r} fill={n.hub ? "url(#ngHub)" : "url(#ng)"} filter={n.depth > 0.45 ? "url(#sg)" : undefined} />
              <circle cx={n.sx - r * 0.28} cy={n.sy - r * 0.28} r={Math.max(0.7, r * 0.26)} fill="rgba(255,255,255,0.85)" />
            </g>
          );
        })}
      </svg>

      {/* floating labels */}
      <div className="pointer-events-none absolute inset-0 z-20">
        {[
          { label: "auth-service", x: "50%", y: "48%", hero: true, d: 0 },
          { label: "web-app", x: "15%", y: "30%", d: 0.2 },
          { label: "billing-api", x: "73%", y: "28%", d: 0.5 },
          { label: "database", x: "74%", y: "68%", d: 0.8 },
          { label: "workers", x: "18%", y: "72%", d: 1.1 },
        ].map((tag) => (
          <motion.span
            key={tag.label}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 rounded-full border px-3 py-1 font-mono text-[10px] tracking-[0.01em] backdrop-blur-sm",
              tag.hero
                ? "border-violet-300/60 bg-white/85 text-violet-700 shadow-[0_8px_24px_rgba(124,92,255,0.16)]"
                : "border-[#e3dcf3] bg-white/72 text-[#7a7394]",
            )}
            style={{ left: tag.x, top: tag.y }}
            animate={reduce ? undefined : { y: [0, -5, 0] }}
            transition={{ duration: 4.8, delay: tag.d, repeat: Infinity, ease: "easeInOut" }}
          >
            {tag.label}
          </motion.span>
        ))}
      </div>
      <p className="mt-1 text-center font-mono text-[10px] tracking-[0.16em] text-[#9a93b2] uppercase">
        Illustrative system map
      </p>
    </div>
  );
}

function Landing() {
  const reduce = useReducedMotion();
  const { connected, connect } = useGithub();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeTeam, setActiveTeam] = useState(0);
  const [activeQuestion, setActiveQuestion] = useState(0);
  const [darkSlide, setDarkSlide] = useState(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setActiveTeam((v) => (v + 1) % TEAM_PANELS.length), 3400);
    return () => window.clearInterval(id);
  }, [reduce]);
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setActiveQuestion((v) => (v + 1) % QUESTIONS.length), 2600);
    return () => window.clearInterval(id);
  }, [reduce]);

  const team = TEAM_PANELS[activeTeam];
  const fade = {
    hidden: { opacity: 0, y: 22 },
    show: { opacity: 1, y: 0, transition: { duration: 0.75, ease: [0.22, 1, 0.36, 1] } },
  };

  return (
    <main className="h-[100svh] overflow-y-auto overscroll-y-contain scroll-smooth motion-reduce:scroll-auto bg-[#F6F3FF] text-[#1f1838] [font-family:Inter,ui-sans-serif,system-ui,sans-serif] [scroll-snap-type:y_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {/* NAV */}
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-50 transition-all duration-300",
          scrolled ? "bg-[#F6F3FF]/84 backdrop-blur-xl border-b border-[#e7e1f4]" : "bg-[#F6F3FF]/40 backdrop-blur-sm",
        )}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8">
          <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Napier home">
            <Wordmark />
          </button>

          <nav className="hidden items-center gap-10 md:flex">
            {NAV.map((item) => (
              <button
                key={item.href}
                onClick={() => scrollToId(item.href.slice(1))}
                className="text-[13px] text-[#5f5878] transition-colors hover:text-[#1f1838]"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <button
              onClick={() => scrollToId("why")}
              className="hidden sm:inline-flex items-center gap-2 rounded-full bg-[#7c5cff] px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_24px_rgba(124,92,255,0.26)] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#6f52ea]"
            >
              See the difference
            </button>
            <button
              className="inline-flex size-10 items-center justify-center rounded-full border border-[#ddd5ef] bg-white/60 text-[#1f1838] md:hidden"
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
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden border-t border-[#e7e1f4] bg-[#F6F3FF]/96 md:hidden"
            >
              <div className="flex flex-col gap-4 px-5 py-5">
                {NAV.map((item) => (
                  <button key={item.href} onClick={() => { setMenuOpen(false); scrollToId(item.href.slice(1)); }} className="text-left text-[14px] text-[#4f4868]">
                    {item.label}
                  </button>
                ))}
                <button onClick={() => { setMenuOpen(false); scrollToId("why"); }} className="mt-1 inline-flex items-center justify-center rounded-full bg-[#7c5cff] px-5 py-3 text-[13px] font-semibold text-white">
                  See the difference
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* HERO */}
      <section className="relative grid min-h-[100svh] snap-start snap-always place-items-center overflow-hidden px-5 pt-28 sm:px-8 sm:pt-32">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -top-24 right-[-10%] h-[520px] w-[520px] rounded-full bg-[#ddd2ff]/50 blur-3xl" />
          <div className="absolute left-[-8%] top-[30%] h-[320px] w-[320px] rounded-full bg-[#ece6ff]/80 blur-3xl" />
        </div>

        <div className="relative mx-auto grid max-w-7xl items-center gap-10 pb-16 lg:grid-cols-[1.02fr_0.98fr] lg:gap-6 lg:pb-24 lg:pt-8">
          <motion.div
            variants={{ hidden: {}, show: { transition: { staggerChildren: 0.1, delayChildren: 0.06 } } }}
            initial="hidden"
            animate="show"
            className="max-w-2xl"
          >
            <motion.h1
              variants={fade}
              className="font-display text-[3.4rem] font-semibold leading-[0.98] tracking-[-0.045em] text-[#1f1838] sm:text-[4.6rem] lg:text-[5.4rem]"
            >
              <span className="block">Napier makes</span>
              <span className="block text-[#8b72f0]">change safe</span>
            </motion.h1>

            <motion.p
              variants={fade}
              className="mt-8 max-w-[520px] text-[17px] leading-[1.85] text-[#5f5878] sm:text-[18px]"
            >
              Napier builds a living map of your software, so every team can see how
              things connect, what a change will touch, and what to fix before it ships.
            </motion.p>

            <motion.div variants={fade} className="mt-10 flex flex-wrap items-center gap-4">
              <button
                onClick={() => scrollToId("approach")}
                className="inline-flex items-center gap-2 rounded-full bg-[#7c5cff] px-7 py-3.5 text-[14px] font-semibold text-white shadow-[0_10px_30px_rgba(124,92,255,0.26)] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#6f52ea]"
              >
                Explore our approach <ArrowDown className="size-4" />
              </button>
              <button
                onClick={() => (connected ? window.location.assign("/graph") : void connect())}
                className="inline-flex items-center gap-2 rounded-full border border-[#d8cff0] bg-white/55 px-7 py-3.5 text-[14px] font-semibold text-[#3a3358] transition-colors duration-200 hover:bg-white"
              >
                {connected ? "Open your graph" : "Connect GitHub"} <ArrowRight className="size-4" />
              </button>
            </motion.div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.18 }}
          >
            <GraphVisual />
          </motion.div>
        </div>
      </section>

      {/* OUR APPROACH */}
      <section id="approach" className="grid min-h-[100svh] snap-start snap-always place-items-center px-5 py-24 sm:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }} variants={fade} className="max-w-2xl">
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[#7c5cff] uppercase">Our approach</p>
            <h2 className="mt-5 font-display text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1f1838] sm:text-[3.5rem]">
              Built to understand,
              <br />
              not just to scan.
            </h2>
            <p className="mt-5 max-w-xl text-[16px] leading-[1.85] text-[#5f5878]">
              Napier turns scattered code, history, and team knowledge into one system you can actually reason about.
            </p>
          </motion.div>

          <div className="mt-14 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {APPROACH.map((card, i) => (
              <motion.article
                key={card.n}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.65, delay: (i % 3) * 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="rounded-[28px] bg-white/75 p-7 ring-1 ring-[#e8e1f5] transition-transform duration-300 hover:-translate-y-1"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="inline-flex rounded-full bg-[#efeaff] px-3 py-1 font-mono text-[11px] font-medium tracking-[0.06em] text-[#7c5cff]">
                    {card.n}
                  </span>
                  <span className="grid size-9 place-items-center rounded-xl bg-[#f7f4ff] ring-1 ring-[#ebe5f8]">
                    <span className="size-1.5 rounded-full bg-[#9a84f2]" />
                  </span>
                </div>
                <h3 className="mt-8 text-[20px] font-semibold tracking-[-0.02em] text-[#1f1838]">{card.title}</h3>
                <p className="mt-3 text-[14px] leading-[1.8] text-[#67607f]">{card.body}</p>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* BUILT FOR SERIOUS ENGINEERING TEAMS */}
      <section id="teams" className="grid min-h-[100svh] snap-start snap-always place-items-center px-5 py-24 sm:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }} variants={fade} className="mb-10 max-w-2xl">
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[#7c5cff] uppercase">For engineering teams</p>
            <h2 className="mt-5 font-display text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1f1838] sm:text-[3.5rem]">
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
            className="grid gap-10 rounded-[36px] bg-white/78 p-6 ring-1 ring-[#e8e1f5] sm:p-10 lg:grid-cols-[280px_1fr_1fr] lg:gap-12"
          >
            <div className="space-y-8 pt-2">
              {TEAM_PANELS.map((p, i) => {
                const active = i === activeTeam;
                return (
                  <button key={p.id} onClick={() => setActiveTeam(i)} className="group block w-full text-left">
                    <div className="flex items-center gap-5">
                      <span className={cn("font-mono text-[12px] tracking-[0.04em]", active ? "text-[#7c5cff]" : "text-[#b0a9c7]")}>{p.id}</span>
                      <span className={cn("text-[20px] font-medium tracking-[-0.01em] transition-colors duration-300", active ? "text-[#1f1838]" : "text-[#8a84a3] group-hover:text-[#5f5878]")}>
                        {p.tab}
                      </span>
                    </div>
                    <div className="mt-4 ml-10 h-[2px] w-[calc(100%-2.5rem)] overflow-hidden rounded-full bg-[#ece8f6]">
                      <motion.div
                        className="h-full rounded-full bg-[#7c5cff]"
                        initial={false}
                        animate={{ width: active ? "100%" : "0%", opacity: active ? 1 : 0 }}
                        transition={{ duration: active ? 3.3 : 0.25, ease: "linear" }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="relative flex min-h-[360px] items-center justify-center">
              <div className="relative h-[320px] w-[300px]">
                <div className="absolute left-1/2 top-[78px] h-[190px] w-px -translate-x-1/2 bg-gradient-to-b from-[#cdbdf5]/50 via-[#cdbdf5]/25 to-transparent" />
                {[0, 1, 2].map((slot) => {
                  const y = slot * 98;
                  const isActive = team.disc === slot;
                  return (
                    <motion.div
                      key={slot}
                      className="absolute left-1/2 w-[260px] -translate-x-1/2"
                      animate={{ top: y, scale: isActive ? 1 : 0.985 }}
                      transition={{ type: "spring", stiffness: 130, damping: 18, mass: 0.9 }}
                    >
                      <div className="relative mx-auto h-[92px] w-[260px]" style={{ perspective: "900px" }}>
                        <div
                          className={cn(
                            "absolute inset-0 rounded-[50%] border transition-colors duration-300",
                            isActive
                              ? "border-[#b9a3ff]/70 bg-gradient-to-b from-[#b69cff] via-[#8a6cf0] to-[#744fe0] shadow-[0_22px_55px_rgba(124,92,255,0.34)]"
                              : "border-[#ddd6ee] bg-gradient-to-b from-[#fcfbff] via-[#f1ecfa] to-[#e8e1f4] shadow-[0_10px_24px_rgba(50,35,90,0.07)]",
                          )}
                          style={{ transform: "rotateX(64deg)" }}
                        />
                        <div
                          className={cn("absolute left-[18%] top-[20%] h-[24%] w-[64%] rounded-[50%]", isActive ? "bg-white/20" : "bg-white/75")}
                          style={{ transform: "rotateX(64deg)", filter: "blur(1px)" }}
                        />
                        <div className="absolute inset-0 flex items-center justify-center">
                          <span className={cn("text-[15px] font-semibold tracking-[0.28em]", isActive ? "text-white drop-shadow-[0_1px_10px_rgba(40,20,90,0.25)]" : "text-[#9a93b3]")}>
                            MEMORY
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center lg:pl-4">
              <AnimatePresence mode="wait">
                <motion.div
                  key={team.id}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                  className="max-w-md"
                >
                  <p className="text-[12px] font-semibold tracking-[0.18em] text-[#7c5cff] uppercase">{team.tab}</p>
                  <h3 className="mt-5 font-display text-[2.2rem] font-semibold leading-[1.12] tracking-[-0.035em] text-[#1f1838] sm:text-[2.8rem]">
                    {team.title}
                  </h3>
                  <p className="mt-6 text-[16px] leading-[1.9] text-[#67607f]">{team.body}</p>
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      </section>

      {/* COMPARISON */}
      <section id="why" className="grid min-h-[100svh] snap-start snap-always place-items-center px-5 py-24 sm:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }} variants={fade} className="mx-auto max-w-3xl text-center">
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[#7c5cff] uppercase">Why Napier</p>
            <h2 className="mt-5 font-display text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.04em] text-[#1f1838] sm:text-[3.5rem]">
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
            className="mx-auto mt-14 grid max-w-6xl gap-6 rounded-[36px] bg-white/75 p-6 ring-1 ring-[#e8e1f5] sm:p-10 lg:grid-cols-[1fr_auto_1fr]"
          >
            <div>
              <p className="text-[13px] font-semibold tracking-[0.06em] text-[#8a84a3]">Without a shared map</p>
              <ul className="mt-6 space-y-4">
                {WITHOUT.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-[15px] leading-[1.75] text-[#5f5878]">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#d1c9e6]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-center py-4 lg:px-4">
              <div className="relative flex items-center gap-3 lg:flex-col">
                <div className="hidden h-px w-16 bg-gradient-to-r from-transparent to-violet-300/60 lg:block lg:h-16 lg:w-px lg:bg-gradient-to-b" />
                <div className="grid size-16 place-items-center rounded-full bg-gradient-to-b from-[#a78bfa] to-[#7c5cff] text-white shadow-[0_14px_40px_rgba(124,92,255,0.32)]">
                  <span className="text-[18px] font-bold">N</span>
                </div>
                <div className="hidden h-px w-16 bg-gradient-to-r from-violet-300/60 to-transparent lg:block lg:h-16 lg:w-px lg:bg-gradient-to-b" />
              </div>
            </div>

            <div>
              <p className="text-[13px] font-semibold tracking-[0.06em] text-[#7c5cff]">With Napier</p>
              <ul className="mt-6 space-y-4">
                {WITH_NAPIER.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-[15px] leading-[1.75] text-[#352f52]">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[#efeaff] text-[#7c5cff]">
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
      <section className="grid min-h-[100svh] snap-start snap-always place-items-center px-5 py-24 sm:px-8">
        <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[1fr_1fr]">
          <motion.div initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }} variants={fade}>
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[#7c5cff] uppercase">Built for the real questions</p>
            <h2 className="mt-5 font-display text-[2.3rem] font-semibold leading-[1.1] tracking-[-0.04em] text-[#1f1838] sm:text-[3.2rem]">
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
                      "flex w-full items-center gap-4 rounded-2xl px-5 py-5 text-left transition-all duration-300",
                      active ? "bg-white/80 shadow-[0_8px_30px_rgba(88,63,160,0.07)]" : "hover:bg-white/45",
                    )}
                  >
                    <span className={cn("h-10 w-1 rounded-full transition-colors duration-300", active ? "bg-[#7c5cff]" : "bg-transparent")} />
                    <span className={cn("text-[18px] tracking-[-0.01em] sm:text-[20px]", active ? "font-medium text-[#1f1838]" : "text-[#8a84a3]")}>{q}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="relative mx-auto flex aspect-square w-full max-w-[520px] items-center justify-center"
          >
            <motion.div
              className="absolute inset-[8%] rounded-full bg-[radial-gradient(circle_at_35%_30%,#ffffff_0%,#ece6ff_28%,#d9cff8_55%,#cfc0f3_100%)] shadow-[0_30px_100px_rgba(124,92,255,0.16)]"
              animate={reduce ? undefined : { scale: [1, 1.015, 1] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
            />
            <div className="absolute inset-[8%] rounded-full border border-white/70" />
            <div className="absolute inset-[18%] rounded-full bg-[radial-gradient(circle_at_50%_35%,rgba(255,255,255,0.95),rgba(255,255,255,0.0)_68%)]" />
            <div className="absolute inset-[2%] rounded-full border border-violet-200/40" />
            <div className="relative z-10 px-10 text-center">
              <p className="font-display text-[2rem] font-semibold leading-[1.15] tracking-[-0.03em] text-[#2a2244] sm:text-[2.8rem]">
                Answers before
                <br />
                the merge.
              </p>
              <p className="mx-auto mt-5 max-w-[260px] text-[14px] leading-[1.8] text-[#6a6285]">
                Napier brings the context to the moment it matters most.
              </p>
            </div>
          </motion.div>
        </div>
      </section>

      {/* DARK PANEL */}
      <section className="grid min-h-[100svh] snap-start snap-always place-items-center px-5 py-24 sm:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="relative overflow-hidden rounded-[40px] bg-[#241a57] px-7 py-12 text-white shadow-[0_24px_80px_rgba(36,26,87,0.24)] sm:px-12 sm:py-16 lg:px-16 lg:py-20">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute -right-20 -top-20 size-80 rounded-full bg-violet-400/10 blur-3xl" />
              <div className="absolute bottom-0 left-1/3 h-48 w-[40%] rounded-full bg-indigo-300/10 blur-3xl" />
            </div>
            <div className="relative grid items-end gap-10 lg:grid-cols-[1fr_auto]">
              <div className="min-h-[210px] max-w-3xl">
                <AnimatePresence mode="wait">
                  <motion.div key={darkSlide} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.4 }}>
                    <p className="text-[12px] font-semibold tracking-[0.2em] text-violet-200/70 uppercase">{DARK_SLIDES[darkSlide].kicker}</p>
                    <h2 className="mt-6 font-display text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.04em] text-white sm:text-[4rem]">
                      {DARK_SLIDES[darkSlide].title}
                    </h2>
                    <p className="mt-6 max-w-2xl text-[16px] leading-[1.9] text-white/62 sm:text-[17px]">
                      {DARK_SLIDES[darkSlide].body}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
              <div className="flex items-center gap-5">
                <div className="relative grid size-16 place-items-center">
                  <svg viewBox="0 0 64 64" className="absolute inset-0 size-full -rotate-90">
                    <circle cx="32" cy="32" r="28" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2" />
                    <motion.circle cx="32" cy="32" r="28" fill="none" stroke="#d8b86a" strokeWidth="2" strokeLinecap="round" strokeDasharray="176" initial={false} animate={{ strokeDashoffset: darkSlide === 0 ? 88 : 18 }} transition={{ duration: 0.5, ease: "easeOut" }} />
                  </svg>
                  <button onClick={() => setDarkSlide((v) => (v === 0 ? 1 : 0))} className="relative grid size-12 place-items-center rounded-full border border-white/20 bg-white/[0.04] text-white transition hover:bg-white/[0.1]" aria-label={darkSlide === 0 ? "Next" : "Previous"}>
                    {darkSlide === 0 ? <ArrowRight className="size-5" /> : <ArrowLeft className="size-5" />}
                  </button>
                </div>
                <div className="text-[12px] text-white/45"><span className="text-white/80">0{darkSlide + 1}</span> / 02</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="grid min-h-[100svh] snap-start snap-always place-items-center border-t border-[#e6e0f2] px-5 py-14 sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 md:flex-row md:items-end">
          <div>
            <Wordmark />
            <p className="mt-5 max-w-md text-[15px] leading-[1.8] text-[#67607f]">
              Software intelligence for teams who want to understand what they build.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a href="/about" className="text-[13px] text-[#67607f] transition hover:text-[#1f1838]">About</a>
            <a href="/demo" className="text-[13px] text-[#67607f] transition hover:text-[#1f1838]">Demo</a>
            <a href="/mcp" className="text-[13px] text-[#67607f] transition hover:text-[#1f1838]">MCP</a>
            <button
              onClick={() => (connected ? window.location.assign("/graph") : void connect())}
              className="ml-2 inline-flex items-center gap-2 rounded-full bg-[#7c5cff] px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_24px_rgba(124,92,255,0.24)] transition hover:bg-[#6f52ea]"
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

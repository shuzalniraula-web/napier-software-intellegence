import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Napier — Software Intelligence" },
      {
        name: "claude:search",
        content:
          "Landing page for Napier, a software intelligence company that maps codebases so changes ship safely. Scroll through the approach, a turning network sphere, animated system diagrams and a closing panel that advances by itself. Pale blue and indigo design with motion graphics.",
      },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
      },
    ],
  }),
  component: Landing,
});

const CSS = `
:root{--ink:#211b4e;--mut:#635e85;--ind:#4f3ff0;--bg:#e0f3fe;--amb:#ffb547}
html{scroll-behavior:smooth;scroll-padding-top:72px;scroll-snap-type:y mandatory}
body{margin:0;background:var(--bg);color:var(--ink);font-family:'Plus Jakarta Sans',system-ui,sans-serif;overflow-x:hidden;line-height:1.6}
.napier-copy{background:var(--bg);color:var(--ink);font-family:'Plus Jakarta Sans',system-ui,sans-serif;line-height:1.6}
.napier-copy header,.napier-copy section,.napier-copy footer{min-height:100svh;scroll-snap-align:start;scroll-snap-stop:always}
.napier-copy section,.napier-copy footer{display:flex;flex-direction:column;justify-content:center}
.napier-copy header.hero{display:grid;align-content:center}
.napier-copy .wrap{max-width:1120px;margin:0 auto;padding:0 20px;width:100%}
.napier-copy nav{scroll-snap-align:none;min-height:0!important;display:block}
.napier-copy h1,.napier-copy h2,.napier-copy h3{line-height:1.12;letter-spacing:-.025em;font-weight:800;margin:0}
.napier-copy p{margin:0;color:var(--mut)}
.napier-copy .wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.napier-copy .card{background:#fff;border-radius:24px;box-shadow:0 20px 50px -30px rgba(52,40,160,.35)}
.js .napier-copy .rv{opacity:0;transform:translateY(28px);transition:opacity .8s ease,transform .8s cubic-bezier(.2,.8,.2,1)}
.js .napier-copy .rv.in{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){.napier-copy *,.napier-copy *::before,.napier-copy *::after{animation:none!important;transition:none!important}}
.napier-copy nav{position:sticky;top:0;z-index:20;background:rgba(224,243,254,.82);backdrop-filter:blur(12px)}
.napier-copy nav a{color:var(--mut);font-weight:600;font-size:14px}
.napier-copy nav a:hover{color:var(--ind)}
.napier-copy .logo{width:36px;height:36px;border-radius:11px;background:var(--ind);color:#fff;display:grid;place-items:center;font-weight:800}
.napier-copy .hero h1{font-size:clamp(40px,7vw,76px)}
.napier-copy .hero h1 span{background:linear-gradient(90deg,var(--ind),#9b7bff,var(--ind));background-size:200%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:shine 6s linear infinite}
@keyframes shine{to{background-position:200%}}
.napier-copy .btn{display:inline-block;background:var(--ind);color:#fff;font-weight:700;border-radius:14px;padding:13px 22px;transition:transform .25s,box-shadow .25s}
.napier-copy .btn:hover{transform:translateY(-2px);box-shadow:0 14px 28px -12px var(--ind)}
@keyframes float{50%{transform:translateY(-7px)}}
.napier-copy .globe{aspect-ratio:1;border-radius:28px;overflow:hidden;background:radial-gradient(circle at 50% 48%,#1b2740 0,#0e1422 55%,#080b12 100%);box-shadow:0 30px 70px -30px rgba(10,20,50,.7)}
.napier-copy .globe canvas{display:block;width:100%;height:100%;touch-action:pan-y;cursor:grab}
.napier-copy .step{position:relative;overflow:hidden;padding:28px;transition:transform .35s,box-shadow .35s}
.napier-copy .step:hover{transform:translateY(-6px);box-shadow:0 26px 50px -24px rgba(79,63,240,.5)}
.napier-copy .step::before{content:"";position:absolute;left:0;top:0;height:3px;width:100%;background:linear-gradient(90deg,var(--ind),var(--amb));transform:scaleX(0);transform-origin:left;transition:transform .5s}
.napier-copy .step:hover::before{transform:scaleX(1)}
.napier-copy .num{display:inline-grid;place-items:center;width:40px;height:40px;border-radius:50%;background:#ebe9fe;color:var(--ind);font-weight:800;font-size:13px;margin-bottom:18px}
.napier-copy .h2{font-size:clamp(30px,4.5vw,48px)}
.napier-copy .tab{display:block;width:100%;text-align:left;border:1px solid #eceafc;border-radius:18px;padding:16px 18px;transition:.35s;position:relative;overflow:hidden}
.napier-copy .tab b{display:block}.napier-copy .tab small{color:var(--mut);font-size:14px}
.napier-copy .tab[aria-pressed=true]{border-color:#aaa0fb;background:#f6f5ff;transform:translateX(8px)}
.napier-copy .tab[aria-pressed=true]::after{content:"";position:absolute;left:0;bottom:0;height:3px;width:100%;background:var(--ind);transform-origin:left;animation:fill 4s linear}
@keyframes fill{from{transform:scaleX(0)}}
.napier-copy .stack{position:relative;height:300px}
.napier-copy .disc{position:absolute;left:50%;width:min(290px,85%);height:128px;margin-left:calc(min(290px,85%)/-2);border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:13px;letter-spacing:.06em;background:#dedbfd;color:#7c76b0;box-shadow:0 10px 0 #cdc9fb;transition:.6s cubic-bezier(.3,1.4,.4,1)}
.napier-copy .disc.on{background:linear-gradient(135deg,#6a5cff,#4332e0);color:#fff;box-shadow:0 10px 0 #3527b8,0 30px 50px -10px rgba(79,63,240,.6);transform:translateY(-16px) scale(1.05)}
.napier-copy .flowp{fill:none;stroke:url(#g);stroke-width:14;opacity:.3}
.napier-copy .flowd{fill:none;stroke:var(--ind);stroke-width:3;stroke-linecap:round;stroke-dasharray:2 130;animation:run 2.4s linear infinite}
@keyframes run{to{stroke-dashoffset:-528}}
.napier-copy .chip{background:#f4f4fd;border:1px solid #eceafc;border-radius:14px;padding:12px 16px;font-weight:600;font-size:14px;color:var(--mut)}
.napier-copy .out{display:flex;gap:12px;align-items:center;font-weight:700;font-size:14px;padding:12px 0}
.napier-copy .out i{flex:none;width:28px;height:28px;border-radius:50%;background:var(--ind);color:#fff;display:grid;place-items:center;font-style:normal}
.napier-copy .orb{width:min(420px,100%);aspect-ratio:1;border-radius:50%;margin:auto;display:flex;flex-direction:column;justify-content:center;padding:13%;background:radial-gradient(circle at 35% 30%,#fff 0,#d9d5fd 45%,#9388f7 100%);box-shadow:0 30px 80px -20px rgba(79,63,240,.55);animation:float 7s ease-in-out infinite}
.napier-copy .orb p{color:var(--ink);font-size:clamp(13px,1.6vw,16px)}
.napier-copy .q{border-left:3px solid #d8d4fd;padding-left:18px;transition:.3s}.napier-copy .q:hover{border-color:var(--ind);transform:translateX(6px)}
.napier-copy .stage{display:grid;overflow:hidden;background:linear-gradient(135deg,#1c1650,#382a9e);border-radius:28px}
.napier-copy .slide{grid-area:1/1;padding:clamp(28px,6vw,72px);transition:opacity .7s,transform .8s cubic-bezier(.2,.8,.2,1),visibility .7s}
.napier-copy .slide p{color:#e4e1ff;font-size:clamp(17px,2.1vw,23px)}
.napier-copy .slide h2{color:#fff;margin-bottom:22px}
.napier-copy .slide.off{opacity:0;visibility:hidden;transform:translateX(70px)}
.napier-copy .slide.off.first{transform:translateX(-70px)}
.napier-copy .go{position:relative;width:66px;height:66px;border-radius:50%;color:#fff;font-size:26px;margin-top:30px;transition:transform .25s}
.napier-copy .go:hover{transform:scale(1.08)}
.napier-copy .go svg{position:absolute;inset:0;transform:rotate(-90deg)}
.napier-copy .go circle{fill:none;stroke-width:3;stroke:rgba(255,255,255,.22)}
.napier-copy #prog{stroke:var(--amb);stroke-dasharray:189;stroke-dashoffset:189}
`;

function Landing() {
  const [startOpen, setStartOpen] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add("js");
    const $ = (id: string) => document.getElementById(id);
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }),
      { threshold: 0.08 },
    );
    document.querySelectorAll(".rv").forEach((e) => io.observe(e));

    const info: [string, string][] = [
      ["Nothing learned is lost", "Code, reviews and incidents feed one memory that stays current, so hard-won lessons outlive any single sprint or person."],
      ["Every link in plain sight", "See how services, contracts and owners connect across repositories, without drawing a single diagram by hand."],
      ["Problems stop at the door", "Each change is checked against the whole system, with the cause and fix shown while it is still cheap to correct."],
    ];
    const tabs = Array.from($("tabs")?.children ?? []) as HTMLElement[];
    const discs = Array.from(document.querySelectorAll(".disc")) as HTMLElement[];
    let cur = 0;
    let auto: ReturnType<typeof setInterval> | undefined;
    function pick(i: number) {
      cur = i;
      tabs.forEach((t, n) => t.setAttribute("aria-pressed", String(n === i)));
      discs.forEach((d, n) => d.classList.toggle("on", n === i));
      const dh = $("dh");
      const dp = $("dp");
      if (dh) dh.textContent = info[i][0];
      if (dp) dp.textContent = info[i][1];
    }
    function cycle() {
      clearInterval(auto);
      auto = setInterval(() => pick((cur + 1) % 3), 4000);
    }
    tabs.forEach((t, i) => { t.onclick = () => { pick(i); cycle(); }; });
    cycle();

    /* 15s countdown runs only while the first message is on screen */
    let elapsed = 0;
    let last: number | null = null;
    let seen = false;
    let done = false;
    const prog = $("prog") as SVGCircleElement | null;
    const s1 = $("s1");
    const s2 = $("s2");
    const stage = $("stage");
    function show(second: boolean) {
      done = true;
      s1?.classList.toggle("off", second);
      s2?.classList.toggle("off", !second);
    }
    const io2 = new IntersectionObserver((e) => { seen = e[0].isIntersecting; }, { threshold: 0.4 });
    if (stage) io2.observe(stage);
    let raf = 0;
    function tick(t: number) {
      if (seen && !done && last !== null) elapsed += Math.min(t - last, 100);
      last = t;
      if (prog) prog.style.strokeDashoffset = String(189 * (1 - Math.min(elapsed / 15000, 1)));
      if (!done && elapsed >= 15000) show(true);
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    const next = $("next");
    const back = $("back");
    if (next) next.onclick = () => show(true);
    if (back) back.onclick = () => show(false);

    /* network sphere: hand-tuned irregularity so it does not look machine-perfect */
    let cleanupGlobe = () => {};
    (() => {
      const c = $("globe") as HTMLCanvasElement | null;
      if (!c) return;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const x = ctx;
      let seed = 7;
      const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const P: Array<{x:number;y:number;z:number;s:number;dark:boolean;ph:number}> = [];
      for (let i = 0; i < 96; i++) {
        const inner = i >= 68, n = inner ? 28 : 68, k = inner ? i - 68 : i, y = 1 - 2 * (k + 0.5) / n, r = Math.sqrt(1 - y * y), a = k * 2.39996 + (R() - 0.5) * 0.55, d = inner ? 0.35 + R() * 0.35 : 0.95 + R() * 0.08;
        P.push({ x: Math.cos(a) * r * d, y: y * d + (R() - 0.5) * 0.08, z: Math.sin(a) * r * d, s: R() < 0.1 ? 2.1 : 0.6 + R() * 0.8, dark: R() < 0.2, ph: R() * 6.3 });
      }
      const E: Array<{a:number;b:number;o:number;v:number;lit:boolean}> = [];
      const seenSet = new Set<string>();
      P.forEach((p, i) => P.map((q, j) => [Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), j] as [number, number]).sort((m, n) => m[0] - n[0]).slice(1, i >= 68 ? 5 : 7).forEach(([, j]) => { const key = i < j ? i + "-" + j : j + "-" + i; if (!seenSet.has(key)) { seenSet.add(key); E.push({ a: i, b: j, o: R(), v: 0.05 + R() * 0.12, lit: R() < 0.45 }); } }));
      let W = 0, ry = 0, rx = -0.25, vy = 0, drag: {x:number;y:number} | null = null, vis = true;
      const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
      function size() { W = c!.clientWidth; const q = Math.min(devicePixelRatio || 1, 2); c!.width = c!.height = W * q; x.setTransform(q, 0, 0, q, 0, 0); if (still) draw(0); }
      const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; c!.setPointerCapture(e.pointerId); };
      const onMove = (e: PointerEvent) => { if (!drag) return; vy = (e.clientX - drag.x) * 0.006; ry += vy; rx = Math.max(-0.9, Math.min(0.9, rx + (e.clientY - drag.y) * 0.004)); drag = { x: e.clientX, y: e.clientY }; if (still) draw(0); };
      const onUp = () => { drag = null; };
      c.onpointerdown = onDown;
      c.onpointermove = onMove;
      c.onpointerup = onUp;
      c.onpointercancel = onUp;
      function draw(t: number) {
        x.clearRect(0, 0, W, W);
        const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), breathe = 1 + Math.sin(t * 0.6) * 0.012;
        const Q = P.map((p) => { const w = still ? 0 : 0.014, px = p.x + Math.sin(t * 0.7 + p.ph) * w, py = p.y + Math.cos(t * 0.5 + p.ph * 2) * w, X = px * cy + p.z * sy, Z = p.z * cy - px * sy, Y = py * cx - Z * sx, z = py * sx + Z * cx, f = 3.4 / (3.4 - z); return { X: W / 2 + X * f * W * 0.34 * breathe, Y: W / 2 + Y * f * W * 0.34 * breathe, z, f, d: Math.max(0, Math.min(1, (z + 1) / 2)), p }; });
        x.lineWidth = 1;
        E.forEach((e) => { const a = Q[e.a], b = Q[e.b], d = (a.d + b.d) / 2; x.strokeStyle = `rgba(150,190,235,${0.1 + d * d * 0.62})`; x.beginPath(); x.moveTo(a.X, a.Y); x.lineTo(b.X, b.Y); x.stroke(); if (e.lit) { const k = (e.o + t * e.v) % 1; x.fillStyle = `rgba(120,215,255,${(0.2 + d * 0.8) * Math.sin(k * Math.PI)})`; x.beginPath(); x.arc(a.X + (b.X - a.X) * k, a.Y + (b.Y - a.Y) * k, 0.8 + d, 0, 7); x.fill(); } });
        [...Q].sort((a, b) => a.z - b.z).forEach((q) => { const r = q.p.s * q.f * W * 0.012 * (0.55 + q.d * 0.45), g = x.createRadialGradient(q.X - r * 0.35, q.Y - r * 0.4, r * 0.05, q.X, q.Y, r), o = 0.3 + q.d * 0.7; if (q.p.dark) { g.addColorStop(0, `rgba(190,200,215,${o})`); g.addColorStop(0.35, `rgba(60,68,84,${o})`); g.addColorStop(1, `rgba(14,18,28,${o})`); } else { g.addColorStop(0, `rgba(255,255,255,${o})`); g.addColorStop(0.25, `rgba(140,180,215,${o * 0.55})`); g.addColorStop(0.75, `rgba(50,90,135,${o * 0.55})`); g.addColorStop(1, `rgba(185,220,250,${o * 0.9})`); } x.fillStyle = g; x.beginPath(); x.arc(q.X, q.Y, r, 0, 7); x.fill(); });
      }
      let T = 0, lastT = 0, raf2 = 0;
      function loop(now: number) { const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now; if (vis) { T += dt; if (!drag) { vy *= 0.95; ry += vy * 0.3 + dt * 0.11; } draw(T); } raf2 = requestAnimationFrame(loop); }
      const ro = new ResizeObserver(size);
      const io3 = new IntersectionObserver((e) => { vis = e[0].isIntersecting; });
      ro.observe(c); io3.observe(c); size(); if (!still) raf2 = requestAnimationFrame(loop);
      cleanupGlobe = () => { ro.disconnect(); io3.disconnect(); cancelAnimationFrame(raf2); c.onpointerdown = null; c.onpointermove = null; c.onpointerup = null; c.onpointercancel = null; };
    })();

    return () => {
      io.disconnect();
      io2.disconnect();
      clearInterval(auto);
      cancelAnimationFrame(raf);
      cleanupGlobe();
    };
  }, []);
  return (
    <div className="napier-copy">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      <nav>
        <div className="wrap flex items-center justify-between h-16">
          <a href="#top" className="flex items-center gap-3"><span className="logo">N</span><span style={{ color: "var(--ink)", fontSize: "18px", fontWeight: 800 }}>Napier</span></a>
          <div className="hidden md:flex gap-8"><a href="#approach">Product</a><a href="#teams">Solutions</a><a href="/membership">Membership</a></div>
          <div className="flex items-center gap-3">
            <a href="/graph" className="btn !py-2 !px-4 text-sm" style={{ background: "transparent", color: "var(--ind)", boxShadow: "inset 0 0 0 1px #cfcaf8" }}>Log in</a>
            <button type="button" onClick={() => setStartOpen(true)} className="btn !py-2 !px-4 text-sm">Start for free</button>
          </div>
        </div>
      </nav>

      <header id="top" className="hero wrap grid lg:grid-cols-2 gap-10 items-center py-16 lg:py-24">
        <div className="rv">
          <h1>Napier makes <span>change safe</span></h1>
          <p className="mt-6 text-lg">We are a software intelligence company. Napier builds a live map of your codebase, combining dependency analysis, change history and past failures, so engineering teams and AI agents can understand complex software and ship without breaking it.</p>
          <a href="#approach" className="btn mt-8">Explore our approach ↓</a>
        </div>
        <div className="rv globe"><canvas id="globe" role="img" aria-label="A turning sphere of connected points representing a live software graph"></canvas></div>
      </header>

      <section id="approach" className="wrap py-16">
        <h2 className="h2 rv">Our approach</h2>
        <p className="rv mt-3 max-w-xl">From the first repository to the moment a change ships.</p>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mt-10">
          <article className="card step rv"><span className="num">01</span><h3 className="text-xl">Map the whole system</h3><p className="mt-3">Napier builds a live map of how your repos, services, contracts and teams connect, straight from GitHub, with no setup forms.</p></article>
          <article className="card step rv"><span className="num">02</span><h3 className="text-xl">Remember how things break</h3><p className="mt-3">Every failure is saved with its cause, its fix and the code it touched, so the next change starts with what the team already learned. It records how systems fail, not who to blame.</p></article>
          <article className="card step rv"><span className="num">03</span><h3 className="text-xl">Check before you write</h3><p className="mt-3">Before a line of code exists, Napier shows what a change would touch, which past issues are nearby and what teammates already have open.</p></article>
          <article className="card step rv"><span className="num">04</span><h3 className="text-xl">Work beside the tools you use</h3><p className="mt-3">Napier connects to your coding agent and your GitHub, adding context to Claude Code, Cursor or Codex without replacing them.</p></article>
          <article className="card step rv"><span className="num">05</span><h3 className="text-xl">Fix it before it ships</h3><p className="mt-3">When Napier finds a problem in new code, it points to the exact cause and the fix, then checks again until it is clear.</p></article>
          <article className="card step rv"><span className="num">06</span><h3 className="text-xl">Your knowledge stays yours</h3><p className="mt-3">What Napier learns about your code belongs to your company. See what is stored, delete it any time, and take it with you if you leave.</p></article>
        </div>
      </section>

      <section id="teams" className="wrap py-16">
        <div>
          <h2 className="h2 rv">Built for serious engineering teams</h2>
          <p className="rv mt-3 max-w-2xl">One connected view for large codebases, many contributors and changes that cannot afford to fail.</p>
          <div className="card rv mt-10 p-6 md:p-10 grid lg:grid-cols-3 gap-8 items-center">
            <div className="space-y-3" id="tabs">
              <button className="tab" aria-pressed="true"><b>01 · System memory</b><small>Repos, pull requests and incidents</small></button>
              <button className="tab" aria-pressed="false"><b>02 · Connection graph</b><small>Services, contracts and owners</small></button>
              <button className="tab" aria-pressed="false"><b>03 · Change guard</b><small>Impact checks before merge</small></button>
            </div>
            <div className="stack" aria-hidden="true">
              <div className="disc on" style={{ top: "35px", zIndex: 3 }}>MEMORY</div>
              <div className="disc" style={{ top: "92px", zIndex: 2 }}>GRAPH</div>
              <div className="disc" style={{ top: "149px", zIndex: 1 }}>GUARD</div>
            </div>
            <div aria-live="polite"><h3 id="dh" className="text-2xl">Nothing learned is lost</h3><p id="dp" className="mt-3">Code, reviews and incidents feed one memory that stays current, so hard-won lessons outlive any single sprint or person.</p></div>
          </div>
        </div>
      </section>

      <section className="wrap py-16">
        <div className="card rv p-6 md:p-10 grid md:grid-cols-[1fr_1.3fr_1fr] gap-6 items-center">
          <div className="space-y-3"><h3 className="text-lg mb-4">Without a shared map</h3><div className="chip">Tribal knowledge</div><div className="chip">Outdated diagrams</div><div className="chip">Guesswork in review</div><div className="chip">Repeat incidents</div></div>
          <div className="text-center">
            <b style={{ color: "var(--ind)", fontSize: "24px" }}>Napier</b>
            <svg viewBox="0 0 400 260" className="w-full" aria-hidden="true">
              <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="400"><stop stopColor="#c9c6e8" /><stop offset=".5" stopColor="#4f3ff0" /><stop offset="1" stopColor="#a9a0ff" /></linearGradient></defs>
              <g className="flowp"><path d="M0 30C100 30 120 130 200 130S300 30 400 30M0 97C100 97 120 130 200 130S300 97 400 97M0 163C100 163 120 130 200 130S300 163 400 163M0 230C100 230 120 130 200 130S300 230 400 230" /></g>
              <path className="flowd" d="M0 30C100 30 120 130 200 130S300 30 400 30" /><path className="flowd" style={{ animationDelay: "-.6s" }} d="M0 97C100 97 120 130 200 130S300 97 400 97" /><path className="flowd" style={{ animationDelay: "-1.2s" }} d="M0 163C100 163 120 130 200 130S300 163 400 163" /><path className="flowd" style={{ animationDelay: "-1.8s" }} d="M0 230C100 230 120 130 200 130S300 230 400 230" />
              <circle cx="200" cy="130" r="13" fill="#4f3ff0" stroke="#fff" strokeWidth="5" />
            </svg>
            <p className="text-sm">From scattered signals to one verified view</p>
          </div>
          <div><h3 className="text-lg mb-3" style={{ color: "var(--ind)" }}>With Napier</h3><div className="out"><i>✓</i>Visible blast radius</div><div className="out"><i>✓</i>Current architecture</div><div className="out"><i>✓</i>Focused reviews</div><div className="out"><i>✓</i>Lessons that carry forward</div></div>
        </div>
      </section>

      <section className="wrap py-16">
        <div className="card rv p-6 md:p-10 grid lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-9">
            <div className="q"><h3 className="text-xl">Who else depends on this?</h3><p className="mt-2">See every downstream service, API and contract before you edit a shared piece of code.</p></div>
            <div className="q"><h3 className="text-xl">Has this failed before?</h3><p className="mt-2">Past causes and fixes appear next to the code they touched, right when they matter.</p></div>
            <div className="q"><h3 className="text-xl">Is someone already on it?</h3><p className="mt-2">Spot overlapping open work early, before two changes collide at merge.</p></div>
          </div>
          <div className="orb"><h3 style={{ fontSize: "clamp(23px,3vw,34px)" }}>Answers before the merge</h3><p className="mt-4">Engineers and AI agents ask the same map and get the same verified answer.</p></div>
        </div>
      </section>


      <section id="why" className="wrap py-16">
        <div className="stage rv" id="stage">
          <div className="slide first" id="s1">
            <h2 className="h2">See what others miss</h2>
            <p>Napier is built to reveal the connections inside complex software, such as hidden dependencies, shared contracts and the patterns behind past failures, that traditional tools and manual reviews miss. By checking every change against the whole system before it ships, Napier helps engineering teams and enterprises cut review time, lower the cost of incidents and reduce the number of changes that break what already works.</p>
            <button className="go" id="next" aria-label="Show why Napier is different"><svg viewBox="0 0 66 66"><circle cx="33" cy="33" r="30" /><circle id="prog" cx="33" cy="33" r="30" /></svg>→</button>
          </div>
          <div className="slide off" id="s2" aria-live="polite">
            <h2 className="h2">Computed, not guessed</h2>
            <p>Napier's approach is different because the map is computed from your codebase and database, not guessed by a model. A live graph of dependencies, ownership and change history gives every person and every AI agent the same verified view of the system, and that view grows more accurate with every merge. The result is a layer that works beside the tools teams already use and makes them safer.</p>
            <button className="go" id="back" aria-label="Back to the previous message" style={{ border: "2px solid rgba(255,255,255,.3)" }}>←</button>
          </div>
        </div>
      </section>
      <footer className="wrap py-10 text-center text-sm" style={{ color: "var(--mut)" }}>Napier · Software Intelligence</footer>
      {startOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(33,27,78,.18)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", padding: 20 }} onClick={() => setStartOpen(false)}>
          <div className="card" style={{ width: "min(560px,100%)", padding: 28 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
              <div>
                <p style={{ fontSize: 12, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ind)", marginBottom: 10 }}>Get started</p>
                <h3 style={{ fontSize: 28, margin: 0, color: "var(--ink)" }}>Choose how to begin</h3>
                <p style={{ marginTop: 10, color: "var(--mut)", fontSize: 15, lineHeight: 1.7 }}>Connect a single repository, or set up a team workspace.</p>
              </div>
              <button type="button" onClick={() => setStartOpen(false)} aria-label="Close" style={{ border: 0, background: "transparent", color: "var(--mut)", fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
            </div>
            <div style={{ display: "grid", gap: 12, marginTop: 24 }}>
              <a href="/graph" className="card" style={{ padding: 20, textDecoration: "none", border: "1px solid #eceafc", boxShadow: "none", display: "block" }}>
                <div style={{ fontWeight: 700, color: "var(--ink)", fontSize: 16 }}>Connect a repository</div>
                <div style={{ marginTop: 6, color: "var(--mut)", fontSize: 14, lineHeight: 1.7 }}>Map one repository and see what a change will affect.</div>
              </a>
              <a href="/team" className="card" style={{ padding: 20, textDecoration: "none", border: "1px solid #eceafc", boxShadow: "none", display: "block" }}>
                <div style={{ fontWeight: 700, color: "var(--ink)", fontSize: 16 }}>Team workspace</div>
                <div style={{ marginTop: 6, color: "var(--mut)", fontSize: 14, lineHeight: 1.7 }}>Bring repositories, people, and decisions into one shared space.</div>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

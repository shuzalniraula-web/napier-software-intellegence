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
html{scroll-behavior:smooth;scroll-padding-top:72px;scroll-snap-type:y proximity;scrollbar-gutter:stable}
body{margin:0;background:var(--bg);color:var(--ink);font-family:'Plus Jakarta Sans',system-ui,sans-serif;overflow-x:hidden;line-height:1.6}
::-webkit-scrollbar{width:9px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(79,63,240,.35);border-radius:99px;border:2px solid transparent;background-clip:content-box}
::-webkit-scrollbar-thumb:hover{background:rgba(79,63,240,.55);background-clip:content-box}
.napier-copy{background:var(--bg);color:var(--ink);font-family:'Plus Jakarta Sans',system-ui,sans-serif;line-height:1.6}
.napier-copy header,.napier-copy section,.napier-copy footer{min-height:100svh;scroll-snap-align:start}
.napier-copy section,.napier-copy footer{display:flex;flex-direction:column;justify-content:center}
.napier-copy header.hero{display:grid;align-content:center}
.napier-copy .wrap{max-width:1120px;margin:0 auto;padding:0 20px;width:100%}
.napier-copy nav{scroll-snap-align:none;min-height:0!important;display:block}
.napier-copy h1,.napier-copy h2,.napier-copy h3{line-height:1.12;letter-spacing:-.025em;font-weight:800;margin:0}
.napier-copy p{margin:0;color:var(--mut)}
.napier-copy .wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.napier-copy .card{background:#fff;border-radius:28px;border:1px solid rgba(79,63,240,.07);box-shadow:0 24px 60px -34px rgba(52,40,160,.20)}
.js .napier-copy .rv{opacity:0;transform:translateY(20px);filter:blur(6px);transition:opacity 1s ease,transform 1s cubic-bezier(.22,.9,.28,1),filter 1s ease;will-change:opacity,transform,filter}
.js .napier-copy .rv.in{opacity:1;transform:none;filter:blur(0)}
@media (prefers-reduced-motion:reduce){.napier-copy *,.napier-copy *::before,.napier-copy *::after{animation:none!important;transition:none!important}}
.napier-copy nav{position:fixed;top:0;left:0;right:0;z-index:40;background:transparent;border-bottom:none;transition:background .3s ease}
.napier-copy nav.scrolled{background:rgba(7,11,20,0.72);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.napier-copy nav a{color:#F3F2EE;font-weight:500;font-size:14px}
.napier-copy nav a:hover{color:#fff}
.napier-copy .brand-link{color:#FFFFFF !important;font-size:18px;font-weight:700;letter-spacing:-0.01em}
.napier-copy .nav-login{display:inline-flex;align-items:center;justify-content:center;padding:10px 20px;border-radius:9999px;border:1px solid #FFFFFF;background:transparent;color:#FFFFFF !important;font-size:14px;font-weight:500}
.napier-copy .nav-login:hover{background:rgba(255,255,255,0.08);color:#FFFFFF !important}
.napier-copy .nav-start{display:inline-flex;align-items:center;justify-content:center;padding:10px 20px;border-radius:9999px;background:#FFFFFF;color:#0A0A0A !important;font-size:14px;font-weight:600}
.napier-copy .nav-start:hover{background:#F3F2EE;color:#0A0A0A !important;transform:none;box-shadow:none}
/* hide injected badges/widgets */
#lovable-badge,[id*="lovable-badge"],[class*="lovable-badge"],a[href*="lovable.dev"][style*="position: fixed"],a[href*="lovable.dev"][style*="position:fixed"]{display:none!important;visibility:hidden!important;pointer-events:none!important}
.napier-copy .btn{display:inline-block;background:var(--ind);color:#fff;font-weight:700;border-radius:14px;padding:13px 22px;transition:transform .25s,box-shadow .25s}
.napier-copy .btn:hover{transform:translateY(-2px);box-shadow:0 14px 28px -12px var(--ind)}
@keyframes float{50%{transform:translateY(-7px)}}
.napier-copy .hero-new{position:relative;overflow:hidden;background:radial-gradient(circle at 50% 52%, #132C4E 0%, #091220 45%, #05080F 100%);min-height:100svh;display:flex;align-items:center;justify-content:center;padding:120px 24px 88px}
.napier-copy .hero-new .net{position:absolute;left:50%;top:52%;width:min(75vh,78vw,980px);aspect-ratio:1;transform:translate(-50%,-50%);pointer-events:none}
.napier-copy .hero-new .net canvas{width:100%;height:100%;display:block}
.napier-copy .hero-new .inner{position:relative;z-index:2;max-width:1180px;margin:0 auto;text-align:center;display:flex;flex-direction:column;align-items:center}
.napier-copy .hero-pill{display:inline-flex;align-items:center;gap:10px;padding:12px 22px;border-radius:8px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#F3F2EE;font-size:14px;font-weight:500;letter-spacing:0.01em;text-decoration:none;backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)}
.napier-copy .hero-pill:hover{background:rgba(255,255,255,0.1);color:#fff}
.napier-copy .hero-new h1{margin:28px 0 0;font-size:clamp(44px,5.8vw,112px);line-height:1.02;font-weight:500;letter-spacing:-0.03em;color:#F3F2EE;text-shadow:0 4px 30px rgba(0,0,0,0.6)}
.napier-copy .hero-new p{margin:28px 0 0;max-width:860px;font-size:clamp(18px,1.35vw,24px);line-height:1.65;color:rgba(243,242,238,0.88);font-weight:400;text-wrap:balance}
@media(max-width:900px){.napier-copy .hero-new{min-height:100svh;padding:120px 20px 72px}.napier-copy .hero-new .net{width:min(86vw,560px);top:50%}.napier-copy .hero-new h1{line-height:1.06}.napier-copy .hero-new p{max-width:680px}}
@media(max-width:640px){.napier-copy .hero-new .net{width:min(92vw,420px);opacity:.95}.napier-copy .hero-new p{max-width:100%;font-size:17px;line-height:1.75}}
.napier-copy .step{position:relative;overflow:hidden;padding:28px;transition:transform .35s,box-shadow .35s}
.napier-copy .step:hover{transform:translateY(-4px);box-shadow:0 28px 56px -30px rgba(79,63,240,.28)}
.napier-copy .step::before{content:"";position:absolute;left:0;top:0;height:3px;width:100%;background:linear-gradient(90deg,var(--ind),var(--amb));transform:scaleX(0);transform-origin:left;transition:transform .5s}
.napier-copy .step:hover::before{transform:scaleX(1)}
.napier-copy .num{display:inline-grid;place-items:center;width:40px;height:40px;border-radius:50%;background:#ebe9fe;color:var(--ind);font-weight:800;font-size:13px;margin-bottom:18px}
.napier-copy .h2{font-size:clamp(30px,4.5vw,48px)}
.napier-copy .tab{display:block;width:100%;text-align:left;border:1px solid #eceafc;border-radius:18px;padding:16px 18px;transition:.35s;position:relative;overflow:hidden}
.napier-copy .tab b{display:block}.napier-copy .tab small{color:var(--mut);font-size:14px}
.napier-copy .tab[aria-pressed=true]{border-color:#aaa0fb;background:#f6f5ff;transform:translateX(8px)}
.napier-copy .tab[aria-pressed=true]::after{content:"";position:absolute;left:0;bottom:0;height:3px;width:100%;background:var(--ind);transform-origin:left;animation:fill 4s linear}
@keyframes fill{from{transform:scaleX(0)}}
.napier-copy .stack{position:relative;height:348px}
.napier-copy .disc{position:absolute;left:50%;width:min(290px,85%);height:104px;margin-left:calc(min(290px,85%)/-2);border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:13px;letter-spacing:.06em;background:linear-gradient(180deg,#eef0ff,#dedbfd);border:1px solid #c6c0f8;color:#5b4fd8;box-shadow:0 10px 0 #cdc9fb;transition:.6s cubic-bezier(.3,1.4,.4,1)}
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
/* Foundable-style hover mega menus (Product / Solutions) */
.napier-copy .nav-trigger{background:none;border:0;color:#F3F2EE;font:inherit;font-weight:500;font-size:14px;display:inline-flex;gap:6px;align-items:center;cursor:pointer;padding:6px 2px}
.napier-copy .nav-trigger:hover{color:#fff}
.napier-copy .nav-trigger .chev{transition:transform .25s}
.napier-copy .nav-trigger[aria-expanded="true"] .chev{transform:rotate(180deg)}
.napier-copy .mega-panel{position:absolute;left:50%;top:calc(100% + 16px);transform:translateX(-50%);width:min(740px,94vw);background:#fff;color:#14112e;border-radius:28px;box-shadow:0 34px 90px -18px rgba(2,6,20,.55),0 4px 24px rgba(2,6,20,.22);padding:30px 34px 0;overflow:hidden;z-index:50;animation:megaIn .24s cubic-bezier(.22,.9,.28,1)}
@keyframes megaIn{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}
.napier-copy .mega-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 36px}
.napier-copy .mega-head{font-size:11px;letter-spacing:.15em;text-transform:uppercase;color:#9a97b3;font-weight:700;margin-bottom:10px}
.napier-copy .mega-item{display:block;padding:10px 12px;margin:0 -12px;border-radius:16px;text-decoration:none;transition:background .18s}
.napier-copy .mega-item:hover{background:#f4f4fb}
.napier-copy .mega-item b{display:block;font-size:16px;line-height:1.3;color:#14112e;font-weight:700}
.napier-copy .mega-item span{display:block;font-size:13.5px;color:#6b6884;line-height:1.5;margin-top:3px}
.napier-copy .mega-foot{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:22px -34px 0;padding:16px 34px;background:#f7f7fa;border-top:1px solid #ecebf4}
.napier-copy .mega-foot p{font-size:13.5px;color:#6b6884;margin:0}
.napier-copy .mega-foot p b{color:#14112e}
.napier-copy .mega-foot a{color:#14112e !important;font-weight:700;font-size:13.5px;white-space:nowrap;text-decoration:none}
.napier-copy .mega-foot a:hover{color:#4f3ff0 !important}
@media(max-width:820px){.napier-copy .mega-grid{grid-template-columns:1fr}}
`;

type MegaKind = "product" | "solutions";

const MEGA_MENUS: Record<
  MegaKind,
  { leftHead: string; rightHead: string; foot: string; cta: string; ctaHref: string; left: Array<[string, string, string]>; right: Array<[string, string, string]> }
> = {
  product: {
    leftHead: "Napier sees",
    rightHead: "Napier guards",
    foot: "The flight recorder your codebase never had — every change explained before it lands.",
    cta: "See it live",
    ctaHref: "/start",
    left: [
      ["Cross-repo blast radius", "Every file and service that will break — before you touch a shared contract.", "/graph"],
      ["Live code graph", "Your whole system mapped across every repository. No hand-drawn diagrams, ever.", "/graph"],
      ["GraphQL, HTTP & event pairing", "Client queries traced to schema fields, calls to handlers, publishers to subscribers.", "/graph"],
      ["Issue causal artifacts", "Click any issue: where it sits, why it broke, root cause, blast radius — or honestly Unverified.", "/graph"],
    ],
    right: [
      ["Pre-write brief", "Blast radius, failure memory and invariants — before you write a single line.", "/graph"],
      ["What-if fit check", "Score a draft change privately. Nothing is recorded until you choose to promote it.", "/graph"],
      ["Promote to prediction", "When it lands, CI resolves the prediction — and the lesson stays forever.", "/graph"],
      ["Guardrails in your editor", "18 MCP tools brief and verify OpenCode, Cursor and Claude — on your own plan.", "/mcp"],
    ],
  },
  solutions: {
    leftHead: "Built for teams",
    rightHead: "Built for agents & leaders",
    foot: "One memory of every kept and broken promise — shared by humans and agents alike.",
    cta: "Try it on your repo",
    ctaHref: "/start",
    left: [
      ["Engineering teams", "Ship shared changes without breaking strangers in other repositories.", "/graph"],
      ["Platform & contract owners", "Guard the interfaces everyone else silently depends on.", "/graph"],
      ["Tech leads", "Know which change is safe to assign — and exactly what it will break.", "/graph"],
    ],
    right: [
      ["AI coding agents", "Give any agent a memory of every failure your codebase already paid for.", "/mcp"],
      ["VS Code & Cursor", "Pre-write briefs and fit scores where you actually type — zero graph math in the editor.", "/mcp"],
      ["Engineering leaders", "One honest picture of change risk. Evidence, not opinions.", "/graph"],
    ],
  },
};

function MegaPanel({ kind }: { kind: MegaKind }) {
  const menu = MEGA_MENUS[kind];
  const col = (head: string, items: Array<[string, string, string]>) => (
    <div>
      <p className="mega-head">{head}</p>
      {items.map(([title, desc, href]) => (
        <a key={title} href={href} className="mega-item">
          <b>{title}</b>
          <span>{desc}</span>
        </a>
      ))}
    </div>
  );
  return (
    <div className="mega-panel" role="menu" aria-label={kind === "product" ? "Product" : "Solutions"}>
      <div className="mega-grid">
        {col(menu.leftHead, menu.left)}
        {col(menu.rightHead, menu.right)}
      </div>
      <div className="mega-foot">
        <p>
          <b>Meet Napier</b> — {menu.foot}
        </p>
        <a href={menu.ctaHref}>{menu.cta} →</a>
      </div>
    </div>
  );
}

function Landing() {
  const [openMenu, setOpenMenu] = useState<MegaKind | null>(null);
  useEffect(() => {
    document.documentElement.classList.add("js");
    const nav = document.getElementById("site-nav");
    const onScroll = () => { if (nav) nav.classList.toggle("scrolled", window.scrollY > 20); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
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

    /* hero network: spherical 3D network, very slow rotation */
    let cleanupNet = () => {};
    (() => {
      const c = $("hero-net") as HTMLCanvasElement | null;
      if (!c) return;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const x = ctx;
      let seed = 11;
      const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      type N = {x:number;y:number;z:number;r:number;kind:'glass'|'dark'|'dot';a:number};
      const nodes: N[] = [];
      for (let i = 0; i < 100; i++) {
        const y = 1 - (i / 99) * 2;
        const rad = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = Math.PI * (3 - Math.sqrt(5)) * i;
        const j = (R() - 0.5) * 0.18;
        const rr = 0.98 + (R() - 0.5) * 0.1;
        const kind = i % 11 === 0 ? 'dark' : (i % 4 === 0 ? 'dot' : 'glass');
        const r = kind === 'dark' ? 5.8 + R() * 2.6 : kind === 'dot' ? 1.4 + R() * 1.1 : 2.8 + R() * 4.0;
        nodes.push({ x: Math.cos(theta) * rad * rr + j * 0.3, y: y * rr + j * 0.2, z: Math.sin(theta) * rad * rr, r, kind, a: 0.45 + R() * 0.55 });
      }
      const edges: Array<[number,number,number,number]> = [];
      for (let i = 0; i < nodes.length; i++) {
        const dists = nodes.map((n, j) => ({ j, d: (n.x-nodes[i].x)**2 + (n.y-nodes[i].y)**2 + (n.z-nodes[i].z)**2 })).filter(o => o.j !== i).sort((a,b)=>a.d-b.d).slice(0, i % 7 === 0 ? 5 : 4);
        for (const {j} of dists) { const a=Math.min(i,j), b=Math.max(i,j); if(!edges.some(e=>e[0]===a&&e[1]===b)) edges.push([a,b,R(),0.03+R()*0.05]); }
      }
      let W=0,H=0,rot=0,targetRX=-0.28,targetRY=0,rx=-0.28,ry=0,vis=true,raf2=0;
      const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
      const onMove = (e: MouseEvent) => { const nx=(e.clientX/window.innerWidth-0.5); const ny=(e.clientY/window.innerHeight-0.5); targetRY = nx*0.35; targetRX = -0.28 + ny*0.18; };
      window.addEventListener('mousemove', onMove);
      function size() { const rect = c!.getBoundingClientRect(); W = rect.width; H = rect.height; const q=Math.min(devicePixelRatio||1,2); c!.width=Math.max(1,Math.floor(W*q)); c!.height=Math.max(1,Math.floor(H*q)); x.setTransform(q,0,0,q,0,0); if(still) draw(0); }
      function project(p:N) {
        const cos=Math.cos(rot+ry), sin=Math.sin(rot+ry);
        const x1=p.x*cos - p.z*sin;
        const z1=p.x*sin + p.z*cos;
        const y1=p.y*Math.cos(rx) - z1*Math.sin(rx);
        const z2=p.y*Math.sin(rx) + z1*Math.cos(rx);
        const f=2.8/(2.8-z2);
        const scale = Math.min(W,H)*0.43;
        return { sx: W/2 + x1*f*scale, sy: H/2 + y1*f*scale, z:z2, f, r:p.r*f, kind:p.kind, a:p.a };
      }
      function draw(t:number) {
        x.clearRect(0,0,W,H);
        const pts = nodes.map(project);
        // edges
        for (const [a,b,phase,speed] of edges) {
          const pa=pts[a], pb=pts[b];
          const depth=( (pa.z+1)/2 + (pb.z+1)/2 )/2;
          const alpha = 0.10 + depth*0.45;
          x.strokeStyle = `rgba(140,200,255,${alpha})`;
          x.lineWidth = 0.8 + depth*0.4;
          x.beginPath(); x.moveTo(pa.sx,pa.sy); x.lineTo(pb.sx,pb.sy); x.stroke();
          // travelling pulse
          const tt = ((t*speed + phase) % 1);
          const px = pa.sx + (pb.sx-pa.sx)*tt;
          const py = pa.sy + (pb.sy-pa.sy)*tt;
          const pulseA = (0.15 + depth*0.55) * (0.5 + 0.5*Math.sin(tt*Math.PI));
          x.fillStyle = `rgba(160,225,255,${pulseA})`;
          x.beginPath(); x.arc(px,py,1.2+depth*1.2,0,Math.PI*2); x.fill();
        }
        // nodes
        const order = pts.map((p,i)=>({p,i})).sort((a,b)=>a.p.z-b.p.z);
        for (const {p} of order) {
          const depth=(p.z+1)/2;
          const alpha = (0.35 + depth*0.75) * p.a;
          if (p.kind === 'dot') {
            x.fillStyle = `rgba(125,211,252,${alpha})`;
            x.beginPath(); x.arc(p.sx,p.sy,p.r,0,Math.PI*2); x.fill();
            x.fillStyle = `rgba(180,235,255,${alpha*0.5})`;
            x.beginPath(); x.arc(p.sx,p.sy,p.r*2.2,0,Math.PI*2); x.fill();
          } else if (p.kind === 'dark') {
            const g=x.createRadialGradient(p.sx-p.r*0.35,p.sy-p.r*0.35,p.r*0.1,p.sx,p.sy,p.r);
            g.addColorStop(0,'rgba(120,140,170,'+alpha+')');
            g.addColorStop(0.45,'rgba(35,45,60,'+alpha+')');
            g.addColorStop(1,'rgba(8,12,20,'+alpha+')');
            x.fillStyle=g; x.beginPath(); x.arc(p.sx,p.sy,p.r,0,Math.PI*2); x.fill();
            x.fillStyle=`rgba(255,255,255,${0.18*alpha})`;
            x.beginPath(); x.arc(p.sx-p.r*0.28,p.sy-p.r*0.28,Math.max(0.7,p.r*0.22),0,Math.PI*2); x.fill();
          } else {
            // outer glow
            const glow=x.createRadialGradient(p.sx,p.sy,p.r*0.2,p.sx,p.sy,p.r*2.8);
            glow.addColorStop(0,`rgba(56,189,248,${0.12*alpha})`);
            glow.addColorStop(1,'rgba(56,189,248,0)');
            x.fillStyle=glow; x.beginPath(); x.arc(p.sx,p.sy,p.r*2.8,0,Math.PI*2); x.fill();
            // sphere
            const g=x.createRadialGradient(p.sx-p.r*0.35,p.sy-p.r*0.35,p.r*0.05,p.sx,p.sy,p.r);
            g.addColorStop(0, `rgba(255,255,255,${0.95*alpha})`);
            g.addColorStop(0.25, `rgba(180,225,255,${0.55*alpha})`);
            g.addColorStop(0.7, `rgba(56,150,210,${0.30*alpha})`);
            g.addColorStop(1, `rgba(120,200,255,${0.12*alpha})`);
            x.fillStyle=g;
            x.beginPath(); x.arc(p.sx,p.sy,p.r,0,Math.PI*2); x.fill();
            x.strokeStyle=`rgba(190,235,255,${0.45*alpha})`;
            x.lineWidth=0.7; x.stroke();
            // specular highlight
            x.fillStyle=`rgba(255,255,255,${0.85*alpha})`;
            x.beginPath(); x.arc(p.sx-p.r*0.32,p.sy-p.r*0.32,Math.max(0.8,p.r*0.30),0,Math.PI*2); x.fill();
          }
        }
      }
      let last=0;
      function loop(tms:number){ if(!vis){ raf2=requestAnimationFrame(loop); return; } const dt=Math.min(0.05,(tms-last)/1000); last=tms; rot += dt*0.055; rx += (targetRX-rx)*0.035; ry += (targetRY-ry)*0.035; draw(tms/1000); raf2=requestAnimationFrame(loop); }
      const ro=new ResizeObserver(size);
      const io3=new IntersectionObserver((e)=>{vis=e[0].isIntersecting;});
      ro.observe(c); io3.observe(c); size();
      if(!still) raf2=requestAnimationFrame(loop); else draw(0);
      cleanupNet = ()=>{ window.removeEventListener('mousemove', onMove); ro.disconnect(); io3.disconnect(); cancelAnimationFrame(raf2); };
    })();

    return () => {
      window.removeEventListener("scroll", onScroll);
      io.disconnect();
      io2.disconnect();
      clearInterval(auto);
      cancelAnimationFrame(raf);
      cleanupNet();
    };
  }, []);
  return (
    <div className="napier-copy">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      <nav id="site-nav">
        <div className="wrap flex items-center justify-between h-16">
          <a href="#top" className="brand-link">Napier</a>
          <div
            className="hidden md:flex gap-8 relative items-center"
            onMouseLeave={() => setOpenMenu(null)}
            onKeyDown={(e) => { if (e.key === "Escape") setOpenMenu(null); }}
          >
            <button
              type="button"
              className="nav-trigger"
              aria-haspopup="true"
              aria-expanded={openMenu === "product"}
              onMouseEnter={() => setOpenMenu("product")}
              onFocus={() => setOpenMenu("product")}
              onClick={() => setOpenMenu(openMenu === "product" ? null : "product")}
            >
              Product
              <span className="chev" aria-hidden="true">⌄</span>
            </button>
            <button
              type="button"
              className="nav-trigger"
              aria-haspopup="true"
              aria-expanded={openMenu === "solutions"}
              onMouseEnter={() => setOpenMenu("solutions")}
              onFocus={() => setOpenMenu("solutions")}
              onClick={() => setOpenMenu(openMenu === "solutions" ? null : "solutions")}
            >
              Solutions
              <span className="chev" aria-hidden="true">⌄</span>
            </button>
            <a href="/membership">Membership</a><a href="/careers">Careers</a>
            {openMenu ? <MegaPanel kind={openMenu} /> : null}
          </div>
          <div className="flex items-center gap-3">
            <a href="/login" className="nav-login">Log in</a>
            <a href="/start" className="nav-start">Start for free</a>
          </div>
        </div>
      </nav>

      <header id="top" className="hero-new">
        <div className="net" aria-hidden="true"><canvas id="hero-net"></canvas></div>
        <div className="inner">
          <h1>Napier Makes Change Safe</h1>
          <p>We are a software intelligence company that builds a live map of your codebase, combining dependency analysis, change history and past failures, to help engineering teams and AI agents understand complex software and ship without breaking it.</p>
        </div>
      </header>

      <section id="approach" className="wrap py-16">
        <h2 className="h2 rv">Our approach</h2>
        <p className="rv mt-3 max-w-xl">From the first repository to the moment a change ships.</p>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mt-10">
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7.7 7.2 10.5 16M16.3 7.2 13.5 16M8 6h8"/></svg></span><h3 className="text-xl">Map the whole system</h3><p className="mt-3">Napier builds a live map of how your repos, services, contracts and teams connect, straight from GitHub, with no setup forms.</p></article>
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/></svg></span><h3 className="text-xl">Remember how things break</h3><p className="mt-3">Every failure is saved with its cause, its fix and the code it touched, so the next change starts with what the team already learned. It records how systems fail, not who to blame.</p></article>
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 20 6v5c0 5.25-3.4 8.74-8 10-4.6-1.26-8-4.75-8-10V6l8-3Z"/><path d="m9 12 2 2 4-5"/></svg></span><h3 className="text-xl">Check before you write</h3><p className="mt-3">Before a line of code exists, Napier shows what a change would touch, which past issues are nearby and what teammates already have open.</p></article>
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13 6-2 12"/></svg></span><h3 className="text-xl">Work beside the tools you use</h3><p className="mt-3">Napier connects to your coding agent and your GitHub, adding context to Claude Code, Cursor or Codex without replacing them.</p></article>
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.66 5.66L3 18l3 3 6.04-6.04a4 4 0 0 0 5.66-5.66l-2.12 2.12-2.83-2.83 2.12-2.12Z"/></svg></span><h3 className="text-xl">Fix it before it ships</h3><p className="mt-3">When Napier finds a problem in new code, it points to the exact cause and the fix, then checks again until it is clear.</p></article>
          <article className="card step rv"><span className="num"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 1 1 8 0v3"/><path d="M12 15v2"/></svg></span><h3 className="text-xl">Your knowledge stays yours</h3><p className="mt-3">What Napier learns about your code belongs to your company. See what is stored, delete it any time, and take it with you if you leave.</p></article>
        </div>
      </section>

            <section id="teams" className="wrap py-16">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <h2 className="h2 rv">Built for serious engineering teams</h2>
            <p className="rv mt-3 max-w-xl">One connected view for large codebases, many contributors and changes that cannot afford to fail.</p>
            <div className="space-y-3 mt-8" id="tabs">
              <button className="tab" aria-pressed="true"><b>01 · System memory</b><small>Repos, pull requests and incidents</small></button>
              <button className="tab" aria-pressed="false"><b>02 · Connection graph</b><small>Services, contracts and owners</small></button>
              <button className="tab" aria-pressed="false"><b>03 · Change guard</b><small>Impact checks before merge</small></button>
            </div>
            <div aria-live="polite" className="mt-6 max-w-md">
              <h3 id="dh" className="text-xl font-semibold">Nothing learned is lost</h3>
              <p id="dp" className="mt-2">Code, reviews and incidents feed one memory that stays current, so hard-won lessons outlive any single sprint or person.</p>
            </div>
          </div>
          <div className="rv">
            <div className="rounded-3xl border border-[#d8d5f2] bg-white p-6 shadow-[0_24px_60px_-32px_rgba(52,40,160,0.28)]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[12px] font-semibold tracking-normal" style={{ color: "var(--ind)" }}>
                  <span className="size-2 rounded-full" style={{ background: "var(--ind)" }} /> Napier graph
                </span>
                <span className="rounded-full border border-[#eceafc] bg-[#f7f6ff] px-2.5 py-1 text-[11px] font-medium" style={{ color: "var(--mut)" }}>every repo · one view</span>
              </div>
              <svg viewBox="0 0 520 290" className="mt-4 w-full" role="img" aria-label="Napier connection graph: auth.ts connected to billing, checkout, payments and tests">
                <g stroke="#c9c6e8" strokeWidth="2">
                  <line x1="260" y1="145" x2="95" y2="55" />
                  <line x1="260" y1="145" x2="425" y2="55" />
                  <line x1="260" y1="145" x2="95" y2="235" />
                  <line x1="260" y1="145" x2="425" y2="235" />
                </g>
                <g fontSize="13" fontFamily="Plus Jakarta Sans, sans-serif">
                  <g>
                    <rect x="255" y="118" width="110" height="54" rx="14" fill="#4f3ff0" />
                    <text x="310" y="141" textAnchor="middle" fill="#ffffff" fontWeight="700">auth.ts</text>
                    <text x="310" y="160" textAnchor="middle" fill="#d9d5ff" fontSize="11">you are here</text>
                  </g>
                  <g>
                    <rect x="20" y="28" width="150" height="54" rx="14" fill="#ffffff" stroke="#d8d5f2" />
                    <text x="95" y="52" textAnchor="middle" fill="#211b4e" fontWeight="600">billing.ts</text>
                    <text x="95" y="71" textAnchor="middle" fill="#635e85" fontSize="11">imports auth</text>
                  </g>
                  <g>
                    <rect x="350" y="28" width="150" height="54" rx="14" fill="#ffffff" stroke="#d8d5f2" />
                    <text x="425" y="52" textAnchor="middle" fill="#211b4e" fontWeight="600">checkout.ts</text>
                    <text x="425" y="71" textAnchor="middle" fill="#635e85" fontSize="11">imports auth</text>
                  </g>
                  <g>
                    <rect x="20" y="208" width="150" height="54" rx="14" fill="#ffffff" stroke="#d8d5f2" />
                    <text x="95" y="232" textAnchor="middle" fill="#211b4e" fontWeight="600">payments-api</text>
                    <text x="95" y="251" textAnchor="middle" fill="#635e85" fontSize="11">shared contract</text>
                  </g>
                  <g>
                    <rect x="350" y="208" width="150" height="54" rx="14" fill="#ffffff" stroke="#d8d5f2" />
                    <text x="425" y="232" textAnchor="middle" fill="#211b4e" fontWeight="600">auth.test.ts</text>
                    <text x="425" y="251" textAnchor="middle" fill="#635e85" fontSize="11">covers auth</text>
                  </g>
                </g>
              </svg>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-[#eceafc] pt-4 text-[12px]" style={{ color: "var(--mut)" }}>
                <span className="rounded-lg bg-[#f4f4fd] px-2.5 py-1.5 font-medium">12 dependents</span>
                <span className="rounded-lg bg-[#f4f4fd] px-2.5 py-1.5 font-medium">1 past failure on this file</span>
                <span className="rounded-lg bg-[#f4f4fd] px-2.5 py-1.5 font-medium">3 contracts touched</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="wrap py-16">
        <div className="grid md:grid-cols-[1fr_1.25fr_1fr] gap-10 items-center">
          <div className="space-y-3">
            <h3 className="text-lg mb-4">Without a shared map</h3>
            <div className="chip">Tribal knowledge</div>
            <div className="chip">Outdated diagrams</div>
            <div className="chip">Guesswork in review</div>
            <div className="chip">Repeat incidents</div>
          </div>
          <div className="rv">
            <div className="rounded-3xl border border-[#d8d5f2] bg-white p-6 shadow-[0_24px_60px_-32px_rgba(52,40,160,0.28)]">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold" style={{ color: "var(--ind)" }}>Pre-write check</span>
                <span className="rounded-full border border-[#eceafc] bg-[#f7f6ff] px-2.5 py-1 text-[11px] font-medium" style={{ color: "var(--mut)" }}>before you merge</span>
              </div>
              <p className="mt-4 font-mono text-[12.5px] leading-relaxed" style={{ color: "var(--ink)" }}>
                rename <span className="line-through opacity-60">total</span> → total_cents
              </p>
              <div className="mt-4 space-y-2 text-[13px]" style={{ color: "var(--mut)" }}>
                <p><span className="font-mono font-semibold" style={{ color: "var(--ink)" }}>checkout/summary.ts:42</span> reads the old field</p>
                <p><span className="font-mono font-semibold" style={{ color: "var(--ink)" }}>orders-api</span> owns the new name</p>
              </div>
              <div className="mt-5">
                <div className="flex items-center justify-between text-[12px] font-semibold">
                  <span style={{ color: "var(--ink)" }}>Fit 62</span>
                  <span style={{ color: "var(--mut)" }}>2 files to fix first</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#eceafc]">
                  <div className="h-full w-[62%] rounded-full" style={{ background: "var(--ind)" }} />
                </div>
              </div>
              <p className="mt-4 border-t border-[#eceafc] pt-3 text-[12px]" style={{ color: "var(--mut)" }}>
                Napier shows this before the merge — not in the incident channel after.
              </p>
            </div>
          </div>
          <div>
            <h3 className="text-lg mb-4" style={{ color: "var(--ind)" }}>With Napier</h3>
            <div className="out"><i>✓</i>Visible blast radius</div>
            <div className="out"><i>✓</i>Current architecture</div>
            <div className="out"><i>✓</i>Focused reviews</div>
            <div className="out"><i>✓</i>Lessons that carry forward</div>
          </div>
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
    </div>
  );
}

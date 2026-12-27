import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Napier" },
      {
        name: "description",
        content:
          "Napier maps your codebase so you can see what a change affects before it ships.",
      },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap",
      },
    ],
  }),
  component: Landing,
});

const CSS = `
:root{
  --bg:#f7f6f3;
  --paper:#f7f6f3;
  --ink:#1c1c1a;
  --muted:#66655f;
  --line:#ddddd8;
  --soft:#efeeea;
  --accent:#2f5e4e;
}
html{scroll-behavior:smooth;scroll-padding-top:88px}
body{margin:0;background:var(--bg);color:var(--ink);font-family:'Inter',system-ui,-apple-system,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
.np{background:var(--bg);color:var(--ink)}
.np *,.np *::before,.np *::after{box-sizing:border-box}
.np h1,.np h2,.np h3,.np p{margin:0}
.np a{color:inherit;text-decoration:none}
.np .wrap{max-width:1120px;margin:0 auto;padding:0 24px}
.np .serif{font-family:'Instrument Serif',Georgia,serif;font-weight:400;letter-spacing:-0.03em;line-height:1.06}
.np .label{font-size:12px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--muted)}
.np .muted{color:var(--muted)}
.np nav{position:sticky;top:0;z-index:20;background:rgba(247,246,243,0.92);backdrop-filter:blur(10px);border-bottom:1px solid rgba(28,28,26,0.06)}
.np .nav-inner{max-width:1120px;margin:0 auto;padding:0 24px;height:72px;display:flex;align-items:center;justify-content:space-between;gap:24px}
.np .brand{font-size:18px;font-weight:600;letter-spacing:-0.02em;color:var(--ink)}
.np .nav-links{display:none;gap:28px;align-items:center}
.np .nav-links a{font-size:14px;color:var(--muted);transition:color .2s}
.np .nav-links a:hover{color:var(--ink)}
.np .nav-actions{display:flex;align-items:center;gap:16px}
.np .btn-ghost{font-size:14px;color:var(--muted);padding:10px 0;transition:color .2s}
.np .btn-ghost:hover{color:var(--ink)}
.np .btn-solid{font-size:14px;font-weight:500;color:#f7f6f3;background:var(--ink);padding:10px 18px;border-radius:6px;transition:background .2s}
.np .btn-solid:hover{background:#3a3a36}
@media(min-width:860px){.np .nav-links{display:flex}}
@media(max-width:640px){.np .btn-ghost{display:none}}

.np .hero{padding:88px 0 72px;border-bottom:1px solid var(--line)}
.np .hero-grid{display:grid;gap:48px;align-items:end}
@media(min-width:960px){.np .hero-grid{grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:64px}}
.np .hero h1{font-size:clamp(44px,7vw,88px);max-width:760px}
.np .hero h1 em{font-style:italic;color:#4f5f58}
.np .hero-copy{margin-top:28px;font-size:18px;line-height:1.75;color:var(--muted);max-width:560px}
.np .hero-actions{margin-top:36px;display:flex;align-items:center;gap:24px;flex-wrap:wrap}
.np .link-arrow{font-size:15px;color:var(--ink);border-bottom:1px solid #b8b8b1;padding-bottom:2px;transition:border-color .2s}
.np .link-arrow:hover{border-color:var(--ink)}
.np .hero-note{font-size:14px;color:var(--muted)}
.np .map{width:100%;height:auto;display:block}
.np .map-wrap{padding:24px 0 0}
@media(min-width:960px){.np .map-wrap{padding:0}}
.np .map-caption{margin-top:16px;font-size:13px;color:#7a7973}

.np .section{padding:88px 0;border-bottom:1px solid var(--line)}
.np .section-head{display:grid;gap:20px;margin-bottom:56px}
@media(min-width:860px){.np .section-head{grid-template-columns:minmax(0,420px) minmax(0,420px);justify-content:space-between;align-items:end;gap:40px}}
.np .section-head h2{font-size:clamp(36px,5vw,60px)}
.np .section-head p{font-size:17px;line-height:1.8;color:var(--muted);max-width:420px}
.np .approach-list{display:grid}
@media(min-width:760px){.np .approach-list{grid-template-columns:1fr 1fr}}
.np .approach-item{padding:28px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:44px minmax(0,1fr);gap:16px;align-items:start}
@media(min-width:760px){.np .approach-item:nth-child(odd){padding-right:40px;border-right:1px solid var(--line)}
.np .approach-item:nth-child(even){padding-left:40px}
.np .approach-item:nth-child(1),.np .approach-item:nth-child(2){padding-top:0;border-top:0}}
.np .num{font-size:13px;color:#7a7973;font-variant-numeric:tabular-nums;padding-top:3px}
.np .approach-item h3{font-size:20px;font-weight:500;letter-spacing:-0.01em;margin-bottom:10px;color:var(--ink)}
.np .approach-item p{font-size:15px;line-height:1.8;color:var(--muted);max-width:420px}

.np .teams-grid{display:grid;gap:48px}
@media(min-width:960px){.np .teams-grid{grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:72px;align-items:start}}
.np .tabs{display:flex;flex-direction:column}
.np .tab{appearance:none;background:none;border:0;border-top:1px solid var(--line);padding:20px 0;text-align:left;cursor:pointer;display:grid;grid-template-columns:36px minmax(0,1fr);gap:12px;align-items:start}
.np .tab:last-child{border-bottom:1px solid var(--line)}
.np .tab-num{font-size:13px;color:#8a8983;padding-top:4px;font-variant-numeric:tabular-nums}
.np .tab b{display:block;font-size:17px;font-weight:500;color:#7a7973;letter-spacing:-0.01em;transition:color .2s}
.np .tab small{display:block;margin-top:6px;font-size:14px;line-height:1.6;color:#8a8983}
.np .tab[aria-pressed=true] b{color:var(--ink)}
.np .tab[aria-pressed=true] .tab-num{color:var(--ink)}
.np .panel{padding-top:8px}
.np .panel h3{font-size:clamp(28px,4vw,40px);margin-bottom:20px}
.np .panel p{font-size:17px;line-height:1.85;color:var(--muted);max-width:560px}
.np .panel-index{margin-top:40px;font-size:13px;color:#8a8983;font-variant-numeric:tabular-nums}

.np .compare{margin-top:72px;padding-top:48px;border-top:1px solid var(--line);display:grid;gap:40px}
@media(min-width:860px){.np .compare{grid-template-columns:1fr 1fr;gap:64px}}
.np .compare h3{font-size:14px;font-weight:500;color:var(--ink);margin-bottom:20px}
.np .compare ul{list-style:none;margin:0;padding:0}
.np .compare li{font-size:15px;line-height:1.7;color:var(--muted);padding:14px 0;border-top:1px solid #e6e6e1}
.np .compare .with li{color:#3f3f3b}

.np .questions{margin-top:72px;padding-top:48px;border-top:1px solid var(--line);display:grid;gap:40px}
@media(min-width:860px){.np .questions{grid-template-columns:minmax(0,420px) minmax(0,1fr);gap:72px}}
.np .questions h3{font-size:clamp(28px,4vw,40px)}
.np .q-list{display:flex;flex-direction:column}
.np .q{padding:24px 0;border-top:1px solid var(--line)}
.np .q:last-child{border-bottom:1px solid var(--line)}
.np .q h4{font-size:18px;font-weight:500;letter-spacing:-0.01em;margin-bottom:8px;color:var(--ink)}
.np .q p{font-size:15px;line-height:1.8;color:var(--muted);max-width:520px}

.np .closing{padding:88px 0;border-bottom:1px solid var(--line)}
.np .stage{display:grid}
.np .slide{grid-area:1/1;transition:opacity .45s ease,visibility .45s ease}
.np .slide.off{opacity:0;visibility:hidden}
.np .slide .label{margin-bottom:24px;display:block}
.np .slide h2{font-size:clamp(36px,5.5vw,72px);max-width:860px;margin-bottom:28px}
.np .slide p{font-size:18px;line-height:1.85;color:var(--muted);max-width:680px}
.np .slide-controls{margin-top:36px;display:flex;align-items:center;gap:20px}
.np .text-btn{appearance:none;background:none;border:0;padding:0;font:inherit;font-size:15px;color:var(--ink);border-bottom:1px solid #b8b8b1;padding-bottom:2px;cursor:pointer}
.np .text-btn:hover{border-color:var(--ink)}
.np .slide-count{font-size:13px;color:#8a8983;font-variant-numeric:tabular-nums}

.np footer{padding:32px 0}
.np .foot{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:14px;color:var(--muted)}
.js .np .rv{opacity:0;transform:translateY(16px);transition:opacity .7s ease,transform .7s ease}
.js .np .rv.in{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){.np *,.np *::before,.np *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

function Landing() {
  useEffect(() => {
    document.documentElement.classList.add("js");
    const $ = (id: string) => document.getElementById(id);

    const io = new IntersectionObserver(
      (es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }),
      { threshold: 0.08 },
    );
    document.querySelectorAll(".rv").forEach((e) => io.observe(e));

    const info: [string, string][] = [
      ["Nothing learned is lost", "Code, reviews, and incidents stay in one place. Lessons from past failures remain available when the next change happens."],
      ["Every connection is visible", "Services, contracts, and owners are mapped across repositories. You do not have to reconstruct the system from memory."],
      ["Problems are found earlier", "Each change is checked against the mapped system before it merges, while fixes are still small."],
    ];
    const tabs = Array.from($("tabs")?.children ?? []) as HTMLElement[];
    let cur = 0;
    let auto: ReturnType<typeof setInterval> | undefined;
    function pick(i: number) {
      cur = i;
      tabs.forEach((t, n) => t.setAttribute("aria-pressed", String(n === i)));
      const dh = $("dh");
      const dp = $("dp");
      const di = $("di");
      if (dh) dh.textContent = info[i][0];
      if (dp) dp.textContent = info[i][1];
      if (di) di.textContent = `0${i + 1} / 03`;
    }
    function cycle() {
      clearInterval(auto);
      auto = setInterval(() => pick((cur + 1) % 3), 4000);
    }
    tabs.forEach((t, i) => { t.onclick = () => { pick(i); cycle(); }; });
    cycle();

    let elapsed = 0;
    let last: number | null = null;
    let seen = false;
    let done = false;
    const s1 = $("s1");
    const s2 = $("s2");
    const stage = $("stage");
    function show(second: boolean) {
      done = true;
      s1?.classList.toggle("off", second);
      s2?.classList.toggle("off", !second);
      const sc = $("slide-count");
      if (sc) sc.textContent = second ? "02 / 02" : "01 / 02";
    }
    const io2 = new IntersectionObserver((e) => { seen = e[0].isIntersecting; }, { threshold: 0.4 });
    if (stage) io2.observe(stage);
    let raf = 0;
    function tick(t: number) {
      if (seen && !done && last !== null) elapsed += Math.min(t - last, 100);
      last = t;
      if (!done && elapsed >= 15000) show(true);
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    $("next")?.addEventListener("click", () => show(true));
    $("back")?.addEventListener("click", () => show(false));

    return () => { io.disconnect(); io2.disconnect(); clearInterval(auto); cancelAnimationFrame(raf); };
  }, []);

  return (
    <div className="np">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      <nav>
        <div className="nav-inner">
          <a href="#top" className="brand">Napier</a>
          <div className="nav-links">
            <a href="#approach">Product</a>
            <a href="#teams">Solutions</a>
            <a href="#why">Membership</a>
          </div>
          <div className="nav-actions">
            <a href="/graph" className="btn-ghost">Log in</a>
            <a href="/graph" className="btn-solid">Start for free</a>
          </div>
        </div>
      </nav>

      <header id="top" className="hero">
        <div className="wrap hero-grid">
          <div className="rv">
            <p className="label" style={{ marginBottom: 24 }}>Software intelligence</p>
            <h1 className="serif">Know what a change <em>will affect.</em></h1>
            <p className="hero-copy">
              Napier reads your repositories and maps how services, files, and teams connect.
              Before a change ships, you can see what it touches.
            </p>
            <div className="hero-actions">
              <a href="#approach" className="link-arrow">See how it works</a>
              <span className="hero-note">Connect GitHub to start.</span>
            </div>
          </div>

          <div className="rv map-wrap">
            <svg viewBox="0 0 560 420" className="map" role="img" aria-label="A map showing services connected to auth-service">
              <g stroke="#cfcfca" strokeWidth="1" fill="none">
                <line x1="280" y1="200" x2="120" y2="96" />
                <line x1="280" y1="200" x2="452" y2="92" />
                <line x1="280" y1="200" x2="96" y2="300" />
                <line x1="280" y1="200" x2="456" y2="306" />
                <line x1="280" y1="200" x2="280" y2="356" />
                <line x1="120" y1="96" x2="452" y2="92" />
                <line x1="96" y1="300" x2="280" y2="356" />
              </g>
              <g fontFamily="Inter, system-ui, sans-serif" fontSize="13" fontWeight="500">
                <g>
                  <rect x="214" y="176" width="132" height="48" rx="6" fill="#1c1c1a" />
                  <text x="280" y="205" textAnchor="middle" fill="#f7f6f3">auth-service</text>
                </g>
                <g fill="#f7f6f3" stroke="#d8d8d2">
                  <rect x="64" y="72" width="112" height="44" rx="6" />
                  <rect x="396" y="68" width="112" height="44" rx="6" />
                  <rect x="40" y="278" width="112" height="44" rx="6" />
                  <rect x="400" y="284" width="112" height="44" rx="6" />
                  <rect x="224" y="334" width="112" height="44" rx="6" />
                </g>
                <g fill="#3f3f3b">
                  <text x="120" y="99" textAnchor="middle">web-app</text>
                  <text x="452" y="95" textAnchor="middle">billing-api</text>
                  <text x="96" y="305" textAnchor="middle">database</text>
                  <text x="456" y="311" textAnchor="middle">mobile-api</text>
                  <text x="280" y="361" textAnchor="middle">workers</text>
                </g>
              </g>
            </svg>
            <p className="map-caption">A change in one service can affect others.</p>
          </div>
        </div>
      </header>

      <section id="approach" className="section">
        <div className="wrap">
          <div className="section-head rv">
            <div>
              <p className="label" style={{ marginBottom: 20 }}>Our approach</p>
              <h2 className="serif">From repository to release.</h2>
            </div>
            <p>Napier keeps a current map of your code and its history, so decisions are based on the system as it is.</p>
          </div>

          <div className="approach-list rv">
            <article className="approach-item">
              <span className="num">01</span>
              <div>
                <h3>Map the system</h3>
                <p>Napier reads your repositories and records how services, contracts, and teams connect.</p>
              </div>
            </article>
            <article className="approach-item">
              <span className="num">02</span>
              <div>
                <h3>Keep failure history</h3>
                <p>Past incidents stay linked to the code that caused them, including the cause and the fix.</p>
              </div>
            </article>
            <article className="approach-item">
              <span className="num">03</span>
              <div>
                <h3>Check before coding</h3>
                <p>Before work starts, you can see what a change would touch and where risk already exists.</p>
              </div>
            </article>
            <article className="approach-item">
              <span className="num">04</span>
              <div>
                <h3>Work with your tools</h3>
                <p>Napier adds context in GitHub and in coding agents such as Claude Code, Cursor, and Codex.</p>
              </div>
            </article>
            <article className="approach-item">
              <span className="num">05</span>
              <div>
                <h3>Find problems before merge</h3>
                <p>When a change looks risky, Napier points to the cause and the likely fix before it ships.</p>
              </div>
            </article>
            <article className="approach-item">
              <span className="num">06</span>
              <div>
                <h3>Keep your data</h3>
                <p>Your code knowledge stays in your account. You can review it, delete it, or export it.</p>
              </div>
            </article>
          </div>
        </div>
      </section>
      <section id="teams" className="section">
        <div className="wrap">
          <div className="section-head rv">
            <div>
              <p className="label" style={{ marginBottom: 20 }}>Built for engineering teams</p>
              <h2 className="serif">One map for the whole codebase.</h2>
            </div>
            <p>For teams working across many repositories, where a small change can affect more than one service.</p>
          </div>

          <div className="teams-grid rv">
            <div className="tabs" id="tabs">
              <button className="tab" aria-pressed="true">
                <span className="tab-num">01</span>
                <span><b>System memory</b><small>Repositories, pull requests, and incidents</small></span>
              </button>
              <button className="tab" aria-pressed="false">
                <span className="tab-num">02</span>
                <span><b>Connection map</b><small>Services, contracts, and owners</small></span>
              </button>
              <button className="tab" aria-pressed="false">
                <span className="tab-num">03</span>
                <span><b>Change checks</b><small>Impact before merge</small></span>
              </button>
            </div>

            <div className="panel" aria-live="polite">
              <p className="label" style={{ marginBottom: 20 }}>How it helps</p>
              <h3 id="dh" className="serif">Nothing learned is lost</h3>
              <p id="dp">Code, reviews, and incidents stay in one place. Lessons from past failures remain available when the next change happens.</p>
              <p id="di" className="panel-index">01 / 03</p>
            </div>
          </div>

          <div className="compare rv">
            <div>
              <h3>Without a shared map</h3>
              <ul>
                <li>Knowledge stays with a few people</li>
                <li>Diagrams fall out of date</li>
                <li>Reviews rely on guesswork</li>
                <li>The same failures repeat</li>
              </ul>
            </div>
            <div className="with">
              <h3>With Napier</h3>
              <ul>
                <li>Impact is visible before a change merges</li>
                <li>The system map stays current</li>
                <li>Reviews focus on real dependencies</li>
                <li>Past fixes are easy to find</li>
              </ul>
            </div>
          </div>

          <div className="questions rv">
            <div>
              <p className="label" style={{ marginBottom: 20 }}>Common questions</p>
              <h3 className="serif">Questions teams ask before a merge.</h3>
            </div>
            <div className="q-list">
              <div className="q">
                <h4>Who depends on this?</h4>
                <p>See the downstream services and contracts affected by a change.</p>
              </div>
              <div className="q">
                <h4>Has this failed before?</h4>
                <p>See past incidents and fixes next to the code involved.</p>
              </div>
              <div className="q">
                <h4>Is someone already working on it?</h4>
                <p>See overlapping work before two changes conflict.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="why" className="closing">
        <div className="wrap">
          <div className="stage rv" id="stage">
            <div className="slide" id="s1">
              <span className="label">Why Napier</span>
              <h2 className="serif">See the connections in your code.</h2>
              <p>
                Napier shows dependencies, shared contracts, and past failures that are easy to miss in manual review.
                It checks a change against the whole system before it ships.
              </p>
              <div className="slide-controls">
                <button className="text-btn" id="next" aria-label="Next message">Next</button>
                <span id="slide-count" className="slide-count">01 / 02</span>
              </div>
            </div>
            <div className="slide off" id="s2" aria-live="polite">
              <span className="label">Why Napier</span>
              <h2 className="serif">Built from your code, not guesses.</h2>
              <p>
                The map comes from your repositories and history. Every person and every coding agent sees the same view,
                and it stays current as the code changes.
              </p>
              <div className="slide-controls">
                <button className="text-btn" id="back" aria-label="Previous message">Back</button>
                <span className="slide-count">02 / 02</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer>
        <div className="wrap foot">
          <span>Napier</span>
          <span>Software intelligence</span>
        </div>
      </footer>
    </div>
  );
}

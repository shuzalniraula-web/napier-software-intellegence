import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Napier" },
      { name: "description", content: "Napier maps your codebase so you can see what a change affects before it ships." },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap" },
    ],
  }),
  component: Landing,
});

const SECTIONS = [
  { id: "top", label: "Start" },
  { id: "map", label: "The map" },
  { id: "teams", label: "For teams" },
  { id: "trust", label: "Trust" },
] as const;

const CSS = `
:root{--bg:#f7f6f3;--ink:#1c1c1a;--muted:#66655f;--line:#ddddd8;--soft:#efeeea}
html,body{margin:0;background:var(--bg);color:var(--ink);font-family:'Inter',system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
.np{background:var(--bg);color:var(--ink)}
.np h1,.np h2,.np p{margin:0}
.np a{color:inherit;text-decoration:none}
.np .serif{font-family:'Instrument Serif',Georgia,serif;font-weight:400;letter-spacing:-0.03em;line-height:1.06}
.np .label{font-size:12px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--muted)}
.np .muted{color:var(--muted)}
.np .topbar{position:fixed;top:0;left:0;right:0;z-index:30;background:rgba(247,246,243,0.9);backdrop-filter:blur(10px);border-bottom:1px solid rgba(28,28,26,0.06)}
.np .nav-inner{max-width:1200px;margin:0 auto;padding:0 24px;height:72px;display:flex;align-items:center;justify-content:space-between;gap:24px}
.np .brand{font-size:18px;font-weight:600;letter-spacing:-0.02em}
.np .nav-links{display:none;gap:28px;align-items:center}
.np .nav-links a{font-size:14px;color:var(--muted)}
.np .nav-links a:hover{color:var(--ink)}
.np .nav-actions{display:flex;align-items:center;gap:16px}
.np .btn-ghost{font-size:14px;color:var(--muted);padding:10px 0}
.np .btn-ghost:hover{color:var(--ink)}
.np .btn-solid{font-size:14px;font-weight:500;color:#f7f6f3;background:var(--ink);padding:10px 18px;border-radius:6px}
.np .btn-solid:hover{background:#3a3a36}
@media(min-width:860px){.np .nav-links{display:flex}}
@media(max-width:640px){.np .btn-ghost{display:none}}

.np .snap{height:100svh;overflow-y:auto;scroll-snap-type:y mandatory;scroll-behavior:smooth;scrollbar-width:none;-ms-overflow-style:none}
.np .snap::-webkit-scrollbar{display:none}
.np .snap:focus{outline:none}
.np .snap:focus-visible{outline:2px solid #1c1c1a;outline-offset:-2px}
.np .frame{min-height:100svh;scroll-snap-align:start;scroll-snap-stop:always;display:grid;place-items:center;padding:96px 24px 48px}
.np .inner{width:100%;max-width:1120px;margin:0 auto}
.np .hero-grid{display:grid;gap:40px;align-items:end}
@media(min-width:960px){.np .hero-grid{grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:64px}}
.np h1{font-size:clamp(44px,7vw,92px);max-width:820px}
.np h1 em{font-style:italic;color:#4f5f58}
.np h2{font-size:clamp(36px,5.5vw,72px);max-width:860px}
.np .lead{margin-top:28px;font-size:18px;line-height:1.8;color:var(--muted);max-width:560px}
.np .sub{margin-top:24px;font-size:17px;line-height:1.85;color:var(--muted);max-width:560px}
.np .note{margin-top:36px;font-size:14px;color:#7a7973}
.np .map{width:100%;height:auto;display:block;max-width:560px;margin-left:auto}
.np .map-caption{margin-top:16px;font-size:13px;color:#7a7973;text-align:right}
@media(max-width:959px){.np .map{max-width:100%;margin-left:0}.np .map-caption{text-align:left}}

.np .split{display:grid;gap:40px;align-items:start}
@media(min-width:900px){.np .split{grid-template-columns:minmax(0,420px) minmax(0,1fr);gap:80px}}
.np .points{border-top:1px solid var(--line)}
.np .point{display:grid;grid-template-columns:44px minmax(0,1fr);gap:16px;padding:24px 0;border-bottom:1px solid var(--line)}
.np .num{font-size:13px;color:#7a7973;font-variant-numeric:tabular-nums;padding-top:3px}
.np .point h3{font-size:20px;font-weight:500;letter-spacing:-0.01em;margin:0 0 8px;color:var(--ink)}
.np .point p{font-size:15px;line-height:1.8;color:var(--muted);max-width:520px;margin:0}

.np .dots{position:fixed;right:20px;top:50%;transform:translateY(-50%);z-index:40;display:flex;flex-direction:column;gap:14px}
.np .dot{width:6px;height:6px;border-radius:50%;background:#cfcfca;border:0;padding:0;cursor:pointer;transition:transform .2s,background .2s}
.np .dot:hover{transform:scale(1.4)}
.np .dot.active{background:var(--ink);transform:scale(1.25)}
@media(max-width:700px){.np .dots{right:10px;gap:12px}}

.np .actions{margin-top:36px;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.js .np .rv{opacity:0;transform:translateY(12px);transition:opacity .4s ease-out,transform .4s ease-out}
.js .np .rv.in{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){
  .np .snap{scroll-behavior:auto}
  .js .np .rv{opacity:1;transform:none;transition:none}
  .np *{transition:none!important;animation:none!important}
}
`;

function Landing() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    document.documentElement.classList.add("js");
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) e.target.classList.add("in");
        });
      },
      { threshold: 0.6 },
    );
    document.querySelectorAll(".rv").forEach((el) => io.observe(el));

    const frames = Array.from(document.querySelectorAll<HTMLElement>("[data-frame]"));
    const io2 = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            const idx = Number((e.target as HTMLElement).dataset.frame || 0);
            setActive(idx);
          }
        });
      },
      { threshold: 0.55 },
    );
    frames.forEach((f) => io2.observe(f));

    return () => { io.disconnect(); io2.disconnect(); };
  }, []);

  const go = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="np">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      <div className="topbar">
        <div className="nav-inner">
          <a href="#top" className="brand" onClick={(e) => { e.preventDefault(); go("top"); }}>Napier</a>
          <div className="nav-links">
            <a href="#map" onClick={(e) => { e.preventDefault(); go("map"); }}>Product</a>
            <a href="#teams" onClick={(e) => { e.preventDefault(); go("teams"); }}>Solutions</a>
            <a href="#trust" onClick={(e) => { e.preventDefault(); go("trust"); }}>Membership</a>
          </div>
          <div className="nav-actions">
            <a href="/graph" className="btn-ghost">Log in</a>
            <a href="/graph" className="btn-solid">Start for free</a>
          </div>
        </div>
      </div>

      <div className="dots" aria-label="Section progress">
        {SECTIONS.map((s, i) => (
          <button
            key={s.id}
            className={`dot ${active === i ? "active" : ""}`}
            aria-label={s.label}
            aria-current={active === i ? "true" : undefined}
            onClick={() => go(s.id)}
          />
        ))}
      </div>

      <main className="snap" id="snap" tabIndex={0} aria-label="Page sections">
        <section className="frame" id="top" data-frame="0">
          <div className="inner hero-grid">
            <div className="rv">
              <p className="label" style={{ marginBottom: 24 }}>Software intelligence</p>
              <h1 className="serif">Know what a change <em>will affect.</em></h1>
              <p className="lead">
                Napier maps how your services, files, and teams connect. Before a change ships, you can see what it touches.
              </p>
              <p className="note">Connect GitHub to start.</p>
            </div>
            <div className="rv">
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
                  <g><rect x="214" y="176" width="132" height="48" rx="6" fill="#1c1c1a" /><text x="280" y="205" textAnchor="middle" fill="#f7f6f3">auth-service</text></g>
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
        </section>

        <section className="frame" id="map" data-frame="1">
          <div className="inner split">
            <div className="rv">
              <p className="label" style={{ marginBottom: 20 }}>The map</p>
              <h2 className="serif">One map for the whole codebase.</h2>
              <p className="sub">Napier keeps a current record of your repositories, connections, and past failures.</p>
            </div>
            <div className="points rv">
              <div className="point">
                <span className="num">01</span>
                <div><h3>Map the system</h3><p>Services, contracts, and owners, read from your repositories.</p></div>
              </div>
              <div className="point">
                <span className="num">02</span>
                <div><h3>Keep failure history</h3><p>Incidents stay linked to the code that caused them.</p></div>
              </div>
              <div className="point">
                <span className="num">03</span>
                <div><h3>Check before merge</h3><p>See what a change touches before it ships.</p></div>
              </div>
            </div>
          </div>
        </section>

        <section className="frame" id="teams" data-frame="2">
          <div className="inner split">
            <div className="rv">
              <p className="label" style={{ marginBottom: 20 }}>For teams</p>
              <h2 className="serif">Questions before a merge.</h2>
              <p className="sub">For teams working across many repositories, where one change can affect more than one service.</p>
            </div>
            <div className="points rv">
              <div className="point">
                <span className="num">A</span>
                <div><h3>Who depends on this?</h3><p>See the downstream services and contracts affected by a change.</p></div>
              </div>
              <div className="point">
                <span className="num">B</span>
                <div><h3>Has this failed before?</h3><p>See past incidents and fixes next to the code involved.</p></div>
              </div>
              <div className="point">
                <span className="num">C</span>
                <div><h3>Is someone already working on it?</h3><p>See overlapping work before two changes conflict.</p></div>
              </div>
            </div>
          </div>
        </section>

        <section className="frame" id="trust" data-frame="3">
          <div className="inner rv">
            <p className="label" style={{ marginBottom: 20 }}>Built from your code</p>
            <h2 className="serif">The map comes from your code, not guesses.</h2>
            <p className="sub">Every person and every coding agent sees the same view. It stays current as the code changes.</p>
            <div className="actions">
              <a href="/graph" className="btn-solid">Start for free</a>
              <a href="/graph" className="btn-ghost">Log in</a>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

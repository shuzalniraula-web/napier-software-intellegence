import { readFileSync, writeFileSync } from "node:fs";
const path = "src/styles.css";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const css = `

/* ---- Cinematic front: dark canvas, green light, quiet glass, kinetic reveals ---- */
@utility nykst-hero {
  position: relative;
  isolation: isolate;
}

@utility nykst-glow {
  position: absolute;
  z-index: -1;
  pointer-events: none;
  border-radius: 9999px;
  filter: blur(72px);
  will-change: transform, opacity;
  animation: nykst-float 14s ease-in-out infinite alternate;
}

@utility nykst-glow-a {
  top: -6rem;
  left: 12%;
  width: 28rem;
  height: 20rem;
  background: color-mix(in oklab, var(--primary) 16%, transparent);
}

@utility nykst-glow-b {
  right: 6%;
  bottom: 4rem;
  width: 24rem;
  height: 18rem;
  background: color-mix(in oklab, var(--primary-glow) 10%, transparent);
  animation-delay: -7s;
}

@keyframes nykst-float {
  from { transform: translate3d(0, 0, 0) scale(1); opacity: 0.65; }
  to { transform: translate3d(2rem, -1.5rem, 0) scale(1.12); opacity: 1; }
}

@utility nykst-mark {
  position: absolute;
  z-index: -1;
  pointer-events: none;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  letter-spacing: 0.12em;
  color: color-mix(in oklab, var(--primary) 28%, transparent);
  will-change: transform, opacity;
  animation: nykst-mark-float calc(9s + (var(--i) * 1.3s)) ease-in-out infinite alternate;
  animation-delay: calc(var(--i) * -1.1s);
}

@keyframes nykst-mark-float {
  from { transform: translate3d(0, 0, 0) rotate(-3deg); opacity: 0.22; }
  to { transform: translate3d(0, -14px, 0) rotate(3deg); opacity: 0.7; }
}

.nykst-mark:nth-of-type(1) { top: 22%; left: 6%; }
.nykst-mark:nth-of-type(2) { top: 14%; right: 10%; }
.nykst-mark:nth-of-type(3) { top: 46%; left: 3%; }
.nykst-mark:nth-of-type(4) { top: 56%; right: 4%; }
.nykst-mark:nth-of-type(5) { top: 30%; right: 18%; }
.nykst-mark:nth-of-type(6) { top: 64%; left: 12%; }
.nykst-mark:nth-of-type(7) { top: 8%; left: 28%; }
.nykst-mark:nth-of-type(8) { top: 74%; right: 22%; }

@utility nykst-glass {
  border: 1px solid color-mix(in oklab, var(--primary) 18%, var(--border));
  background: color-mix(in oklab, var(--card) 82%, transparent);
  backdrop-filter: blur(18px);
  box-shadow: 0 18px 60px -32px rgb(0 0 0 / 0.8), inset 0 1px 0 0 rgb(255 255 255 / 0.04);
  border-radius: 1rem;
  padding: 1rem;
}

@utility nykst-step {
  transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms cubic-bezier(0.16, 1, 0.3, 1);
  will-change: transform;
}
.nykst-step:hover {
  transform: translate3d(0, -3px, 0);
  border-color: color-mix(in oklab, var(--primary) 42%, var(--border));
}

.nykst-reveal {
  opacity: 0;
  transform: translate3d(0, 18px, 0);
  will-change: transform, opacity;
  transition: opacity 420ms cubic-bezier(0.16, 1, 0.3, 1), transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
}
.nykst-reveal.nykst-revealed {
  opacity: 1;
  transform: translate3d(0, 0, 0);
}
`;
if (!text.includes("nykst-glow-a")) text += css;
writeFileSync(path, text);
console.log("css appended");
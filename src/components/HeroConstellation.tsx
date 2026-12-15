/**
 * The team hero's system map — Napier's own visual language, drawn properly.
 *
 * A labelled company core with named services around it: hairline spokes,
 * quiet name plates, two connections carrying a live flow. This is the same
 * grammar as the product graph (core + satellites + plates), given its own
 * space below the headline so diagram and words never share a pixel.
 * Decorative but meaningful: edges draw in on arrival, nodes breathe.
 */

type Satellite = {
  x: number;
  y: number;
  r: number;
  tone: string;
  label: string;
  labelAbove: boolean;
};

const CYAN = "#22d3ee";
const GLOW = "#67e8f9";
const PAPER = "#e2e8f0";
const GREEN = "#22c55e";

const HUB = { x: 320, y: 196 };

/** Six services on an ellipse around the core — deterministic, like the graph. */
const SATELLITES: Satellite[] = [
  { x: 320, y: 74, r: 5, tone: GLOW, label: "billing", labelAbove: true },
  { x: 508, y: 136, r: 5, tone: PAPER, label: "auth service", labelAbove: true },
  { x: 508, y: 256, r: 5, tone: PAPER, label: "api gateway", labelAbove: false },
  { x: 320, y: 318, r: 5, tone: GREEN, label: "mobile app", labelAbove: false },
  { x: 132, y: 256, r: 5, tone: GLOW, label: "data pipeline", labelAbove: false },
  { x: 132, y: 136, r: 5, tone: PAPER, label: "notifications", labelAbove: true },
];

/** Spokes that carry live flow instead of a plain hairline. */
const FLOW_TARGETS = new Set(["billing", "data pipeline"]);

function LabelPlate({ sat }: { sat: Satellite }) {
  const plateW = 118;
  const plateH = 24;
  const plateX = sat.x - plateW / 2;
  const plateY = sat.labelAbove ? sat.y - sat.r - plateH - 8 : sat.y + sat.r + 8;
  return (
    <g>
      <rect
        x={plateX}
        y={plateY}
        width={plateW}
        height={plateH}
        rx={7}
        fill="rgba(255,255,255,0.04)"
        stroke="rgba(255,255,255,0.1)"
      />
      <text
        x={sat.x}
        y={plateY + plateH / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fill="#cbd5e1"
        fontSize={11}
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      >
        {sat.label}
      </text>
    </g>
  );
}

export function HeroConstellation() {
  return (
    <svg
      viewBox="0 0 640 400"
      className="h-auto w-full"
      fill="none"
      role="img"
      aria-label="Napier system map: every service connected to one company core"
    >
      {/* faint orbit the services sit on */}
      <ellipse
        cx={HUB.x}
        cy={HUB.y}
        rx={215}
        ry={122}
        stroke="rgba(103,232,249,0.12)"
        strokeWidth={1}
        className="edge-flow"
        opacity={0.6}
      />

      {/* spokes: draw themselves in; two carry the live flow */}
      {SATELLITES.map((sat, i) => {
        const flow = FLOW_TARGETS.has(sat.label);
        return (
          <line
            key={`s${i}`}
            x1={HUB.x}
            y1={HUB.y}
            x2={sat.x}
            y2={sat.y}
            pathLength={flow ? undefined : 1}
            stroke={flow ? "rgba(103,232,249,0.5)" : "rgba(226,232,240,0.18)"}
            strokeWidth={1}
            className={flow ? "edge-flow" : "hero-edge-draw"}
            style={{ animationDelay: `${200 + i * 110}ms` }}
          />
        );
      })}

      {/* satellites bloom in with their plates, then breathe */}
      {SATELLITES.map((sat, i) => (
        <g
          key={`n${i}`}
          className="animate-node-in"
          style={{
            animationDelay: `${300 + i * 110}ms`,
            animationDuration: "540ms",
            transformBox: "fill-box",
            transformOrigin: "center",
          }}
        >
          <circle cx={sat.x} cy={sat.y} r={sat.r * 2.6} fill={sat.tone} opacity={0.1} />
          <circle
            cx={sat.x}
            cy={sat.y}
            r={sat.r}
            fill={sat.tone}
            className="nykst-node-pulse"
            style={{ animationDelay: `${i * 340}ms` }}
          />
          <LabelPlate sat={sat} />
        </g>
      ))}

      {/* the core: breathes, labelled once, plainly */}
      <g
        className="animate-node-in"
        style={{ animationDuration: "540ms", transformBox: "fill-box", transformOrigin: "center" }}
      >
        <circle cx={HUB.x} cy={HUB.y} r={26} fill={CYAN} opacity={0.14} />
        <circle
          cx={HUB.x}
          cy={HUB.y}
          r={15}
          stroke={CYAN}
          strokeWidth={1}
          opacity={0.55}
          className="nykst-core-breathe"
        />
        <circle cx={HUB.x} cy={HUB.y} r={7} fill={CYAN} className="nykst-node-pulse" />
        <rect
          x={HUB.x - 72}
          y={HUB.y + 24}
          width={144}
          height={26}
          rx={8}
          fill="rgba(34,211,238,0.08)"
          stroke="rgba(103,232,249,0.25)"
        />
        <text
          x={HUB.x}
          y={HUB.y + 24 + 13}
          textAnchor="middle"
          dominantBaseline="central"
          fill={GLOW}
          fontSize={11.5}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          your company
        </text>
      </g>
    </svg>
  );
}

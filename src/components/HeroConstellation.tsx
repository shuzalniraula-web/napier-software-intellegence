/**
 * The team hero's living visual: one company system map, drawn as light.
 *
 * A glowing core with services around it, edges that draw themselves in on
 * arrival, two connections carrying a live flow, every node breathing on
 * its own phase. Pure SVG + the shared nykst motion vocabulary — no boxes,
 * no screenshot-of-a-product chrome. Decorative: aria-hidden, pointer-free.
 */

type Node = { x: number; y: number; r: number; tone: string; hub?: boolean };

const CYAN = "#22d3ee";
const GLOW = "#67e8f9";
const PAPER = "#e2e8f0";
const GREEN = "#22c55e";

/** Hub first, then its direct services, then the wider company edge. */
const NODES: Node[] = [
  { x: 280, y: 208, r: 9, tone: CYAN, hub: true },
  { x: 148, y: 118, r: 5, tone: GLOW },
  { x: 412, y: 104, r: 5, tone: PAPER },
  { x: 438, y: 296, r: 5, tone: GLOW },
  { x: 138, y: 308, r: 5, tone: PAPER },
  { x: 282, y: 72, r: 4, tone: PAPER },
  { x: 290, y: 344, r: 4, tone: GLOW },
  { x: 66, y: 212, r: 3.5, tone: GREEN },
  { x: 504, y: 196, r: 3.5, tone: PAPER },
  { x: 208, y: 172, r: 3.5, tone: PAPER },
  { x: 354, y: 168, r: 3.5, tone: GLOW },
  { x: 212, y: 256, r: 3.5, tone: GREEN },
  { x: 352, y: 252, r: 3.5, tone: PAPER },
];

/** [from, to] node index pairs. FLOW edges carry the live dash instead. */
const EDGES: Array<[number, number]> = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [0, 5],
  [0, 6],
  [1, 9],
  [2, 10],
  [3, 12],
  [4, 11],
  [1, 5],
  [2, 5],
  [3, 6],
  [4, 6],
  [9, 11],
  [10, 12],
  [1, 7],
  [2, 8],
];
const FLOW_EDGES: Array<[number, number]> = [
  [0, 2],
  [0, 4],
];

export function HeroConstellation() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative mx-auto w-full max-w-[540px] select-none"
    >
      <svg viewBox="0 0 560 420" className="h-auto w-full" fill="none">
        {/* edges under the nodes */}
        {EDGES.map(([a, b], i) => (
          <line
            key={`e${i}`}
            x1={NODES[a]!.x}
            y1={NODES[a]!.y}
            x2={NODES[b]!.x}
            y2={NODES[b]!.y}
            pathLength={1}
            stroke="rgba(226,232,240,0.16)"
            strokeWidth={1}
            className="hero-edge-draw"
            style={{ animationDelay: `${350 + i * 70}ms` }}
          />
        ))}
        {FLOW_EDGES.map(([a, b], i) => (
          <line
            key={`f${i}`}
            x1={NODES[a]!.x}
            y1={NODES[a]!.y}
            x2={NODES[b]!.x}
            y2={NODES[b]!.y}
            stroke={i === 0 ? "rgba(103,232,249,0.55)" : "rgba(74,222,128,0.45)"}
            strokeWidth={1.2}
            className="edge-flow animate-node-in"
            style={{ animationDelay: `${900 + i * 250}ms` }}
          />
        ))}

        {/* nodes bloom in, then breathe on their own phase */}
        {NODES.map((node, i) => (
          <g
            key={`n${i}`}
            className="animate-node-in"
            style={{
              animationDelay: `${150 + i * 85}ms`,
              animationDuration: "540ms",
              transformBox: "fill-box",
              transformOrigin: "center",
            }}
          >
            <circle
              cx={node.x}
              cy={node.y}
              r={node.r * 2.7}
              fill={node.tone}
              opacity={node.hub ? 0.16 : 0.1}
            />
            {node.hub && (
              <circle
                cx={node.x}
                cy={node.y}
                r={node.r * 1.9}
                stroke={CYAN}
                strokeWidth={1}
                opacity={0.5}
                className="nykst-core-breathe"
              />
            )}
            <circle
              cx={node.x}
              cy={node.y}
              r={node.r}
              fill={node.tone}
              className="nykst-node-pulse"
              style={{ animationDelay: `${i * 340}ms` }}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

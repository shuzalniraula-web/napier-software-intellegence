/**
 * Nykst's visual signature: a living model of a company's software.
 * Structure, not decoration — thin edges, real node roles, one flowing signal.
 * The diagram is the premium centerpiece: a glass panel, a glowing cyan core,
 * and every node in its own colour the way the reference set draws it.
 */
import { useState } from "react";
import { motion } from "motion/react";

/**
 * Every node explains itself the same way: the plain thing Nykst actually
 * does, and the plain thing that gives you. No product vocabulary — a
 * visitor hovering a node should understand the value in one read.
 */
const FEATURES: Record<string, { feature: string; does: string; helps: string }> = {
  CONTEXT: {
    feature: "Living context",
    does: "Nykst reads every repository, service and file and builds one map of your whole company's software.",
    helps:
      "Anyone can see how the system really fits together, instead of guessing from folder names.",
  },
  DEPENDENCIES: {
    feature: "Dependency tracking",
    does: "Nykst follows every import across files and repositories to see which code uses which.",
    helps:
      "Before you change something, you see every place that depends on it — so nothing breaks quietly.",
  },
  MEMORY: {
    feature: "Institutional memory",
    does: "Nykst links every commit, issue and lesson to the exact code it touched.",
    helps:
      "The team never solves the same problem twice, and a new starter learns from what already happened.",
  },
  CONSEQUENCES: {
    feature: "Consequence prediction",
    does: "Nykst checks your change against the whole team's code — and against what really happened on those paths before.",
    helps:
      "You see what a change could break before you write it, not after your colleagues find out.",
  },
  HISTORY: {
    feature: "Legacy history",
    does: "Nykst carries the reasoning behind older code forward, so it stays attached to the code itself.",
    helps: "Old code stops being a black box nobody wants to touch.",
  },
  INTENT: {
    feature: "Intent understanding",
    does: "Nykst takes your task and your role and uses them as the lens for every answer it gives.",
    helps: "You get answers about your work, not a dump of the whole codebase.",
  },
  DECISION: {
    feature: "Decision memory",
    does: "Nykst keeps every choice the team made — and the reason behind it — attached to the code it changed.",
    helps: "The next person knows why it was written that way before they rewrite it.",
  },
  OPERATIONS: {
    feature: "Operations signal",
    does: "Nykst reads CI runs, deploys and incidents and ties them back to the code they ran on.",
    helps: "You learn how the code behaves in real life, not just how it looks in a review.",
  },
};

/** The reference palette: each node is its own light, on a charcoal ground. */
const CYAN = "#22d3ee";
const VIOLET = "#a78bfa";
const PURPLE = "#c084fc";
const BLUE = "#60a5fa";
const MAGENTA = "#e879f9";
const FUCHSIA = "#d946ef";
const GREEN = "#34d399";
const AMBER = "#fbbf24";

export function SystemMapVisual() {
  const [active, setActive] = useState<string | null>(null);
  // Eight nodes on one orbit around the core: the system has no top or bottom,
  // it has a centre. Cardinal nodes are the bigger lights, the diagonals the
  // smaller ones, so the ring reads as one shape rather than a scatter.
  const nodes = [
    { x: 230, y: 40, label: "CONTEXT", color: VIOLET, r: 5 },
    { x: 339, y: 67, label: "DEPENDENCIES", color: CYAN, r: 4 },
    { x: 384, y: 132, label: "OPERATIONS", color: AMBER, r: 5 },
    { x: 339, y: 197, label: "DECISION", color: FUCHSIA, r: 4 },
    { x: 230, y: 224, label: "INTENT", color: PURPLE, r: 5 },
    { x: 121, y: 197, label: "CONSEQUENCES", color: MAGENTA, r: 4 },
    { x: 76, y: 132, label: "HISTORY", color: GREEN, r: 5 },
    { x: 121, y: 67, label: "MEMORY", color: BLUE, r: 4 },
  ];
  // Every node speaks to the core directly — with the signal travelling.
  const spokes = [
    [230, 132, 230, 40],
    [230, 132, 339, 67],
    [230, 132, 384, 132],
    [230, 132, 339, 197],
    [230, 132, 230, 224],
    [230, 132, 121, 197],
    [230, 132, 76, 132],
    [230, 132, 121, 67],
  ];
  // And the orbit itself is one continuous chain, clockwise, so the ring reads
  // as a structure instead of eight unrelated dots.
  const orbit = [
    [230, 40, 339, 67],
    [339, 67, 384, 132],
    [384, 132, 339, 197],
    [339, 197, 230, 224],
    [230, 224, 121, 197],
    [121, 197, 76, 132],
    [76, 132, 121, 67],
    [121, 67, 230, 40],
  ];
  const CX = 230;
  const CY = 132;

  return (
    <div
      className="nykst-landing-graph relative mx-auto w-full max-w-md"
      role="group"
      aria-label="Nykst living system model"
    >
      {/* The glass panel: one surface, hairline edge, ambient light behind it. */}
      <div className="relative rounded-[26px] border border-white/10 bg-white/[0.02] px-4 py-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_0_90px_-18px_rgba(217,70,239,0.45),0_24px_60px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl">
        <p className="mb-1 text-center font-mono text-[9px] tracking-[0.28em] text-white/45 uppercase">
          Nykst system
        </p>
        <svg viewBox="0 0 460 260" className="w-full overflow-visible">
          <defs>
            <radialGradient id="nykst-core-glow">
              <stop offset="0%" stopColor={CYAN} stopOpacity="0.5" />
              <stop offset="100%" stopColor={CYAN} stopOpacity="0" />
            </radialGradient>
            <pattern id="nykst-dot-field" width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="0.8" fill="#ffffff" fillOpacity="0.07" />
            </pattern>
            <radialGradient id="nykst-panel-wash">
              <stop offset="0%" stopColor={FUCHSIA} stopOpacity="0.15" />
              <stop offset="60%" stopColor={VIOLET} stopOpacity="0.06" />
              <stop offset="100%" stopColor={VIOLET} stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Ambient wash inside the panel, soft enough to read as light. */}
          <rect x="0" y="0" width="460" height="260" fill="url(#nykst-panel-wash)" />

          {/* Concentric rings around the core, plus the reference's dotted field. */}
          <circle cx={CX} cy={CY} r="96" fill="url(#nykst-core-glow)" />
          <circle cx={CX} cy={CY} r="88" fill="none" stroke="#ffffff" strokeOpacity="0.07" />
          <circle
            cx={CX}
            cy={CY}
            r="76"
            fill="none"
            stroke={VIOLET}
            strokeOpacity="0.22"
            strokeDasharray="1 7"
          />
          <circle
            cx={CX}
            cy={CY}
            r="64"
            fill="none"
            stroke={CYAN}
            strokeOpacity="0.28"
            strokeDasharray="2 5"
            className="animate-halo"
          />
          <rect x="0" y="0" width="460" height="260" fill="url(#nykst-dot-field)" />

          {/* The orbit: one continuous hairline ring, quiet enough to read as structure. */}
          {orbit.map(([x1, y1, x2, y2], index) => (
            <line
              key={`orbit-${index}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#ffffff"
              strokeOpacity="0.12"
              strokeWidth="1"
            />
          ))}

          {spokes.map(([x1, y1, x2, y2], index) => (
            <g key={index}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#ffffff"
                strokeOpacity="0.14"
                strokeWidth="1"
              />
              {/* Travelling signal along every spoke. */}
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={CYAN}
                strokeOpacity="0.5"
                strokeWidth="1"
                className="signal-flow"
              />
            </g>
          ))}

          {nodes.map((node, index) => {
            const description = FEATURES[node.label] ?? {
              feature: node.label,
              description: "Evidence from the living system model.",
            };
            const isActive = active === node.label;
            return (
              <motion.g
                key={index}
                initial={{ opacity: 0, scale: 0.3 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{
                  type: "spring",
                  stiffness: 220,
                  damping: 16,
                  delay: 0.35 + index * 0.07,
                }}
                style={{ transformOrigin: `${node.x}px ${node.y}px` }}
                tabIndex={0}
                aria-label={`${node.label}: ${description.feature}. ${description.does} ${description.helps}`}
                className="cursor-help outline-none"
                onMouseEnter={() => setActive(node.label)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(node.label)}
                onBlur={() => setActive(null)}
                onTouchStart={() => setActive(node.label)}
              >
                {/* Halo, then the orb: the node reads as light, not as a dot. */}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={isActive ? node.r * 3.4 : node.r * 2.6}
                  fill={node.color}
                  fillOpacity={isActive ? 0.2 : 0.1}
                  style={{ filter: `drop-shadow(0 0 10px ${node.color}80)` }}
                />
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={isActive ? node.r + 1.5 : node.r}
                  fill={node.color}
                  style={{ filter: `drop-shadow(0 0 7px ${node.color})` }}
                />
                <text
                  x={node.x}
                  y={node.y + 20}
                  textAnchor="middle"
                  className="fill-white/70 font-mono"
                  fontSize="8"
                  letterSpacing="1.6"
                >
                  {node.label}
                </text>
                <circle cx={node.x} cy={node.y} r="20" fill="transparent" />
              </motion.g>
            );
          })}

          {/* The core: Nykst itself, bright cyan with rings. */}
          <circle cx={CX} cy={CY} r="40" fill="url(#nykst-core-glow)" />
          <circle
            cx={CX}
            cy={CY}
            r="27"
            fill="#071a1f"
            stroke={CYAN}
            strokeWidth="1.4"
            style={{ filter: `drop-shadow(0 0 14px ${CYAN}cc)` }}
          />
          <text
            x={CX}
            y={CY - 2}
            textAnchor="middle"
            className="fill-white font-semibold"
            fontSize="9"
            letterSpacing="2"
          >
            NYKST
          </text>
          <text
            x={CX}
            y={CY + 10}
            textAnchor="middle"
            className="font-mono"
            fontSize="7"
            letterSpacing="1.8"
            fill={CYAN}
          >
            SYSTEM
          </text>
        </svg>
      </div>

      <p className="mt-3 text-center font-mono text-[10px] text-white/55">
        One living system model
      </p>
      <div className="mt-2 min-h-[92px] rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-center backdrop-blur-xl">
        {active ? (
          <div key={active} className="animate-rise">
            <p className="text-[11px] font-semibold text-foreground">{FEATURES[active]?.feature}</p>
            <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
              <span className="text-foreground/75">What Nykst does: </span>
              {FEATURES[active]?.does}
            </p>
            <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
              <span className="text-primary/85">What it gives you: </span>
              {FEATURES[active]?.helps}
            </p>
            <button
              type="button"
              onClick={() => setActive(null)}
              className="text-muted-foreground hover:text-foreground mt-1 text-[9px] underline"
            >
              clear
            </button>
          </div>
        ) : (
          <p className="text-muted-foreground text-[10px]">
            Hover any node to see how Nykst uses it.
          </p>
        )}
      </div>
    </div>
  );
}

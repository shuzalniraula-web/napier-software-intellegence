/**
 * Nykst's visual signature: a living model of a company's software.
 * Structure, not decoration — thin edges, real node roles, one flowing signal.
 */
import { useState } from "react";

const FEATURES: Record<string, { feature: string; description: string }> = {
  CONTEXT: {
    feature: "Living context",
    description: "Nykst reads every repository, service and file into one system model.",
  },
  DEPENDENCIES: {
    feature: "Dependency tracking",
    description: "Import edges and cross-repo consumers are resolved from code, not guessed.",
  },
  MEMORY: {
    feature: "Institutional memory",
    description: "Commits, issues and decisions stay tied to the code they changed.",
  },
  CONSEQUENCES: {
    feature: "Consequence prediction",
    description: "Before you write, Nykst shows what a change could break.",
  },
  HISTORY: {
    feature: "Legacy history",
    description: "Nykst carries the reasoning behind older code forward as evidence.",
  },
  INTENT: {
    feature: "Intent understanding",
    description: "Your task and role become a focused lens for agents across the system.",
  },
};

export function SystemMapVisual() {
  const [active, setActive] = useState<string | null>(null);
  const nodes = [
    { x: 82, y: 58, label: "CONTEXT", color: "var(--primary)", r: 5 },
    { x: 378, y: 58, label: "DEPENDENCIES", color: "var(--data)", r: 5 },
    { x: 48, y: 134, label: "MEMORY", color: "var(--node-capability)", r: 4 },
    { x: 412, y: 134, label: "CONSEQUENCES", color: "var(--break)", r: 4 },
    { x: 82, y: 208, label: "HISTORY", color: "var(--attention)", r: 5 },
    { x: 378, y: 208, label: "INTENT", color: "var(--node-service)", r: 5 },
  ];
  const edges = [
    [230, 132, 82, 58],
    [230, 132, 378, 58],
    [230, 132, 48, 134],
    [230, 132, 412, 134],
    [230, 132, 82, 208],
    [230, 132, 378, 208],
    [82, 58, 48, 134],
    [378, 58, 412, 134],
    [48, 134, 82, 208],
    [412, 134, 378, 208],
  ];
  return (
    <div
      className="nykst-landing-graph relative mx-auto w-full max-w-md"
      role="group"
      aria-label="Nykst living system model"
    >
      <svg viewBox="0 0 460 260" className="w-full overflow-visible">
        <circle cx="230" cy="132" r="86" fill="var(--primary)" fillOpacity="0.035" />
        <circle
          cx="230"
          cy="132"
          r="64"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.2"
          className="animate-halo"
        />
        {edges.map(([x1, y1, x2, y2], index) => (
          <g key={index}>
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--border)"
              strokeOpacity="0.7"
              strokeWidth="1"
            />
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--primary)"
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
            <g
              key={index}
              tabIndex={0}
              aria-label={`${node.label}: ${description.feature}. ${description.description}`}
              className="cursor-help outline-none"
              onMouseEnter={() => setActive(node.label)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(node.label)}
              onBlur={() => setActive(null)}
              onTouchStart={() => setActive(node.label)}
            >
              <circle
                cx={node.x}
                cy={node.y}
                r={isActive ? node.r * 3 : node.r * 2.4}
                fill={node.color}
                fillOpacity={isActive ? 0.18 : 0.1}
              />
              <circle cx={node.x} cy={node.y} r={isActive ? node.r + 1.5 : node.r} fill={node.color} />
              {node.label && (
                <text
                  x={node.x}
                  y={node.y + 20}
                  textAnchor="middle"
                  className="fill-muted-foreground font-mono"
                  fontSize="8"
                  letterSpacing="1.6"
                >
                  {node.label}
                </text>
              )}
              <circle cx={node.x} cy={node.y} r="20" fill="transparent" />
            </g>
          );
        })}
        <circle
          cx="230"
          cy="132"
          r="27"
          fill="var(--card)"
          stroke="var(--primary)"
          strokeWidth="1.4"
        />
        <text
          x="230"
          y="130"
          textAnchor="middle"
          className="fill-foreground font-semibold"
          fontSize="9"
          letterSpacing="2"
        >
          NYKST
        </text>
        <text
          x="230"
          y="144"
          textAnchor="middle"
          className="fill-primary font-mono"
          fontSize="7"
          letterSpacing="1.5"
        >
          SYSTEM
        </text>
      </svg>
      <p className="text-muted-foreground mt-1 text-center font-mono text-[9px] tracking-normal">
        One living system model
      </p>
      <div className="border-border bg-surface/60 mt-2 min-h-[62px] rounded-xl border px-3 py-2 text-center">
        {active ? (
          <div key={active} className="animate-rise">
            <p className="text-[11px] font-semibold">{FEATURES[active]?.feature}</p>
            <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
              {FEATURES[active]?.description}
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
            Touch or hover a node to see how Nykst uses it.
          </p>
        )}
      </div>
    </div>
  );
}

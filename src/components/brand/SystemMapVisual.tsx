import { useState } from "react";

type Facet = {
  label: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  labelX: number;
  labelY: number;
  color: string;
  feature: string;
  description: string;
};

const FACETS: Facet[] = [
  {
    label: "CONTEXT",
    x: 240,
    y: 42,
    anchor: "middle",
    labelX: 240,
    labelY: 24,
    color: "var(--primary)",
    feature: "One living context",
    description: "Every repository, service, module and file in one system model.",
  },
  {
    label: "DEPENDENCIES",
    x: 342,
    y: 101,
    anchor: "start",
    labelX: 356,
    labelY: 104,
    color: "var(--data)",
    feature: "Dependency truth",
    description: "Import edges and cross-repo consumers, resolved from code, not guesses.",
  },
  {
    label: "MEMORY",
    x: 342,
    y: 219,
    anchor: "start",
    labelX: 356,
    labelY: 222,
    color: "var(--node-capability)",
    feature: "Institutional memory",
    description: "Commits, issues and decisions tied to the code they changed.",
  },
  {
    label: "CONSEQUENCES",
    x: 240,
    y: 278,
    anchor: "middle",
    labelX: 240,
    labelY: 298,
    color: "var(--attention)",
    feature: "Consequence prediction",
    description: "See what a change could break before a single line is written.",
  },
  {
    label: "HISTORY",
    x: 138,
    y: 219,
    anchor: "end",
    labelX: 124,
    labelY: 222,
    color: "var(--primary)",
    feature: "Legacy history",
    description: "Why the system looks like it does, carried forward as evidence.",
  },
  {
    label: "INTENT",
    x: 138,
    y: 101,
    anchor: "end",
    labelX: 124,
    labelY: 104,
    color: "var(--node-service)",
    feature: "Role-aware intent",
    description: "CEO to engineer — the same system, seen through the right lens.",
  },
];

export function SystemMapVisual() {
  const [active, setActive] = useState<Facet | null>(null);

  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
      <svg viewBox="0 0 480 320" className="w-full overflow-visible">
        <circle cx="240" cy="160" r="126" fill="var(--primary)" fillOpacity="0.04" />
        <circle
          cx="240"
          cy="160"
          r="118"
          fill="none"
          stroke="var(--border)"
          strokeOpacity="0.8"
          strokeWidth="1"
        />
        <circle
          cx="240"
          cy="160"
          r="118"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.38"
          strokeWidth="1"
          className="signal-flow"
        />
        <circle
          cx="240"
          cy="160"
          r="86"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.14"
          className="animate-halo"
        />

        {FACETS.map((facet) => (
          <g
            key={facet.label}
            tabIndex={0}
            aria-label={`${facet.label}: ${facet.feature}`}
            onMouseEnter={() => setActive(facet)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(facet)}
            onBlur={() => setActive(null)}
            className="cursor-help outline-none"
          >
            <line
              x1="240"
              y1="160"
              x2={facet.x}
              y2={facet.y}
              stroke={facet.color}
              strokeOpacity={active === facet ? 0.5 : 0.16}
              strokeWidth="1"
            />
            <circle
              cx={facet.x}
              cy={facet.y}
              r={active === facet ? 13 : 10}
              fill={facet.color}
              fillOpacity={active === facet ? 0.18 : 0.08}
            />
            <circle cx={facet.x} cy={facet.y} r={active === facet ? 4.5 : 3.5} fill={facet.color} />
            <text
              x={facet.labelX}
              y={facet.labelY}
              textAnchor={facet.anchor}
              className="fill-muted-foreground font-mono"
              fontSize="8"
              letterSpacing="1.1"
            >
              {facet.label}
            </text>
            <circle cx={facet.x} cy={facet.y} r="22" fill="transparent" />
          </g>
        ))}

        <circle cx="240" cy="160" r="30" fill="var(--card)" stroke="var(--primary)" strokeWidth="1.3" />
        <text
          x="240"
          y="158"
          textAnchor="middle"
          className="fill-foreground font-semibold"
          fontSize="9"
          letterSpacing="2"
        >
          NYKST
        </text>
        <text
          x="240"
          y="172"
          textAnchor="middle"
          className="fill-primary font-mono"
          fontSize="6.5"
          letterSpacing="1.4"
        >
          SYSTEM
        </text>
      </svg>

      <div className="border-border bg-surface/60 mt-2 min-h-[58px] rounded-xl border px-3 py-2 text-center">
        {active ? (
          <div key={active.label} className="animate-rise">
            <p className="text-[11px] font-semibold" style={{ color: active.color }}>
              {active.feature}
            </p>
            <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
              {active.description}
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground text-[10px]">
            Hover a node to see what Nykst knows.
          </p>
        )}
      </div>
    </div>
  );
}

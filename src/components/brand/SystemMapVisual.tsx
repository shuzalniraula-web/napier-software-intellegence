/**
 * Nykst's visual signature: a quiet, living model of a company's software.
 * One hue family, one flowing signal, generous space. Structure, not decoration.
 */
export function SystemMapVisual() {
  const facets = [
    { x: 100, y: 68, label: "CONTEXT", side: "left" as const, color: "var(--primary)" },
    { x: 370, y: 68, label: "DEPENDENCIES", side: "right" as const, color: "var(--data)" },
    { x: 70, y: 150, label: "MEMORY", side: "left" as const, color: "var(--primary)" },
    { x: 400, y: 150, label: "CONSEQUENCES", side: "right" as const, color: "var(--attention)" },
    { x: 100, y: 232, label: "HISTORY", side: "left" as const, color: "var(--primary)" },
    { x: 370, y: 232, label: "INTENT", side: "right" as const, color: "var(--primary)" },
  ];

  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
      <svg viewBox="0 0 480 300" className="w-full overflow-visible">
        <defs>
          <radialGradient id="nykst-core-glow">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
          </radialGradient>
        </defs>

        <ellipse cx="240" cy="150" rx="150" ry="96" fill="url(#nykst-core-glow)" />

        {/* Faint structure: one orbit, one signal travelling around it. */}
        <ellipse
          cx="240"
          cy="150"
          rx="165"
          ry="88"
          fill="none"
          stroke="var(--border)"
          strokeOpacity="0.75"
          strokeWidth="1"
        />
        <ellipse
          cx="240"
          cy="150"
          rx="165"
          ry="88"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.32"
          strokeWidth="1"
          className="signal-flow"
        />

        {facets.map((facet) => (
          <g key={facet.label}>
            <line
              x1="240"
              y1="150"
              x2={facet.x}
              y2={facet.y}
              stroke="var(--border)"
              strokeOpacity="0.55"
              strokeWidth="1"
            />
            <circle cx={facet.x} cy={facet.y} r="9" fill={facet.color} fillOpacity="0.08" />
            <circle cx={facet.x} cy={facet.y} r="3.2" fill={facet.color} />
            <text
              x={facet.side === "left" ? facet.x - 11 : facet.x + 11}
              y={facet.y + 2.8}
              textAnchor={facet.side === "left" ? "end" : "start"}
              className="fill-muted-foreground font-mono"
              fontSize="7"
              letterSpacing="1.2"
            >
              {facet.label}
            </text>
          </g>
        ))}

        <circle cx="240" cy="150" r="30" fill="var(--card)" stroke="var(--primary)" strokeWidth="1.2" />
        <circle cx="240" cy="150" r="36" fill="none" stroke="var(--primary)" strokeOpacity="0.18" />
        <text
          x="240"
          y="148"
          textAnchor="middle"
          className="fill-foreground font-semibold"
          fontSize="9"
          letterSpacing="2"
        >
          NYKST
        </text>
        <text
          x="240"
          y="162"
          textAnchor="middle"
          className="fill-primary font-mono"
          fontSize="6.5"
          letterSpacing="1.4"
        >
          LIVING SYSTEM
        </text>
      </svg>
      <p className="text-muted-foreground mt-1 text-center font-mono text-[9px] tracking-[0.22em] uppercase">
        One living system model
      </p>
    </div>
  );
}

/**
 * Nykst's visual signature: a living model of a company's software.
 * Zig-zag flow, thin edges, real node roles, one travelling signal.
 */
export function SystemMapVisual() {
  const nodes = [
    { x: 50, y: 60, label: "CONTEXT", color: "var(--primary)", r: 5 },
    { x: 130, y: 220, label: "DEPENDENCIES", color: "var(--data)", r: 5 },
    { x: 210, y: 60, label: "MEMORY", color: "var(--node-capability)", r: 5 },
    { x: 290, y: 220, label: "CONSEQUENCES", color: "var(--attention)", r: 5 },
    { x: 370, y: 60, label: "HISTORY", color: "var(--primary)", r: 5 },
    { x: 450, y: 220, label: "INTENT", color: "var(--node-service)", r: 5 },
  ];
  const points = nodes.map((node) => `${node.x},${node.y}`).join(" ");

  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
      <svg viewBox="0 0 500 280" className="w-full overflow-visible">
        <circle cx="250" cy="140" r="78" fill="var(--primary)" fillOpacity="0.045" />
        <circle
          cx="250"
          cy="140"
          r="52"
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.18"
          className="animate-halo"
        />

        {/* The zig-zag is the system's path: one calm base, one flowing signal. */}
        <polyline
          points={points}
          fill="none"
          stroke="var(--border)"
          strokeOpacity="0.85"
          strokeWidth="1.2"
        />
        <polyline
          points={points}
          fill="none"
          stroke="var(--primary)"
          strokeOpacity="0.5"
          strokeWidth="1.2"
          className="signal-flow"
        />

        {nodes.map((node) => (
          <g key={node.label}>
            <circle cx={node.x} cy={node.y} r={node.r * 2.2} fill={node.color} fillOpacity="0.1" />
            <circle cx={node.x} cy={node.y} r={node.r} fill={node.color} />
            <text
              x={node.x}
              y={node.y + 20}
              textAnchor="middle"
              className="fill-muted-foreground font-mono"
              fontSize="8"
              letterSpacing="1.1"
            >
              {node.label}
            </text>
          </g>
        ))}

        <circle cx="250" cy="140" r="26" fill="var(--card)" stroke="var(--primary)" strokeWidth="1.3" />
        <text
          x="250"
          y="138"
          textAnchor="middle"
          className="fill-foreground font-semibold"
          fontSize="9"
          letterSpacing="2"
        >
          NYKST
        </text>
        <text
          x="250"
          y="152"
          textAnchor="middle"
          className="fill-primary font-mono"
          fontSize="6.5"
          letterSpacing="1.4"
        >
          SYSTEM
        </text>
      </svg>
      <p className="text-muted-foreground mt-1 text-center font-mono text-[9px] tracking-[0.22em] uppercase">
        One living system model
      </p>
    </div>
  );
}

/**
 * Nykst's visual signature: a living model of a company's software.
 * Structure, not decoration — thin edges, real node roles, one flowing signal.
 */
export function SystemMapVisual() {
  const nodes = [
    { x: 78, y: 60, label: "SERVICES", color: "var(--primary)", r: 6 },
    { x: 386, y: 58, label: "DEPENDENCIES", color: "var(--data)", r: 5 },
    { x: 66, y: 206, label: "HISTORY", color: "var(--attention)", r: 5 },
    { x: 398, y: 204, label: "CONTRACTS", color: "var(--data)", r: 5 },
    { x: 140, y: 132, label: "", color: "var(--primary)", r: 3.5 },
    { x: 322, y: 126, label: "", color: "var(--primary)", r: 3.5 },
  ];
  const edges = [
    [230, 132, 78, 60],
    [230, 132, 386, 58],
    [230, 132, 66, 206],
    [230, 132, 398, 204],
    [78, 60, 140, 132],
    [386, 58, 322, 126],
    [140, 132, 230, 132],
    [230, 132, 322, 126],
  ];
  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden="true">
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
        {nodes.map((node, index) => (
          <g key={index}>
            <circle cx={node.x} cy={node.y} r={node.r * 2.4} fill={node.color} fillOpacity="0.1" />
            <circle cx={node.x} cy={node.y} r={node.r} fill={node.color} />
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
          </g>
        ))}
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
      <p className="text-muted-foreground mt-1 text-center font-mono text-[9px] tracking-[0.22em] uppercase">
        One living system model
      </p>
    </div>
  );
}

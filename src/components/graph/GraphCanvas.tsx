import { useState, useEffect, useMemo } from "react";
import { cn } from "@/lib/utils";
import type { GraphNode, NodeKind } from "@/lib/graph-data";

const kindColor: Record<NodeKind, string> = {
  org: "var(--primary)",
  domain: "var(--node-domain)",
  capability: "var(--node-capability)",
  service: "var(--node-service)",
  module: "var(--node-module)",
  file: "var(--node-file)",
};

interface Props {
  center: GraphNode;
  nodes: GraphNode[];
  childKind: NodeKind;
  onSelect: (node: GraphNode) => void;
  onInspect: (node: GraphNode) => void;
  selectedId?: string | undefined;
  technical?: boolean;
  nodeSignals?: Record<string, NodeSignal> | undefined;
}

type Pillar = {
  id: string;
  title: string;
  description: string;
};

type PillarId = "architecture" | "code-analysis" | "impact-analysis" | "history-dependencies" | "consequence-learning";

const pillars: Pillar[] = [
  {
    id: "architecture",
    title: "Architecture",
    description: "21 languages, 10 core modules, hierarchy patterns, service catalog",
  },
  {
    id: "code-analysis",
    title: "Code Analysis",
    description: "15 anti-patterns detected, pattern detection, anti-breakage",
  },
  {
    id: "impact-analysis",
    title: "Impact Analysis",
    description: "Consequence memory, 722 outcomes, 49 predictions, break rates",
  },
  {
    id: "history-dependencies",
    title: "History & Dependencies",
    description: "49 predictions, repository accuracy, hidden dependencies",
  },
  {
    id: "consequence-learning",
    title: "Consequence Learning",
    description: "12 resolved outcomes, workspace-wide learning, risk mitigation",
  },
];

function InfoBadgeInside({
  x,
  y,
  color,
  onClick,
}: {
  x: number;
  y: number;
  color: string;
  onClick: () => void;
}) {
  // Position the "i" button at the top-right inside the main circle
  // Main circle has r=84, so position at (5, -10) relative to center is inside
  return (
    <g transform={`translate(${x}, ${y})`} onClick={onClick} className="cursor-pointer">
      <circle cx={0} cy={0} r={18} fill={color} fillOpacity={0.9} stroke="var(--border)" strokeWidth={1} />
      <text
        x={0}
        y={5}
        textAnchor="middle"
        className="fill-foreground text-[12px] font-bold"
      >
        i
      </text>
    </g>
  );
}

/** Panel showing the 5 pillars - appears near the node */
function PillarPanel({
  isOpen,
  onClose,
  center,
  nodeSignals,
}: {
  isOpen: boolean;
  onClose: () => void;
  center: GraphNode;
  nodeSignals?: Record<string, NodeSignal> | undefined;
}) {
  const [activePillar, setActivePillar] = useState<pillarId | null>(null);

  const handlePillarClick = (id: pillarId) => {
    setActivePillar(id);
  };

  if (!isOpen) return null;

  return (
    <div
      className="absolute z-20 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-xs mt-2 w-64 shadow-lg animate-in fade-in-pointer"
      style={{ top: -100, left: -20 }}
    >
      <h3 className="text-xs font-medium tracking-wider text-primary mb-3">Core 5 Pillars</h3>
      <div className="space-y-2">
        {pillars.map((pillar) => {
          const isActive = activePillar === pillar.id;
          return (
            <div
              key={pillar.id}
              onClick={() => handlePillarClick(pillar.id)}
              className={cn(
                "flex items-start gap-2 cursor-pointer select-none",
                activePillar === pillar.id ? "text-primary font-medium" : "text-muted-foreground hover:text-primary"
              )}
            >
              <div className={cn("w-2 h-2 rounded-full", activePillar === pillar.id ? "bg-primary" : "bg-transparent")} />
              <span className="text-[10px]">{pillar.title}</span>
            </div>
          );
        })}
      </div>
      <button
        onClick={onClose}
        className="mt-2 text-xs text-muted-foreground rounded border border-border p-1"
      >
        Close
      </button>
    </div>
  );
}

export function GraphCanvas({
  center,
  nodes,
  childKind,
  onSelect,
  onInspect,
  selectedId,
  technical = true,
  nodeSignals,
}: Props) {
  const children = nodes;
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [showPillarPanel, setShowPillarPanel] = useState(false);
  const [activePillar, setActivePillar] = useState<pillarId | null>(null);

  useEffect(() => {
    setMounted(false);
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, [center.id]);

  const W = 1200;
  const H = 820;
  const cx = W / 2;
  const cy = H / 2;

  const dense = children.length > 14;
  const points = useMemo(() => {
    if (dense) {
      const slots: { x: number; y: number }[] = [];
      for (let row = 0; row < 13; row += 1) {
        for (let col = 0; col < 5; col += 1) {
          const x = 110 + col * 245;
          const y = 40 + row * 62;
          if (Math.abs(x - cx) < 360 && y > cy - 150 && y < cy + 175) continue;
          slots.push({ x, y });
        }
      }
      slots.sort(
        (a, b) =>
          Math.hypot((a.x - cx) / 1.4, a.y - cy) - Math.hypot((b.x - cx) / 1.4, b.y - cy),
      );
      return children.slice(0, slots.length).map((child, i) => ({ node: child, ...slots[i]! }));
    }
    const n = Math.max(children.length, 1);
    const radiusX = n > 8 ? 470 : 410;
    const radiusY = n > 8 ? 330 : 285;

    return children.map((child, i) => {
      const angle = (i / children.length) * Math.PI * 2 - Math.PI / 2;
      return {
        node: child,
        x: cx + Math.cos(angle) * radiusX,
        y: cy + Math.sin(angle) * radiusY,
      };
    });
  }, [children, cx, cy, dense]);

  const hiddenCount = children.length - points.length;

  // Calculate position for the "i" button inside the main circle (r=84)
  // Position at top-right inside the circle: (5, -10) from center is safe
  const iButtonX = cx + 5;
  const iButtonY = cy - 10;

  return (
    <div className="relative h-full w-full overflow-hidden select-none">
      <div className="pointer-events-none absolute inset-0 bg-grid" />
      <svg viewBox={`0 0 ${W} ${H}`} className="relative h-full w-full" role="img">
        <defs>
          <radialGradient id="haloGrad">
            <stop offset="0%" stopColor={kindColor[center.kind]} stopOpacity="0.4" />
            <stop offset="100%" stopColor={kindColor[center.kind]} stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={cx} cy={cy} r={210} fill="url(#haloGrad)" className="animate-halo" />

        {points.map((p) => {
          const active = hovered === p.node.id || selectedId === p.node.id;
          return (
            <line
              key={`e-${p.node.id}`}
              x1={cx}
              y1={cy}
              x2={mounted ? p.x : cx}
              y2={mounted ? p.y : cy}
              stroke={active ? kindColor[childKind] : "var(--input)"}
              strokeWidth={active ? 1.5 : 1}
              strokeOpacity={active ? 0.7 : 0.45}
              className="transition-all duration-300"
            />
          );
        })}

        {/* Center node */}
        <g className="animate-node-in" style={{ transformOrigin: `${cx}px ${cy}px` }}>
          <circle
            cx={cx}
            cy={cy}
            r={84}
            fill="var(--card)"
            stroke={kindColor[center.kind]}
            strokeWidth={1.5}
            strokeOpacity={0.8}
          />
          <circle
            cx={cx}
            cy={cy}
            r={100}
            fill="none"
            stroke="var(--border)"
            strokeWidth={1}
          />
          <text
            x={cx}
            y={cy - 6}
            textAnchor="middle"
            className="fill-foreground text-[18px] font-bold tracking-tight"
          >
            {center.label}
          </text>
          <text
            x={cx}
            y={cy + 18}
            textAnchor="middle"
            className="fill-primary text-[11px] tracking-normal font-mono font-semibold"
          >
            {center.kind}
          </text>
          <text
            x={cx}
            y={cy + 130}
            textAnchor="middle"
            className="fill-muted-foreground font-mono text-[11px]"
          >
            {center.kind === "org" ? center.repo ?? "org" : center.language ?? "N/A"}
          </text>

          {/* "i" button INSIDE the main circle (r=84) */}
          <InfoBadgeInside x={iButtonX} y={iButtonY} color={kindColor[center.kind]} onClick={() => setShowPillarPanel(true)} />

          {/* Pillar panel */}
          <PillarPanel
            isOpen={showPillarPanel}
            onClose={() => setShowPillarPanel(false)}
            center={center}
            nodeSignals={nodeSignals}
          />
        </g>
</g>

        {/* Surrounding circular nodes */}
        {points.map((p, i) => {
          const active = hovered === p.node.id || selectedId === p.node.id;
          const w = dense ? 200 : 260;
          const h = dense ? 46 : 56;
          return (
            <g
              key={p.node.id}
              transform={`translate(${mounted ? p.x : cx}, ${mounted ? p.y : cy})`}
              className="transition-transform duration-500 ease-out group"
              onMouseEnter={() => setHovered(p.node.id)}
              onMouseLeave={() => setHovered(null)}
            >
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                rx={12}
                fill="var(--surface)"
                stroke={active ? kindColor[childKind] : "var(--border)"}
                strokeWidth={active ? 1.5 : 1}
              />
              <text
                x={0}
                y={-12}
                textAnchor="middle"
                className="fill-foreground text-[10px] font-medium"
              >
                {p.node.label.slice(0, 12)}
              </text>
              <text
                x={0}
                y={14}
                textAnchor="middle"
                className="fill-muted-foreground text-[9px]"
              >
                {p.node.owners?.[0]?.replace("@", "") ?? "org"}
              </text>
            </g>
          );
        })}
        {hiddenCount > 0 && (
          <text
            x={cx}
            y={cy + 200}
            textAnchor="middle"
            className="fill-muted-foreground text-xs"
          >
            +{hiddenCount} more
          </text>
        )}
      </svg>
    </div>
  );
}

/** Legacy NodeInspector removed - using GraphCanvas only */
import { useState, useEffect, useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import type { GraphNode, NodeKind } from "@/lib/graph-data";

const kindColor: Record<NodeKind, string> = {
  org: "var(--primary)",
  domain: "var(--node-domain)",
  capability: "var(--node-capability)",
  service: "var(--node-service)",
  module: "var(--node-module)",
  file: "var(--node-file)",
  resource: "var(--node-resource, var(--node-service))",
};

interface Props {
  center: GraphNode;
  nodes: GraphNode[];
  childKind: NodeKind;
  onSelect: (node: GraphNode) => void;
  onInspect: (node: GraphNode) => void;
  /** Optional dependencies ( ^ ) badge left of every card's i badge.
      Single-repo does not pass this, so its cards are unchanged. */
  onDependencies?: (node: GraphNode) => void;
  /** Team graph: hide the files/importers/impact subline until the card is
      hovered or selected, so dense radial layouts stay collision-free.
      Single-repo does not pass this, so its cards are unchanged. */
  compactCards?: boolean;
  selectedId?: string | undefined;
  technical?: boolean;
  nodeSignals?: Record<string, NodeSignal> | undefined;
}

export type NodeSignal = {
  score?: number;
  label?: string;
  accuracy?: number | null;
  calibration?: string;
};

function healthColor(score: number) {
  if (score >= 80) return "var(--node-file)";
  if (score >= 50) return "var(--attention)";
  return "var(--break)";
}

/** Above this many children the ring layout overlaps, so switch to a grid. */
const DENSE_THRESHOLD = 14;
/** Absolute render budget: the caller (focusedChildren) already caps to the
 *  top-ranked set + folder groups, so this is only a final safety net. */
const MAX_RENDERED = 24;

function truncate(s: string, max: number) {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "ΓÇª";
}

function repoOf(node: GraphNode) {
  if (node.repo) return node.repo;
  const seg = node.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${node.owners[0]?.replace("@", "") ?? "org"}/${seg}`;
}

function techLine(node: GraphNode) {
  if (node.analysisRef) {
    const importers = `${node.dependents.length} importer${node.dependents.length === 1 ? "" : "s"}`;
    if (node.analysisRef.type === "file")
      return `${node.detail?.loc ?? 0} LOC ┬╖ ${importers} ┬╖ ${node.blast.level} impact`;
    const files = node.analysisRef.paths.length;
    return `${files} file${files === 1 ? "" : "s"} ┬╖ ${importers} ┬╖ ${node.blast.level} impact`;
  }
  if (!node.expandable && node.detail)
    return `${node.detail.language} ┬╖ ${node.detail.loc} LOC ┬╖ ${node.detail.path}`;
  return `${repoOf(node)} ┬╖ ${node.language ?? "TypeScript"} ┬╖ ${node.blast.services} svc ┬╖ ${node.dependencies.length}Γåæ ${node.dependents.length}Γåô`;
}

export function GraphCanvas({
  center,
  nodes,
  childKind,
  onSelect,
  onInspect,
  onDependencies,
  compactCards,
  selectedId,
  technical = true,
  nodeSignals,
}: Props) {
  const children = nodes;
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [aspect, setAspect] = useState(1.46);

  useEffect(() => {
    setMounted(false);
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, [center.id]);

  // Exact-fit viewBox: width derives from the measured container aspect
  // (clamped), then height derives BACK from that width and the same
  // aspect, so viewBox aspect always equals container aspect. The SVG
  // fills the frame edge-to-edge at any window size — no letterbox
  // bands shrinking the graph into a strip, no downward drift.
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0) setAspect(rect.width / rect.height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const W = Math.round(Math.min(1900, Math.max(1000, 820 * aspect)));
  const H = Math.round(Math.min(1100, Math.max(600, W / Math.max(aspect, 0.2))));
  const cx = W / 2;
  const cy = H / 2;

  const dense = children.length > DENSE_THRESHOLD;
  const points = useMemo(() => {
    const nodeW = dense ? 200 : 260;
    const nodeH = dense ? 46 : 56;
    const padX = 28;
    const padY = 22;
    const clampPoint = (p: { x: number; y: number }) => {
      p.x = Math.max(nodeW / 2 + 18, Math.min(W - nodeW / 2 - 18, p.x));
      p.y = Math.max(nodeH / 2 + 18, Math.min(H - nodeH / 2 - 18, p.y));
      // Keep clear of the center node (wide exclusion so edges/labels don't clash).
      const ex = 270;
      const ey = 145;
      const nearCenterX = Math.abs(p.x - cx) < ex;
      const nearCenterY = Math.abs(p.y - cy) < ey;
      if (nearCenterX && nearCenterY) {
        const pushLeft = p.x < cx ? -1 : 1;
        const pushUp = p.y < cy ? -1 : 1;
        const dxEdge = (ex - Math.abs(p.x - cx)) * pushLeft;
        const dyEdge = (ey - Math.abs(p.y - cy)) * pushUp;
        if (Math.abs(dxEdge) < Math.abs(dyEdge)) p.x += dxEdge;
        else p.y += dyEdge;
      }
      p.x = Math.max(nodeW / 2 + 18, Math.min(W - nodeW / 2 - 18, p.x));
      p.y = Math.max(nodeH / 2 + 18, Math.min(H - nodeH / 2 - 18, p.y));
    };
    const relax = (items: Array<{ node: GraphNode; x: number; y: number }>) => {
      const pts = items.map((p) => ({ ...p }));
      for (const p of pts) clampPoint(p);
      for (let iter = 0; iter < 60; iter += 1) {
        let moved = false;
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const a = pts[i]!;
            const b = pts[j]!;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            if (dx === 0 && dy === 0) { dx = (j % 2 === 0 ? 1 : -1); dy = (i % 2 === 0 ? -1 : 1); }
            const minDx = nodeW + padX;
            const minDy = nodeH + padY;
            const overlapX = minDx - Math.abs(dx);
            const overlapY = minDy - Math.abs(dy);
            if (overlapX > 0 && overlapY > 0) {
              moved = true;
              // Push apart on the cheaper axis, with a small nudge on the other
              // to avoid re-colliding in the next pass.
              if (overlapX < overlapY) {
                const shift = overlapX / 2 + 1;
                const s = dx === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dx);
                a.x -= shift * s;
                b.x += shift * s;
                a.y -= Math.sign(dy || (i % 2 === 0 ? -1 : 1)) * 0.5;
                b.y += Math.sign(dy || (i % 2 === 0 ? -1 : 1)) * 0.5;
              } else {
                const shift = overlapY / 2 + 1;
                const s = dy === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dy);
                a.y -= shift * s;
                b.y += shift * s;
                a.x -= Math.sign(dx || (j % 2 === 0 ? 1 : -1)) * 0.5;
                b.x += Math.sign(dx || (j % 2 === 0 ? 1 : -1)) * 0.5;
              }
            }
          }
        }
        for (const p of pts) clampPoint(p);
        if (!moved) break;
      }
      // Final deterministic pass: if anything still overlaps (after clamping
      // pushed nodes back), force-separate by vertical stacking.
      for (let pass = 0; pass < 8; pass += 1) {
        let any = false;
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const a = pts[i]!;
            const b = pts[j]!;
            const overlapX = nodeW + padX - Math.abs(b.x - a.x);
            const overlapY = nodeH + padY - Math.abs(b.y - a.y);
            if (overlapX > 0 && overlapY > 0) {
              any = true;
              b.y += overlapY + 2;
              clampPoint(b);
            }
          }
        }
        if (!any) break;
      }
      return pts;
    };

    if (dense) {
      // Grid of slots around the center, nearest first, so the most important
      // children (they arrive sorted) sit closest to the node they belong to.
      const slots: { x: number; y: number }[] = [];
      for (let row = 0; row < 13; row += 1) {
        for (let col = 0; col < 5; col += 1) {
          const x = 110 + col * ((W - 220) / 4);
          const y = 36 + row * ((H - 72) / 12);
          if (Math.abs(x - cx) < 360 && y > cy - H * 0.19 && y < cy + H * 0.22) continue;
          slots.push({ x, y });
        }
      }
      slots.sort(
        (a, b) => Math.hypot((a.x - cx) / 1.4, a.y - cy) - Math.hypot((b.x - cx) / 1.4, b.y - cy),
      );
      return relax(
    children.slice(0, Math.min(slots.length, MAX_RENDERED)).map((child, i) => ({ node: child, ...slots[i]! })),
  );
    }
    const n = Math.max(children.length, 1);
    const radiusX = Math.min(n > 8 ? 540 : 470, W * 0.41);
    const radiusY = Math.min(n > 8 ? 380 : 330, H * 0.43);

    return relax(
      children.map((child, i) => {
        const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
        return {
          node: child,
          x: cx + Math.cos(angle) * radiusX,
          y: cy + Math.sin(angle) * radiusY,
        };
      }),
    );
  }, [children, cx, cy, dense, W, H]);
  const hiddenCount = children.length - points.length;

  return (
    <div ref={frameRef} className="relative h-full w-full overflow-hidden select-none">
      <svg viewBox={`0 0 ${W} ${H}`} className="relative h-full w-full" role="img">
        <defs>
          <radialGradient id="haloGrad">
            <stop offset="0%" stopColor={kindColor[center.kind]} stopOpacity="0.4" />
            <stop offset="100%" stopColor={kindColor[center.kind]} stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={cx} cy={cy} r={210} fill="url(#haloGrad)" className="animate-halo" />

        {points.map((p, i) => {
          const active = hovered === p.node.id || selectedId === p.node.id;
          return (
            <line
              key={`e-${p.node.id}`}
              x1={cx}
              y1={cy}
              x2={p.x}
              y2={p.y}
              pathLength={1}
              strokeDasharray={1}
              style={{
                strokeDashoffset: mounted ? 0 : 1,
                transition: `stroke-dashoffset 450ms ease-out ${i * 30}ms, stroke-opacity 300ms ease-out`,
              }}
              stroke={active ? kindColor[childKind] : "var(--input)"}
              strokeWidth={active ? 1.5 : 1}
              strokeOpacity={active ? 0.7 : 0.45}
              className="nykst-spoke"
            />
          );
        })}

        {/* Center node — keyed by center so the entrance + ripple replay on
            every domain/subdomain drill-down. */}
        <g key={center.id} className="animate-node-in" style={{ transformOrigin: `${cx}px ${cy}px` }}>
          <circle
            key={`ripple-${center.id}`}
            cx={cx}
            cy={cy}
            r={84}
            fill="none"
            stroke={kindColor[center.kind]}
            strokeWidth={1.5}
            className="nykst-drill-ripple"
          />
          <circle
            cx={cx}
            cy={cy}
            r={84}
            fill="var(--card)"
            stroke={kindColor[center.kind]}
            strokeWidth={1.5}
            strokeOpacity={0.8}
          />
          {/* One hairline halo marks the root of the view. A dashed ring read
              as decoration; a faint solid ring reads as a boundary. */}
          <circle cx={cx} cy={cy} r={100} fill="none" stroke="var(--border)" strokeWidth={1} />
          <text
            x={cx}
            y={cy - 6}
            textAnchor="middle"
            className="fill-foreground text-[18px] font-bold tracking-tight"
          >
            {truncate(center.label, 16)}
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
            {truncate(techLine(center), 68)}
          </text>

          {/* Inspect control: opens the Core 5 Pillars for this node. */}
          <g
            transform={`translate(${cx + 42}, ${cy - 38})`}
            className="group/inspector cursor-pointer"
            onClick={() => onInspect(center)}
          >
            <title>Open core 5 pillars</title>
            <circle
              cx={0}
              cy={0}
              r={10}
              fill="var(--surface-2)"
              stroke={kindColor[center.kind]}
              strokeWidth={1.2}
              className="transition-transform group-hover/inspector:scale-110"
            />
            <text
              x={0}
              y={3.5}
              textAnchor="middle"
              className="fill-primary text-[10px] font-serif font-bold italic"
            >
              i
            </text>
          </g>
        </g>

        {/* Surrounding circular nodes */}
        {points.map((p, i) => {
          const active = hovered === p.node.id || selectedId === p.node.id;
          const w = dense ? 200 : 260;
          const h = dense ? 46 : 56;
          // With the ^ badge present, leave it clear of the label/sub lines.
          const labelMax = dense ? (onDependencies ? 14 : 17) : 20;
          const subMax = dense ? (onDependencies ? 20 : 26) : onDependencies ? 28 : 34;
          return (
            <g
              key={p.node.id}
              transform={`translate(${mounted ? p.x : cx}, ${mounted ? p.y : cy})`}
              className="transition-transform duration-500 ease-out group"
              style={{ transitionDelay: `${i * 30}ms`, opacity: mounted ? 1 : 0 }}
              onMouseEnter={() => setHovered(p.node.id)}
              onMouseLeave={() => setHovered(null)}
            >
              {/* Entrance spring (scale in with stagger) + hover lift */}
              <g
                style={{
                  transform: mounted ? "scale(1)" : "scale(0.8)",
                  transformBox: "fill-box",
                  transformOrigin: "center",
                  transition: `transform 520ms cubic-bezier(0.34, 1.45, 0.64, 1) ${i * 30}ms`,
                }}
              >
                <g
                  className="transition-transform duration-200 ease-out"
                  style={{
                    transform: mounted && active ? "scale(1.03)" : "scale(1)",
                    transformBox: "fill-box",
                    transformOrigin: "center",
                  }}
                >
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                rx={12}
                fill={active ? "var(--surface-2)" : "var(--surface)"}
                stroke={active ? kindColor[childKind] : "var(--border)"}
                strokeWidth={active ? 2 : 1}
                className="transition-all duration-300 shadow-lg cursor-pointer"
                onClick={() => onSelect(p.node)}
              />
              <circle
                cx={-w / 2 + 18}
                cy={-4}
                r={4}
                fill={kindColor[p.node.kind]}
                className="cursor-pointer"
                onClick={() => onSelect(p.node)}
              />
              <text
                x={-w / 2 + 32}
                y={-2}
                className="fill-foreground text-[12px] font-semibold tracking-tight cursor-pointer"
                onClick={() => onSelect(p.node)}
              >
                {truncate(p.node.label, labelMax)}
              </text>
              {nodeSignals?.[p.node.id]?.score !== undefined && (
                <circle
                  cx={w / 2 - 40}
                  cy={-4}
                  r={3.5}
                  fill={healthColor(nodeSignals[p.node.id]!.score!)}
                  className="cursor-pointer"
                  onClick={() => onSelect(p.node)}
                >
                  <title>
                    {`Health ${nodeSignals[p.node.id]!.score} ┬╖ ${nodeSignals[p.node.id]!.label ?? ""}${
                      nodeSignals[p.node.id]!.accuracy === undefined ||
                      nodeSignals[p.node.id]!.accuracy === null
                        ? ""
                        : ` ┬╖ ${nodeSignals[p.node.id]!.accuracy}% predicted accurately`
                    }`}
                  </title>
                </circle>
              )}
              <text
                x={-w / 2 + 32}
                y={14}
                className="fill-muted-foreground font-mono text-[9px] cursor-pointer transition-opacity duration-150"
                style={{ opacity: compactCards && !active ? 0 : 1 }}
                onClick={() => onSelect(p.node)}
              >
                {truncate(techLine(p.node), subMax)}
              </text>

              {/* Optional '^' dependencies badge, right of the 'i' badge (team graph) */}
              {onDependencies && (
                <g
                  transform={`translate(${w / 2 - 24}, 0)`}
                  className="cursor-pointer group/info"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDependencies(p.node);
                  }}
                >
                  <title>Show dependencies — impact dossier</title>
                  <circle
                    cx={0}
                    cy={0}
                    r={11}
                    fill="transparent"
                  />
                  <circle
                    cx={0}
                    cy={0}
                    r={9}
                    fill="var(--surface-2)"
                    stroke={kindColor[childKind]}
                    strokeWidth={1}
                    className="transition-transform group-hover/info:scale-110"
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    className="fill-primary text-[11px] font-bold"
                  >
                    ^
                  </text>
                </g>
              )}

              {/* 'i' inspect badge (opens core 5 pillars) */}
              <g
                transform={`translate(${w / 2 - (onDependencies ? 52 : 24)}, 0)`}
                className="cursor-pointer group/info"
                onClick={(e) => {
                  e.stopPropagation();
                  onInspect(p.node);
                }}
              >
                <title>Open core 5 pillars</title>
                <circle
                  cx={0}
                  cy={0}
                  r={10}
                  fill="var(--surface-2)"
                  stroke={kindColor[childKind]}
                  strokeWidth={1.2}
                  className="transition-transform group-hover/info:scale-110"
                />
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  className="fill-primary text-[10px] font-serif font-bold italic"
                >
                  i
                </text>
                </g>
                </g>
              </g>
            </g>
          );
        })}
        {hiddenCount > 0 && (
          <text
            x={cx}
            y={H - 8}
            textAnchor="middle"
            className="fill-muted-foreground font-mono text-[11px]"
          >
            +{hiddenCount} more ΓÇö see the system tree
          </text>
        )}
      </svg>
    </div>
  );
}

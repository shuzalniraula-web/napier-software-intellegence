import { useState, useEffect, useMemo, useRef } from "react";
import { Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { GraphNode, NodeKind } from "@/lib/graph-data";
import {
  CARD_H,
  CARD_W,
  clampView,
  fitScale,
  layoutRadial,
  type ViewTransform,
} from "@/lib/graph-layout";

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

function truncate(s: string, max: number) {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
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
      return `${node.detail?.loc ?? 0} LOC · ${importers} · ${node.blast.level} impact`;
    const files = node.analysisRef.paths.length;
    return `${files} file${files === 1 ? "" : "s"} · ${importers} · ${node.blast.level} impact`;
  }
  if (!node.expandable && node.detail)
    return `${node.detail.language} · ${node.detail.loc} LOC · ${node.detail.path}`;
  return `${repoOf(node)} · ${node.language ?? "TypeScript"} · ${node.blast.services} svc · ${node.dependencies.length}↑ ${node.dependents.length}↓`;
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
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 1200, height: 820 });
  const [userView, setUserView] = useState<ViewTransform | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; view: ViewTransform } | null>(null);

  useEffect(() => {
    setMounted(false);
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, [center.id]);

  // A new graph scope resets the user's pan/zoom back to fit.
  useEffect(() => {
    setUserView(null);
  }, [center.id, children.length]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) setSize({ width: rect.width, height: rect.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitK = useMemo(() => {
    const layout = layoutRadial(children.length, size);
    return fitScale(layout, size);
  }, [children.length, size]);

  const layout = useMemo(() => layoutRadial(children.length, size), [children.length, size]);

  const points = useMemo(
    () =>
      children.slice(0, layout.points.length).map((child, i) => ({
        node: child,
        ...(layout.points[i] as { x: number; y: number }),
      })),
    [children, layout],
  );
  const hiddenCount = layout.hidden.length;

  const view: ViewTransform =
    userView ??
    (() => {
      const t = fitScale(layout, size);
      return { k: t, x: size.width / 2, y: size.height / 2 };
    })();
  void fitK;

  const applyView = (next: ViewTransform) => setUserView(clampView(next, size));

  const onWheel = (e: React.WheelEvent) => {
    const factor = Math.exp(-e.deltaY * 0.0012);
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const nextK = Math.min(2.5, Math.max(0.25, view.k * factor));
    const ratio = nextK / view.k;
    applyView({
      k: nextK,
      x: px - (px - view.x) * ratio,
      y: py - (py - view.y) * ratio,
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, view: { ...view } };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    applyView({
      k: drag.view.k,
      x: drag.view.x + (e.clientX - drag.startX),
      y: drag.view.y + (e.clientY - drag.startY),
    });
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  const transform = `translate(${view.x}, ${view.y}) scale(${view.k})`;

  return (
    <div
      ref={frameRef}
      className="relative h-full w-full touch-none overflow-hidden select-none"
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="pointer-events-none absolute inset-0 bg-grid" />
      <svg
        width={size.width}
        height={size.height}
        className="relative block"
        role="img"
        aria-label={`System map for ${center.label}`}
      >
        <defs>
          <radialGradient id="haloGrad">
            <stop offset="0%" stopColor={kindColor[center.kind]} stopOpacity="0.35" />
            <stop offset="100%" stopColor={kindColor[center.kind]} stopOpacity="0" />
          </radialGradient>
        </defs>

        <g transform={transform}>
          <circle cx={0} cy={0} r={210} fill="url(#haloGrad)" className="animate-halo" />

          {points.map((p) => {
            const active = hovered === p.node.id || selectedId === p.node.id;
            return (
              <line
                key={`e-${p.node.id}`}
                x1={0}
                y1={0}
                x2={mounted ? p.x : 0}
                y2={mounted ? p.y : 0}
                stroke={active ? kindColor[childKind] : "var(--input)"}
                strokeWidth={active ? 1.5 : 1}
                strokeOpacity={active ? 0.7 : 0.45}
                className="transition-all duration-300"
              />
            );
          })}

          {/* Center node: title + kind inside the circle; the inspect
              action is a compact single-line pill BELOW the circle —
              never a tall box cutting across it. */}
          <g className="animate-node-in">
            <circle
              cx={0}
              cy={0}
              r={84}
              fill="var(--card)"
              stroke={kindColor[center.kind]}
              strokeWidth={1.5}
              strokeOpacity={0.8}
            />
            <circle cx={0} cy={0} r={100} fill="none" stroke="var(--border)" strokeWidth={1} />
            <text
              x={0}
              y={-2}
              textAnchor="middle"
              className="fill-foreground text-[17px] font-bold tracking-tight"
            >
              {truncate(center.label, 15)}
            </text>
            <text
              x={0}
              y={20}
              textAnchor="middle"
              className="fill-primary font-mono text-[11px] font-semibold tracking-normal"
            >
              {center.kind}
            </text>
            <g
              transform="translate(0, 112)"
              className="cursor-pointer group"
              onClick={() => onInspect(center)}
            >
              <rect
                x={-62}
                y={-13}
                width={124}
                height={26}
                rx={13}
                fill="var(--card)"
                fillOpacity={0.96}
                stroke="var(--border)"
                strokeWidth={1}
                className="transition-colors group-hover:[stroke:var(--input)]"
              />
              <text
                x={0}
                y={3.5}
                textAnchor="middle"
                className="fill-foreground font-mono text-[10px]"
              >
                Inspect details
              </text>
            </g>
          </g>

          {/* Surrounding cards: fixed CARD_W x CARD_H, text clamped to fit */}
          {points.map((p, i) => {
            const active = hovered === p.node.id || selectedId === p.node.id;
            const label = truncate(p.node.label, 24);
            const meta = truncate(techLine(p.node), 42);
            return (
              <g
                key={p.node.id}
                transform={`translate(${mounted ? p.x : 0}, ${mounted ? p.y : 0})`}
                className="transition-transform duration-500 ease-out group"
                style={{ transitionDelay: `${Math.min(i * 30, 300)}ms`, opacity: mounted ? 1 : 0 }}
                onMouseEnter={() => setHovered(p.node.id)}
                onMouseLeave={() => setHovered(null)}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <rect
                  x={-CARD_W / 2}
                  y={-CARD_H / 2}
                  width={CARD_W}
                  height={CARD_H}
                  rx={10}
                  fill={active ? "var(--surface-2)" : "var(--surface)"}
                  stroke={active ? kindColor[childKind] : "var(--border)"}
                  strokeWidth={active ? 2 : 1}
                  className="shadow-lg cursor-pointer transition-colors"
                  onClick={() => onSelect(p.node)}
                >
                  <title>{`${p.node.label} — ${techLine(p.node)}`}</title>
                </rect>
                <circle
                  cx={-CARD_W / 2 + 16}
                  cy={-8}
                  r={4}
                  fill={kindColor[p.node.kind]}
                  className="cursor-pointer"
                  onClick={() => onSelect(p.node)}
                />
                <text
                  x={-CARD_W / 2 + 28}
                  y={-4}
                  className="fill-foreground cursor-pointer text-[12px] font-semibold tracking-tight"
                  onClick={() => onSelect(p.node)}
                >
                  {label}
                </text>
                {nodeSignals?.[p.node.id]?.score !== undefined && (
                  <circle
                    cx={CARD_W / 2 - 34}
                    cy={-8}
                    r={3.5}
                    fill={healthColor(nodeSignals[p.node.id]!.score!)}
                    className="cursor-pointer"
                    onClick={() => onSelect(p.node)}
                  >
                    <title>
                      {`Health ${nodeSignals[p.node.id]!.score} · ${nodeSignals[p.node.id]!.label ?? ""}${
                        nodeSignals[p.node.id]!.accuracy === undefined ||
                        nodeSignals[p.node.id]!.accuracy === null
                          ? ""
                          : ` · ${nodeSignals[p.node.id]!.accuracy}% predicted accurately`
                      }`}
                    </title>
                  </circle>
                )}
                <text
                  x={-CARD_W / 2 + 16}
                  y={16}
                  className="fill-muted-foreground cursor-pointer font-mono text-[9px]"
                  onClick={() => onSelect(p.node)}
                >
                  {meta}
                </text>
                <g
                  transform={`translate(${CARD_W / 2 - 22}, 0)`}
                  className="cursor-pointer group/info"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspect(p.node);
                  }}
                >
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
                    className="fill-primary font-serif text-[10px] font-bold italic"
                  >
                    i
                  </text>
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {technical && (
        <p className="text-muted-foreground pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 font-mono text-[10px] whitespace-nowrap">
          {truncate(techLine(center), 72)}
        </p>
      )}

      {hiddenCount > 0 && (
        <p className="text-muted-foreground pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 font-mono text-[11px]">
          +{hiddenCount} more — see the system tree
        </p>
      )}

      <button
        type="button"
        onClick={() => setUserView(null)}
        className="border-border bg-card/90 text-muted-foreground hover:text-foreground absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium backdrop-blur transition-colors"
        aria-label="Fit graph to view"
      >
        <Maximize2 className="size-3.5" /> Fit to view
      </button>
    </div>
  );
}

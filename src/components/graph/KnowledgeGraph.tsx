import { useEffect, useMemo, useRef, useState } from "react";
import type { GraphNode } from "@/lib/graph-data";

/**
 * Two-level knowledge graph: a center circle, a ring of group pills around
 * it, and — when a group is opened — its members fanning out as dots.
 * Selecting a member lights its real connections and dims everything else.
 * Used for both Team Workspace views (owners→repos, categories→members);
 * the caller supplies rings/dots with already-derived real edges.
 */

export type KnowledgeItem = { key: string; label: string };
export type KnowledgeDot = {
  key: string;
  label: string;
  meta: string;
  leftTitle: string;
  left: KnowledgeItem[];
  rightTitle: string;
  right: KnowledgeItem[];
  graphNode: GraphNode;
};
export type KnowledgeRing = {
  id: string;
  label: string;
  meta: string;
  graphNode: GraphNode;
  dots: KnowledgeDot[];
};

type Pos = { x: number; y: number };

function truncate(s: string, max: number) {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function KnowledgeGraph({
  centerLabel,
  centerSub,
  rings,
  onOpenNode,
  onInspectNode,
}: {
  centerLabel: string;
  centerSub: string;
  rings: KnowledgeRing[];
  onOpenNode: (node: GraphNode) => void;
  onInspectNode: (node: GraphNode) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandAll, setExpandAll] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedRingId, setSelectedRingId] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [aspect, setAspect] = useState(1.5);

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, [centerLabel]);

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

  const dotIndex = useMemo(() => {
    const byKey = new Map<string, { dot: KnowledgeDot; ring: KnowledgeRing }>();
    for (const ring of rings)
      for (const dot of ring.dots) if (!byKey.has(dot.key)) byKey.set(dot.key, { dot, ring });
    return byKey;
  }, [rings]);

  const selected = selectedKey ? dotIndex.get(selectedKey) : undefined;
  const connectedKeys = useMemo(() => {
    if (!selected) return new Set<string>();
    const keys = new Set<string>([selected.dot.key]);
    for (const item of [...selected.dot.left, ...selected.dot.right]) keys.add(item.key);
    return keys;
  }, [selected]);

  const isExpanded = (ringId: string) => {
    if (expandAll) return true;
    if (expanded.has(ringId)) return true;
    // Rings holding the selection or its connections open automatically.
    if (selected) {
      if (selected.ring.id === ringId) return true;
      if (selected.dot.left.some((i) => dotIndex.get(i.key)?.ring.id === ringId)) return true;
      if (selected.dot.right.some((i) => dotIndex.get(i.key)?.ring.id === ringId)) return true;
    }
    return false;
  };

  const selectDot = (key: string) => {
    const hit = dotIndex.get(key);
    if (!hit) return;
    setSelectedKey(key);
    setSelectedRingId(hit.ring.id);
    setExpanded((prev) => new Set(prev).add(hit.ring.id));
  };

  const clickRing = (ring: KnowledgeRing) => {
    const open = isExpanded(ring.id);
    if (open && selectedRingId === ring.id && !selectedKey) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(ring.id);
        return next;
      });
      setExpandAll(false);
      setSelectedRingId(null);
      return;
    }
    setExpandAll(false);
    setExpanded((prev) => new Set(prev).add(ring.id));
    setSelectedRingId(ring.id);
    setSelectedKey(null);
  };

  const reset = () => {
    setExpanded(new Set());
    setExpandAll(false);
    setSelectedKey(null);
    setSelectedRingId(null);
    setQuery("");
  };

  const onSearch = (value: string) => {
    setQuery(value);
    const q = value.trim().toLowerCase();
    if (!q) return;
    const hit = rings
      .flatMap((ring) => ring.dots.map((dot) => ({ dot, ring })))
      .find(({ dot }) => dot.label.toLowerCase().includes(q));
    if (hit) selectDot(hit.dot.key);
  };

  // Cap the viewBox so text/dots render at a readable scale in the
  // workspace canvas area (~900px wide), not shrunk from a 1900-unit box.
  const W = Math.round(Math.min(1150, Math.max(900, 760 * aspect)));
  const H = Math.round(Math.min(880, Math.max(540, W / Math.max(aspect, 0.2))));
  const cx = W / 2;
  const cy = H / 2;
  const n = Math.max(rings.length, 1);
  // Compact ring like the reference: pills sit close to the center with
  // generous empty margin, never clipped at the edges.
  const ringRX = Math.min(W * 0.2, 290);
  const ringRY = Math.min(H * 0.24, 205);

  const ringPos = (i: number): Pos => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    return { x: cx + Math.cos(angle) * ringRX, y: cy + Math.sin(angle) * ringRY };
  };

  const dotPositions = useMemo(() => {
    const map = new Map<string, Pos>();
    rings.forEach((ring, ri) => {
      if (!isExpanded(ring.id)) return;
      const base = ringPos(ri);
      const angle = (ri / n) * Math.PI * 2 - Math.PI / 2;
      const dots = ring.dots.slice(0, 60);
      // Tight grape cluster hugging the pill, as in the reference.
      const step = Math.min(0.34, 1.05 / Math.max(1, dots.length));
      dots.forEach((dot, di) => {
        const a = angle + (di - (dots.length - 1) / 2) * step;
        const dist = 40 + (di % 3) * 13;
        map.set(dot.key, {
          x: cx + Math.cos(a) * (ringRX + dist),
          y: cy + Math.sin(a) * (ringRY + dist * 0.85),
        });
        void base;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return map;
  }, [rings, expanded, expandAll, selectedKey, W, H, aspect]);

  const selectedRing = rings.find((r) => r.id === selectedRingId);
  const panelDot = selected?.dot;
  const panelRing = selectedRing;
  const dimmed = (key: string) => selectedKey !== null && !connectedKeys.has(key);
  const ringDimmed = (ring: KnowledgeRing) =>
    selectedKey !== null &&
    !connectedKeys.has(ring.id) &&
    !ring.dots.some((d) => connectedKeys.has(d.key));

  const renderItem = (item: KnowledgeItem) => {
    const hit = dotIndex.get(item.key);
    if (!hit)
      return (
        <span
          key={`${item.key}-${item.label}`}
          className="border-border/70 bg-surface-2 text-foreground/80 inline-flex rounded-full border px-3 py-1 text-[12px]"
        >
          {item.label}
        </span>
      );
    return (
      <button
        key={`${item.key}-${item.label}`}
        type="button"
        onClick={() => selectDot(item.key)}
        className="border-border/70 bg-surface-2 hover:bg-primary/15 hover:text-primary inline-flex rounded-full border px-3 py-1 text-[12px] transition-colors"
      >
        {item.label}
      </button>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-1 pb-3">
        <input
          value={query}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Find a repository or member…"
          aria-label="Find in graph"
          className="border-border bg-surface focus-visible:border-primary/60 w-56 rounded-full border px-3.5 py-1.5 text-xs outline-none"
        />
        <button
          type="button"
          onClick={() => setExpandAll((v) => !v)}
          className="border-border bg-surface hover:border-primary/40 rounded-full border px-3.5 py-1.5 text-xs transition-colors"
        >
          {expandAll ? "Collapse all" : "Expand all"}
        </button>
        <button
          type="button"
          onClick={reset}
          className="border-border bg-surface hover:border-primary/40 rounded-full border px-3.5 py-1.5 text-xs transition-colors"
        >
          Reset
        </button>
      </div>

      <div ref={frameRef} className="relative min-h-0 flex-1 select-none">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img" aria-label={centerLabel}>
          {/* center -> ring lines */}
          {rings.map((ring, i) => {
            const p = ringPos(i);
            return (
              <line
                key={`l-${ring.id}`}
                x1={cx}
                y1={cy}
                x2={mounted ? p.x : cx}
                y2={mounted ? p.y : cy}
                style={{
                  stroke: "color-mix(in oklab, var(--foreground) 18%, transparent)",
                }}
                strokeWidth={1}
                strokeOpacity={ringDimmed(ring) ? 0.25 : 0.8}
                className="transition-all duration-500"
              />
            );
          })}

          {/* dependency edges for the selected dot */}
          {selected &&
            [...selected.dot.left, ...selected.dot.right].map((item) => {
              const from = dotPositions.get(selected.dot.key);
              const to = dotPositions.get(item.key);
              if (!from || !to) return null;
              const midX = (from.x + to.x) / 2;
              const midY = (from.y + to.y) / 2 - Math.hypot(to.x - from.x, to.y - from.y) * 0.08;
              return (
                <path
                  key={`e-${item.key}`}
                  d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`}
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth={1.5}
                  strokeOpacity={0.75}
                />
              );
            })}

          {/* ring -> dot lines */}
          {rings.map((ring, ri) => {
            if (!isExpanded(ring.id)) return null;
            const p = ringPos(ri);
            return ring.dots.slice(0, 60).map((dot) => {
              const dp = dotPositions.get(dot.key);
              if (!dp) return null;
              return (
                <line
                  key={`dl-${dot.key}`}
                  x1={p.x}
                  y1={p.y}
                  x2={dp.x}
                  y2={dp.y}
                  style={{
                    stroke: "color-mix(in oklab, var(--foreground) 14%, transparent)",
                  }}
                  strokeWidth={1}
                  strokeOpacity={dimmed(dot.key) ? 0.2 : 0.65}
                />
              );
            });
          })}

          {/* dots */}
          {rings.map(
            (ring) =>
              isExpanded(ring.id) &&
              ring.dots.slice(0, 60).map((dot, di) => {
                const dp = dotPositions.get(dot.key);
                if (!dp) return null;
                const isSel = selectedKey === dot.key;
                const isConn = connectedKeys.has(dot.key);
                return (
                  <g
                    key={dot.key}
                    transform={`translate(${mounted ? dp.x : cx}, ${mounted ? dp.y : cy})`}
                    className="transition-transform duration-500 ease-out"
                    style={{ transitionDelay: `${di * 15}ms`, opacity: mounted ? 1 : 0 }}
                    onMouseEnter={() => setHoverKey(dot.key)}
                    onMouseLeave={() => setHoverKey(null)}
                    onClick={() => selectDot(dot.key)}
                  >
                    <circle
                      cx={0}
                      cy={0}
                      r={isSel ? 6 : isConn && selectedKey ? 5 : 4.2}
                      fill={dimmed(dot.key) ? "var(--border)" : "var(--primary)"}
                      fillOpacity={dimmed(dot.key) ? 0.5 : 1}
                      className="cursor-pointer"
                    />
                    <text
                      x={dp.x < cx ? -8 : 8}
                      y={3.5}
                      textAnchor={dp.x < cx ? "end" : "start"}
                      className={
                        isSel || hoverKey === dot.key
                          ? "fill-foreground font-mono text-[11px] cursor-pointer"
                          : selectedKey !== null && isConn
                            ? "fill-foreground/80 font-mono text-[10px] cursor-pointer"
                            : "fill-muted-foreground font-mono text-[9.5px] cursor-pointer"
                      }
                    >
                      {truncate(dot.label, 22)}
                    </text>
                  </g>
                );
              }),
          )}

          {/* center */}
          <g
            className="animate-node-in cursor-pointer"
            style={{ transformOrigin: `${cx}px ${cy}px` }}
            onClick={reset}
            opacity={selectedKey ? 0.75 : 1}
          >
            <circle cx={cx} cy={cy} r={50} fill="var(--primary)" />
            <text
              x={cx}
              y={cy - 6}
              textAnchor="middle"
              className="fill-primary-foreground text-[17px] font-bold tracking-tight"
            >
              {truncate(centerLabel, 16)}
            </text>
            {centerSub
              .split("·")
              .map((part) => part.trim())
              .filter(Boolean)
              .slice(0, 2)
              .map((part, i) => (
                <text
                  key={part}
                  x={cx}
                  y={cy + 9 + i * 11}
                  textAnchor="middle"
                  className="fill-primary-foreground/85 font-mono text-[9.5px]"
                >
                  {truncate(part, 15)}
                </text>
              ))}
          </g>

          {/* ring pills */}
          {rings.map((ring, i) => {
            const p = ringPos(i);
            const w = Math.min(180, Math.max(88, ring.label.length * 6 + 36));
            const open = isExpanded(ring.id);
            const isSel = selectedRingId === ring.id;
            return (
              <g
                key={ring.id}
                transform={`translate(${mounted ? p.x : cx}, ${mounted ? p.y : cy})`}
                className="transition-transform duration-500 ease-out cursor-pointer"
                style={{
                  opacity: mounted ? (ringDimmed(ring) ? 0.35 : 1) : 0,
                  filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.3))",
                }}
                onClick={() => clickRing(ring)}
              >
                <rect
                  x={-w / 2}
                  y={-14}
                  width={w}
                  height={28}
                  rx={14}
                  style={{
                    fill: "color-mix(in oklab, var(--foreground) 9%, var(--surface))",
                    stroke: isSel
                      ? "var(--primary)"
                      : "color-mix(in oklab, var(--foreground) 22%, transparent)",
                  }}
                  strokeWidth={isSel ? 1.5 : 1}
                />
                <text
                  x={-w / 2 + 12}
                  y={4.5}
                  className="fill-foreground text-[12.5px] font-medium"
                >
                  {truncate(ring.label, 24)}
                </text>
                <text
                  x={w / 2 - 10}
                  y={4.5}
                  textAnchor="end"
                  className="fill-muted-foreground font-mono text-[11px]"
                >
                  {ring.dots.length}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* selection panel — the reference bottom sheet, plain (no box) */}
      {(panelDot || panelRing) && (
        <div className="border-border/60 bg-surface/60 mt-2 shrink-0 rounded-2xl border px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-base font-semibold tracking-tight">
                {panelDot ? panelDot.label : panelRing!.label}
              </p>
              <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                {panelDot ? panelDot.meta : panelRing!.meta}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-4">
              {panelDot &&
                panelDot.graphNode.kind === "service" &&
                panelDot.graphNode.repo && (
                  <button
                    type="button"
                    onClick={() => onOpenNode(panelDot.graphNode)}
                    className="text-primary text-[11px] font-medium hover:underline"
                  >
                    Open repo graph
                  </button>
                )}
              <button
                type="button"
                onClick={() =>
                  onInspectNode(panelDot ? panelDot.graphNode : panelRing!.graphNode)
                }
                className="text-muted-foreground hover:text-foreground text-[11px] hover:underline"
              >
                Inspect
              </button>
            </div>
          </div>

          {panelDot ? (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-primary font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
                  {panelDot.leftTitle}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  {panelDot.left.length ? (
                    panelDot.left.map(renderItem)
                  ) : (
                    <span className="text-muted-foreground text-[12px]">None recorded</span>
                  )}
                </div>
              </div>
              <div>
                <p className="text-primary font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
                  {panelDot.rightTitle}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  {panelDot.right.length ? (
                    panelDot.right.map(renderItem)
                  ) : (
                    <span className="text-muted-foreground text-[12px]">None recorded</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            panelRing && (
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
                {panelRing.dots.slice(0, 24).map((dot) => (
                  <button
                    key={dot.key}
                    type="button"
                    onClick={() => selectDot(dot.key)}
                    className="border-border/70 bg-surface-2 hover:bg-primary/15 hover:text-primary inline-flex rounded-full border px-3 py-1 text-[12px] transition-colors"
                  >
                    {dot.label}
                  </button>
                ))}
                {panelRing.dots.length > 24 && (
                  <span className="text-muted-foreground text-[12px]">
                    +{panelRing.dots.length - 24} more — click the dots or search
                  </span>
                )}
                {!panelRing.dots.length && (
                  <span className="text-muted-foreground text-[12px]">Nothing inside yet.</span>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

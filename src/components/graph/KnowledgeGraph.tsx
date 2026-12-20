import { useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Code,
  Expand,
  Frame,
  GitBranch,
  History,
  Layers,
  RotateCcw,
  Search,
  User,
  Users,
} from "lucide-react";
import type { GraphNode } from "@/lib/graph-data";

/**
 * Two-level knowledge graph matching the reference design: glowing hub
 * center, owner/team cards on a ring, member pills clustered around each
 * opened card, curved connection edges on selection, and a bottom sheet
 * with Depends on / Used by columns. All content is caller-supplied real
 * data (rings, dots, badges, pillar cards); this component owns layout
 * and interaction state only.
 */

export type KnowledgeItem = { key: string; label: string };
export type KnowledgePillarId = "code" | "architecture" | "history" | "memory" | "impact";
export type KnowledgePillarCard = {
  id: KnowledgePillarId;
  label: string;
  value: string;
  tone: "blue" | "green" | "amber" | "rose" | "muted";
};
export type KnowledgeDot = {
  key: string;
  label: string;
  meta: string;
  metaLines?: string[] | undefined;
  leftTitle: string;
  left: KnowledgeItem[];
  rightTitle: string;
  right: KnowledgeItem[];
  pillarCards?: KnowledgePillarCard[] | undefined;
  impactText?: string | undefined;
  graphNode: GraphNode;
  /** Next-level members (subdomain/micro pills), shown when expanded. */
  children?: KnowledgeDot[] | undefined;
};
export type KnowledgeBadge = { label: string; tone: "red" | "amber" | "green" };
export type KnowledgeRingPanel = {
  meta: string;
  metaLines?: string[];
  leftTitle: string;
  left: KnowledgeItem[];
  rightTitle: string;
  right: KnowledgeItem[];
  pillarCards?: KnowledgePillarCard[];
  impactText?: string;
};
export type KnowledgeRing = {
  id: string;
  /** Canonical key for ring-to-ring edges (e.g. `repo:owner/name`). */
  key?: string;
  label: string;
  sub?: string | undefined;
  meta: string;
  badge?: KnowledgeBadge;
  /** Repo rings carry their own detail panel (selected without a dot). */
  panel?: KnowledgeRingPanel;
  /** Canonical keys this ring connects to (drawn when selected). */
  edges?: string[];
  graphNode: GraphNode;
  dots: KnowledgeDot[];
};

type Pos = { x: number; y: number };

function truncate(s: string, max: number) {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

const PILLAR_ICONS: Record<KnowledgePillarId, typeof Code> = {
  code: Code,
  architecture: Layers,
  history: History,
  memory: Brain,
  impact: GitBranch,
};

const TONE_TEXT: Record<KnowledgePillarCard["tone"], string> = {
  blue: "text-sky-300",
  green: "text-emerald-300",
  amber: "text-amber-300",
  rose: "text-rose-300",
  muted: "text-muted-foreground",
};

const BADGE_STYLE: Record<KnowledgeBadge["tone"], { fill: string; stroke: string; text: string }> = {
  red: { fill: "#3a1620", stroke: "#7f2d3d", text: "#fda4af" },
  amber: { fill: "#33270d", stroke: "#92600a", text: "#fcd34d" },
  green: { fill: "#0e2f24", stroke: "#166e4b", text: "#6ee7b7" },
};

export function KnowledgeGraph({
  centerLabel,
  centerSub,
  centerBadge,
  hubLabel,
  view,
  onViewChange,
  rings,
  onOpenNode,
  onInspectNode,
  onInspectPillar,
}: {
  centerLabel: string;
  centerSub: string;
  centerBadge?: string;
  hubLabel?: string;
  view?: "repo" | "system";
  onViewChange?: (view: "repo" | "system") => void;
  rings: KnowledgeRing[];
  onOpenNode: (node: GraphNode) => void;
  onInspectNode: (node: GraphNode) => void;
  onInspectPillar?: (node: GraphNode, tab: KnowledgePillarId) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedDots, setExpandedDots] = useState<Set<string>>(new Set());
  const [expandAll, setExpandAll] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedRingId, setSelectedRingId] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [aspect, setAspect] = useState(1.55);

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
    const byKey = new Map<
      string,
      { dot: KnowledgeDot; ring: KnowledgeRing; ancestors: string[] }
    >();
    const walk = (dot: KnowledgeDot, ring: KnowledgeRing, ancestors: string[]) => {
      if (!byKey.has(dot.key)) byKey.set(dot.key, { dot, ring, ancestors });
      for (const child of dot.children ?? []) walk(child, ring, [...ancestors, dot.key]);
    };
    for (const ring of rings) for (const dot of ring.dots) walk(dot, ring, []);
    return byKey;
  }, [rings]);

  const selected = selectedKey ? dotIndex.get(selectedKey) : undefined;
  const connectedKeys = useMemo(() => {
    if (!selected) return new Set<string>();
    const keys = new Set<string>([selected.dot.key, ...selected.ancestors]);
    const walkDown = (d: KnowledgeDot) => {
      for (const child of d.children ?? []) {
        keys.add(child.key);
        walkDown(child);
      }
    };
    walkDown(selected.dot);
    for (const item of [...selected.dot.left, ...selected.dot.right]) keys.add(item.key);
    return keys;
  }, [selected]);

  const isExpanded = (ringId: string) => {
    if (expandAll) return true;
    if (expanded.has(ringId)) return true;
    if (selected) {
      if (selected.ring.id === ringId) return true;
      if (selected.dot.left.some((i) => dotIndex.get(i.key)?.ring.id === ringId)) return true;
      if (selected.dot.right.some((i) => dotIndex.get(i.key)?.ring.id === ringId)) return true;
    }
    return false;
  };

  const selectDot = (key: string, force = false) => {
    // Clicking the selected member again steps back one level (deselect),
    // instead of requiring Reset. Search passes force to always select.
    if (!force && selectedKey === key) {
      setSelectedKey(null);
      return;
    }
    const hit = dotIndex.get(key);
    if (!hit) return;
    setSelectedKey(key);
    setSelectedRingId(hit.ring.id);
    setExpanded((prev) => new Set(prev).add(hit.ring.id));
    setExpandedDots((prev) => {
      const next = new Set(prev);
      for (const ancestor of hit.ancestors) next.add(ancestor);
      if (hit.dot.children?.length) next.add(hit.dot.key);
      return next;
    });
  };

  const handleDotClick = (dot: KnowledgeDot) => {
    // Clicking the selected pill again steps back one level (deselect only,
    // children stay visible so the parent panel context remains).
    if (selectedKey === dot.key) {
      setSelectedKey(null);
      return;
    }
    selectDot(dot.key, true);
  };

  const isDotExpanded = (dot: KnowledgeDot): boolean => {
    if (expandAll || expandedDots.has(dot.key) || selectedKey === dot.key) return true;
    const hasConnectedDescendant = (d: KnowledgeDot): boolean =>
      (d.children ?? []).some(
        (c) => connectedKeys.has(c.key) || hasConnectedDescendant(c),
      );
    return hasConnectedDescendant(dot);
  };

  const stepBack = () => {
    if (selectedKey) {
      setSelectedKey(null);
      return;
    }
    if (selectedRingId) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(selectedRingId);
        return next;
      });
      setExpandAll(false);
      setSelectedRingId(null);
      return;
    }
    reset();
  };

  const clickRing = (ring: KnowledgeRing) => {
    if (isExpanded(ring.id) && selectedRingId === ring.id && !selectedKey) {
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

  const fit = () => {
    setSelectedKey(null);
    setSelectedRingId(null);
  };

  const onSearch = (value: string) => {
    setQuery(value);
    const q = value.trim().toLowerCase();
    if (!q) return;
    const hit = rings
      .flatMap((ring) => ring.dots.map((dot) => ({ dot, ring })))
      .find(({ dot }) => dot.label.toLowerCase().includes(q));
    if (hit) selectDot(hit.dot.key, true);
  };

  // Readable fixed scale (see prior fix): cap viewBox width at 1150 units.
  const W = Math.round(Math.min(1150, Math.max(900, 760 * aspect)));
  const H = Math.round(Math.min(880, Math.max(540, W / Math.max(aspect, 0.2))));
  const cx = W / 2;
  const cy = H / 2;
  const n = Math.max(rings.length, 1);
  // Headroom so expanded clusters always fit inside the viewBox: top/bottom
  // pills must never clip behind the controls or canvas edges.
  const ringRX = Math.min(W * 0.17, 240);
  const ringRY = Math.min(H * 0.17, 160);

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
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const px = -uy;
      const py = ux;
      const dots = ring.dots.slice(0, 24);
      const cols = Math.max(1, Math.ceil(Math.sqrt(dots.length * 1.5)));
      dots.forEach((dot, di) => {
        const col = di % cols;
        const row = Math.floor(di / cols);
        const perp = (col - (cols - 1) / 2) * 118;
        const out = 64 + row * 36;
        map.set(dot.key, {
          x: base.x + ux * out + px * perp,
          y: base.y + uy * out + py * perp,
        });
      });
    });
    // Deeper levels: children fan out around their parent pill, outward
    // away from the hub, in the same tight grid style.
    const placeChildren = (dots: KnowledgeDot[] | undefined, parentPos: Pos): void => {
      if (!dots?.length) return;
      const angle = Math.atan2(parentPos.y - cy, parentPos.x - cx);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const px = -uy;
      const py = ux;
      const cols = Math.max(1, Math.ceil(Math.sqrt(dots.length * 1.5)));
      dots.slice(0, 24).forEach((dot, di) => {
        if (map.has(dot.key)) return;
        const col = di % cols;
        const row = Math.floor(di / cols);
        const perp = (col - (cols - 1) / 2) * 118;
        const out = 58 + row * 34;
        const pos: Pos = {
          x: parentPos.x + ux * out + px * perp,
          y: parentPos.y + uy * out + py * perp,
        };
        map.set(dot.key, pos);
        if (isDotExpanded(dot)) placeChildren(dot.children, pos);
      });
    };
    for (const ring of rings) {
      if (!isExpanded(ring.id)) continue;
      for (const dot of ring.dots) {
        const p = map.get(dot.key);
        if (p && isDotExpanded(dot)) placeChildren(dot.children, p);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return map;
  }, [rings, expanded, expandedDots, expandAll, selectedKey, W, H, aspect]);

  const selectedRing = rings.find((r) => r.id === selectedRingId);
  const panelRing = selectedRing;
  // A selected repo ring carries its own detail panel (no dot required).
  const panelDot: KnowledgeDot | null =
    selected?.dot ??
    (selectedRing?.panel
      ? {
          key: selectedRing.key ?? selectedRing.id,
          label: selectedRing.label,
          meta: selectedRing.panel.meta,
          metaLines: selectedRing.panel.metaLines,
          leftTitle: selectedRing.panel.leftTitle,
          left: selectedRing.panel.left,
          rightTitle: selectedRing.panel.rightTitle,
          right: selectedRing.panel.right,
          pillarCards: selectedRing.panel.pillarCards,
          impactText: selectedRing.panel.impactText,
          graphNode: selectedRing.graphNode,
        }
      : null);
  const dimmed = (key: string) => selectedKey !== null && !connectedKeys.has(key);
  const ringDimmed = (ring: KnowledgeRing) =>
    selectedKey !== null &&
    !connectedKeys.has(ring.id) &&
    ![...dotIndex.values()].some(
      (entry) => entry.ring.id === ring.id && connectedKeys.has(entry.dot.key),
    );

  // Flattened visible pills across all depths (domain=ring card is depth 0;
  // its members depth 1, their children depth 2, files depth 3).
  const visiblePills: Array<{
    dot: KnowledgeDot;
    depth: number;
    parentPos: Pos | null;
  }> = [];
  rings.forEach((ring, ri) => {
    if (!isExpanded(ring.id)) return;
    const walk = (dots: KnowledgeDot[], depth: number, parentPos: Pos | null) => {
      dots.slice(0, 24).forEach((dot) => {
        const dp = dotPositions.get(dot.key);
        if (!dp) return;
        visiblePills.push({ dot, depth, parentPos });
        if (isDotExpanded(dot)) walk(dot.children ?? [], depth + 1, dp);
      });
    };
    void ri;
    walk(ring.dots, 1, ringPos(ri));
  });
  const depthStroke = (depth: number) =>
    depth <= 1 ? "#eab308" : depth === 2 ? "#ec4899" : "#a78bfa";

  const renderItem = (item: KnowledgeItem) => {
    const hit = dotIndex.get(item.key);
    if (!hit) {
      const ringHit = rings.find((r) => r.key === item.key);
      if (ringHit)
        return (
          <button
            key={`${item.key}-${item.label}`}
            type="button"
            onClick={() => clickRing(ringHit)}
            className="border-border/70 bg-surface-2 hover:border-primary/50 hover:text-primary inline-flex rounded-md border px-2.5 py-1 text-[12px] transition-colors"
          >
            {item.label}
          </button>
        );
    }
    if (!hit)
      return (
        <span
          key={`${item.key}-${item.label}`}
          className="border-border/70 bg-surface-2 text-foreground/80 inline-flex rounded-md border px-2.5 py-1 text-[12px]"
        >
          {item.label}
        </span>
      );
    return (
      <button
        key={`${item.key}-${item.label}`}
        type="button"
        onClick={() => selectDot(item.key)}
        className="border-border/70 bg-surface-2 hover:border-primary/50 hover:text-primary inline-flex rounded-md border px-2.5 py-1 text-[12px] transition-colors"
      >
        {item.label}
      </button>
    );
  };

  const metaIcons = [User, GitBranch, Users, Brain];

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      style={{
        background:
          "radial-gradient(ellipse 70% 60% at 50% 42%, #0d1626 0%, #070b14 55%, #05070d 100%)",
      }}
    >
      <div className="flex flex-wrap items-center gap-2 px-2 pt-2 pb-1">
        <div className="border-border/70 bg-surface/70 flex items-center gap-2 rounded-full border px-3 py-1.5">
          <Search className="text-muted-foreground size-3.5" />
          <input
            value={query}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Find repository or owner…"
            aria-label="Find in graph"
            className="w-44 bg-transparent text-xs outline-none"
          />
        </div>
        {view && onViewChange && (
          <div className="border-border/70 bg-surface/70 flex rounded-full border p-0.5" role="tablist" aria-label="Graph views">
            {(
              [
                ["repo", "Ownership Ring"],
                ["system", "Cross-Repo Matrix"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => onViewChange(id)}
                className={
                  view === id
                    ? "bg-primary/15 text-primary rounded-full px-3 py-1 text-[11px] font-medium transition-colors"
                    : "text-muted-foreground hover:text-foreground rounded-full px-3 py-1 text-[11px] transition-colors"
                }
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpandAll((v) => !v)}
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <Expand className="size-3.5" /> {expandAll ? "Collapse All" : "Expand All"}
          </button>
          <button
            type="button"
            onClick={reset}
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <RotateCcw className="size-3.5" /> Reset View
          </button>
          <button
            type="button"
            onClick={fit}
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <Frame className="size-3.5" /> Fit to View
          </button>
        </div>
      </div>

      <div ref={frameRef} className="relative flex min-h-0 flex-1 overflow-auto select-none">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="m-auto shrink-0"
          style={{ width: W, height: H }}
          role="img"
          aria-label={centerLabel}
        >
          {/* faint orbit rings */}
          <ellipse cx={cx} cy={cy} rx={ringRX + 46} ry={ringRY + 38} fill="none" stroke="#22406e" strokeOpacity={0.4} />
          <ellipse cx={cx} cy={cy} rx={ringRX + 150} ry={ringRY + 96} fill="none" stroke="#22406e" strokeOpacity={0.18} />

          {/* center -> ring spokes */}
          {rings.map((ring, i) => {
            const p = ringPos(i);
            return (
              <line
                key={`l-${ring.id}`}
                x1={cx}
                y1={cy}
                x2={mounted ? p.x : cx}
                y2={mounted ? p.y : cy}
                style={{ stroke: "color-mix(in oklab, var(--foreground) 18%, transparent)" }}
                strokeWidth={1}
                strokeOpacity={ringDimmed(ring) ? 0.25 : 0.8}
                className="transition-all duration-500"
              />
            );
          })}

          {/* selected dot -> its connections (dots or rings) */}
          {selected &&
            [...selected.dot.left, ...selected.dot.right].map((item) => {
              const from = dotPositions.get(selected.dot.key);
              const targetRingIdx = rings.findIndex((r) => r.key === item.key);
              const to =
                dotPositions.get(item.key) ??
                (targetRingIdx >= 0 ? ringPos(targetRingIdx) : undefined);
              if (!from || !to) return null;
              const midX = (from.x + to.x) / 2;
              const midY = (from.y + to.y) / 2;
              const dx = cx - midX;
              const dy = cy - midY;
              const len = Math.hypot(dx, dy) || 1;
              const bow = Math.min(90, Math.hypot(to.x - from.x, to.y - from.y) * 0.16);
              const qx = midX + (dx / len) * bow;
              const qy = midY + (dy / len) * bow;
              return (
                <g key={`e-${item.key}`}>
                  <path
                    d={`M ${from.x} ${from.y} Q ${qx} ${qy} ${to.x} ${to.y}`}
                    fill="none"
                    stroke="#0ea5c9"
                    strokeWidth={5}
                    strokeOpacity={0.22}
                    strokeLinecap="round"
                  />
                  <path
                    d={`M ${from.x} ${from.y} Q ${qx} ${qy} ${to.x} ${to.y}`}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth={1.8}
                    strokeOpacity={0.9}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

          {/* selected ring -> connected rings/dots (repo view) */}
          {!selected &&
            selectedRing?.edges &&
            (() => {
              const fromIdx = rings.indexOf(selectedRing);
              const from = ringPos(fromIdx);
              return selectedRing.edges.map((targetKey) => {
                const targetRingIdx = rings.findIndex((r) => r.key === targetKey);
                const to =
                  targetRingIdx >= 0 ? ringPos(targetRingIdx) : dotPositions.get(targetKey);
                if (!to) return null;
                const midX = (from.x + to.x) / 2;
                const midY = (from.y + to.y) / 2;
                const dx = cx - midX;
                const dy = cy - midY;
                const len = Math.hypot(dx, dy) || 1;
                const bow = Math.min(90, Math.hypot(to.x - from.x, to.y - from.y) * 0.16);
                const qx = midX + (dx / len) * bow;
                const qy = midY + (dy / len) * bow;
                return (
                  <g key={`re-${targetKey}`}>
                    <path
                      d={`M ${from.x} ${from.y} Q ${qx} ${qy} ${to.x} ${to.y}`}
                      fill="none"
                      stroke="#0ea5c9"
                      strokeWidth={5}
                      strokeOpacity={0.22}
                      strokeLinecap="round"
                    />
                    <path
                      d={`M ${from.x} ${from.y} Q ${qx} ${qy} ${to.x} ${to.y}`}
                      fill="none"
                      stroke="#22d3ee"
                      strokeWidth={1.8}
                      strokeOpacity={0.9}
                      strokeLinecap="round"
                    />
                  </g>
                );
              });
            })()}

          {/* parent -> member lines (all depths) */}
          {visiblePills.map(({ dot, parentPos }) => {
            const dp = dotPositions.get(dot.key);
            if (!dp || !parentPos) return null;
            const midX = (parentPos.x + dp.x) / 2;
            const midY = (parentPos.y + dp.y) / 2;
            return (
              <path
                key={`dl-${dot.key}`}
                d={`M ${parentPos.x} ${parentPos.y} Q ${midX} ${midY} ${dp.x} ${dp.y}`}
                fill="none"
                style={{ stroke: "color-mix(in oklab, var(--foreground) 14%, transparent)" }}
                strokeWidth={1}
                strokeOpacity={dimmed(dot.key) ? 0.2 : 0.65}
              />
            );
          })}

          {/* member pills (all depths; outline color = depth) */}
          {visiblePills.map(({ dot, depth }, di) => {
            const dp = dotPositions.get(dot.key);
            if (!dp) return null;
            const isSel = selectedKey === dot.key;
            const isConn = connectedKeys.has(dot.key);
            const w = Math.min(132, Math.max(92, dot.label.length * 6.4 + 34));
            return (
              <g
                key={dot.key}
                transform={`translate(${mounted ? dp.x : cx}, ${mounted ? dp.y : cy})`}
                className="transition-transform duration-500 ease-out"
                style={{
                  transitionDelay: `${di * 15}ms`,
                  opacity: mounted ? (dimmed(dot.key) ? 0.22 : 1) : 0,
                  filter: isSel ? "drop-shadow(0 0 10px rgba(56,189,248,0.55))" : undefined,
                }}
                onMouseEnter={() => setHoverKey(dot.key)}
                onMouseLeave={() => setHoverKey(null)}
                onClick={() => handleDotClick(dot)}
              >
                <rect
                  x={-w / 2}
                  y={-13}
                  width={w}
                  height={26}
                  rx={8}
                  className="cursor-pointer"
                  style={{
                    fill: isSel
                      ? "#0d2b45"
                      : "color-mix(in oklab, var(--foreground) 7%, var(--surface))",
                    stroke: isSel ? "#38bdf8" : depthStroke(depth),
                  }}
                  strokeWidth={isSel ? 1.8 : 1.2}
                />
                <g transform={`translate(${-w / 2 + 8}, -6)`} className="cursor-pointer">
                  <rect x={0} y={0} width={11} height={12} rx={2.5} fill="none" stroke="#6ea8ff" strokeWidth={1.2} />
                  <path d="M3 4.5h5M3 7.5h5" stroke="#6ea8ff" strokeWidth={1.1} />
                </g>
                <text
                  x={-w / 2 + 25}
                  y={4}
                  className={
                    isSel
                      ? "fill-white text-[11.5px] font-semibold cursor-pointer"
                      : "fill-foreground/85 text-[11.5px] cursor-pointer"
                  }
                >
                  {truncate(dot.label, 20)}
                </text>
                {isConn && !isSel && (
                  <circle cx={0} cy={0} r={2.5} fill="#22d3ee" className="cursor-pointer" />
                )}
                {hoverKey === dot.key && !isSel && (
                  <circle cx={0} cy={0} r={2.5} fill="#22d3ee" />
                )}
              </g>
            );
          })}

          {/* center hub */}
          <g
            className="animate-node-in cursor-pointer"
            style={{ transformOrigin: `${cx}px ${cy}px`, filter: "drop-shadow(0 0 22px rgba(47,127,232,0.5))" }}
            onClick={stepBack}
            opacity={selectedKey ? 0.8 : 1}
          >
            <circle cx={cx} cy={cy} r={58} fill="none" stroke="#2f7fe8" strokeOpacity={0.35} strokeWidth={1} />
            <circle cx={cx} cy={cy} r={50} fill="#0a1120" stroke="#2f7fe8" strokeWidth={2} />
            <text
              x={cx}
              y={cy - 12}
              textAnchor="middle"
              className="fill-white text-[17px] font-bold tracking-tight"
            >
              {truncate(centerLabel, 16)}
            </text>
            <text x={cx} y={cy + 3} textAnchor="middle" className="fill-[#a9bed8] text-[10px]">
              {hubLabel ?? "Organization Hub"}
            </text>
            {centerBadge && (
              <g>
                <rect
                  x={cx - 52}
                  y={cy + 11}
                  width={104}
                  height={18}
                  rx={9}
                  fill="#12325e"
                  stroke="#2f7fe8"
                  strokeOpacity={0.6}
                />
                <text x={cx} y={cy + 24} textAnchor="middle" className="fill-[#7dd3fc] font-mono text-[9px]">
                  {truncate(centerBadge, 22)}
                </text>
              </g>
            )}
          </g>

          {/* owner/group cards */}
          {rings.map((ring, i) => {
            const p = ringPos(i);
            const w = Math.min(210, Math.max(140, ring.label.length * 6.8 + (ring.sub?.length ?? 0) * 3.4 + 64));
            const open = isExpanded(ring.id);
            const isSel = selectedRingId === ring.id;
            const badgeW = ring.badge ? ring.badge.label.length * 5.4 + 26 : 0;
            return (
              <g
                key={ring.id}
                transform={`translate(${mounted ? p.x : cx}, ${mounted ? p.y : cy})`}
                className="transition-transform duration-500 ease-out cursor-pointer"
                style={{
                  opacity: mounted ? (ringDimmed(ring) ? 0.3 : 1) : 0,
                  filter: "drop-shadow(0 4px 14px rgba(0,0,0,0.45))",
                }}
                onClick={() => clickRing(ring)}
              >
                {ring.badge && (
                  <g transform={`translate(${w / 2 - badgeW / 2 + 6}, -38)`}>
                    <rect
                      x={0}
                      y={0}
                      width={badgeW}
                      height={17}
                      rx={8.5}
                      fill={BADGE_STYLE[ring.badge.tone].fill}
                      stroke={BADGE_STYLE[ring.badge.tone].stroke}
                    />
                    <circle cx={10} cy={8.5} r={2.5} fill={BADGE_STYLE[ring.badge.tone].text} />
                    <text
                      x={17}
                      y={12}
                      className="font-mono text-[8.5px]"
                      fill={BADGE_STYLE[ring.badge.tone].text}
                    >
                      {ring.badge.label}
                    </text>
                  </g>
                )}
                <rect
                  x={-w / 2}
                  y={-22}
                  width={w}
                  height={44}
                  rx={10}
                  style={{
                    fill: "color-mix(in oklab, var(--foreground) 8%, var(--surface))",
                    stroke: isSel
                      ? "var(--primary)"
                      : "color-mix(in oklab, var(--foreground) 20%, transparent)",
                  }}
                  strokeWidth={isSel ? 1.5 : 1}
                />
                <text
                  x={0}
                  y={-3}
                  textAnchor="middle"
                  className="fill-white text-[12.5px] font-semibold"
                >
                  {truncate(ring.label, 24)}
                </text>
                <text
                  x={0}
                  y={12}
                  textAnchor="middle"
                  className="fill-[#a9bed8] text-[9.5px]"
                >
                  {truncate(ring.sub ?? `${ring.dots.length} repos`, 30)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* bottom sheet — reference layout, plain no-box panel */}
      {(panelDot || panelRing) && (
        <div className="border-border/50 bg-surface/50 mx-2 mb-2 max-h-[46vh] shrink-0 overflow-y-auto rounded-2xl border px-5 py-4">
          <div className="grid gap-5 md:grid-cols-[190px_minmax(0,1fr)_340px]">
            <div className="min-w-0">
              <p className="text-lg font-semibold tracking-tight">
                {panelDot ? panelDot.label : panelRing!.label}
              </p>
              <div className="text-muted-foreground mt-2 space-y-1 text-[11px] leading-relaxed">
                {(panelDot?.metaLines?.length
                  ? panelDot.metaLines
                  : [panelDot ? panelDot.meta : panelRing!.meta]
                ).map((line, i) => {
                  const Icon = metaIcons[i] ?? GitBranch;
                  return (
                    <p key={`${line}-${i}`} className="flex items-center gap-1.5">
                      <Icon className="size-3 shrink-0 opacity-70" /> {line}
                    </p>
                  );
                })}
              </div>
              <div className="mt-3 flex items-center gap-4">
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
                  Inspect dossier
                </button>
              </div>
            </div>

            {panelDot ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-primary font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
                    {panelDot.leftTitle} ({panelDot.left.length})
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {panelDot.left.length ? (
                      panelDot.left.map(renderItem)
                    ) : (
                      <span className="text-muted-foreground text-[12px]">None recorded</span>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-primary font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
                    {panelDot.rightTitle} ({panelDot.right.length})
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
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
                <div className="flex flex-wrap content-start gap-1.5">
                  {panelRing.dots.slice(0, 24).map((dot) => (
                    <button
                      key={dot.key}
                      type="button"
                      onClick={() => selectDot(dot.key)}
                      className="border-border/70 bg-surface-2 hover:border-primary/50 hover:text-primary inline-flex rounded-md border px-2.5 py-1 text-[12px] transition-colors"
                    >
                      {dot.label}
                    </button>
                  ))}
                  {panelRing.dots.length > 24 && (
                    <span className="text-muted-foreground text-[12px]">
                      +{panelRing.dots.length - 24} more — click the pills or search
                    </span>
                  )}
                  {!panelRing.dots.length && (
                    <span className="text-muted-foreground text-[12px]">Nothing inside yet.</span>
                  )}
                </div>
              )
            )}

            {panelDot?.pillarCards && panelDot.pillarCards.length > 0 && (
              <div className="min-w-0">
                <div className="grid grid-cols-5 gap-1.5">
                  {panelDot.pillarCards.map((card) => {
                    const Icon = PILLAR_ICONS[card.id];
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => onInspectPillar?.(panelDot.graphNode, card.id)}
                        className="border-border/60 bg-surface/50 hover:border-primary/50 rounded-lg border px-2 py-2 text-left transition-colors"
                      >
                        <span className="text-foreground/90 flex items-center gap-1 text-[10px] font-medium">
                          <Icon className="size-3 shrink-0 opacity-70" />
                          <span className="truncate" title={card.label}>
                            {card.id === "code"
                              ? "Code"
                              : card.id === "architecture"
                                ? "Arch."
                                : card.label}
                          </span>
                        </span>
                        <span
                          className={`mt-1 block text-[10px] leading-tight font-medium break-words ${TONE_TEXT[card.tone]}`}
                        >
                          {card.value}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {panelDot.impactText && (
                  <div className="border-border/60 bg-surface/40 mt-2 rounded-lg border px-3 py-2.5">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold">
                      <GitBranch className="size-3.5" /> Impact
                    </p>
                    <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                      {panelDot.impactText}
                    </p>
                  </div>
                )}
              </div>
            )}
            {!panelDot?.pillarCards?.length && panelDot?.impactText && (
              <div className="border-border/60 bg-surface/40 rounded-lg border px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <GitBranch className="size-3.5" /> Impact
                </p>
                <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                  {panelDot.impactText}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

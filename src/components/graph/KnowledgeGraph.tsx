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
 * Team workspace graph: glowing hub center, group cards on a ring, member
 * pills (depth-colored outlines: yellow subdomain, pink micro, violet
 * deeper) clustered in deterministic non-overlapping lanes. The canvas is
 * a real scrollable/pannable stage (native overflow scroll + drag-pan +
 * ctrl-wheel zoom); layout bounding boxes are packed with collision
 * separation so no card ever clips or overlaps another. Selection lights
 * only 1-hop edges at modest opacity; unrelated lines dim. Caller supplies
 * all real data (rings, dots, badges, pillar cards, edges).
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
export type KnowledgeMatrix = {
  repos: Array<{ key: string; label: string; sub: string }>;
  surfaces: Array<{ label: string }>;
  cells: Array<Array<number>>;
};
export type KnowledgeRingPanel = {
  meta: string;
  metaLines?: string[] | undefined;
  leftTitle: string;
  left: KnowledgeItem[];
  rightTitle: string;
  right: KnowledgeItem[];
  pillarCards?: KnowledgePillarCard[] | undefined;
  impactText?: string | undefined;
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
type Rect = { key: string; x: number; y: number; w: number; h: number; anchor?: boolean };

const PILL_H = 26;
const PAD = 28;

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

function depthStroke(depth: number): string {
  // Domain ring cards are blue; subdomain yellow, micro pink, deeper violet.
  return depth <= 1 ? "#eab308" : depth === 2 ? "#ec4899" : "#a78bfa";
}

export function KnowledgeGraph({
  centerLabel,
  centerSub,
  centerBadge,
  hubLabel,
  view,
  onViewChange,
  rings: sourceRings,
  matrixData,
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
  matrixData?: KnowledgeMatrix | undefined;
  onOpenNode: (node: GraphNode) => void;
  onInspectNode: (node: GraphNode) => void;
  onInspectPillar?: (node: GraphNode, tab: KnowledgePillarId) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedDots, setExpandedDots] = useState<Set<string>>(new Set());
  const [depFocus, setDepFocus] = useState(false);
  const [depKey, setDepKey] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Center-swap drill path (like single-repo): each entry's node becomes
  // the hub; its children become the ring/pills of the next level.
  const [navPath, setNavPath] = useState<
    Array<
      | { kind: "ring"; ring: KnowledgeRing }
      | { kind: "dot"; dot: KnowledgeDot; ring: KnowledgeRing }
    >
  >([]);
  const [expandAll, setExpandAll] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedRingId, setSelectedRingId] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, [centerLabel]);
  const [mounted, setMounted] = useState(false);

  const dotIndex = useMemo(() => {
    const byKey = new Map<
      string,
      { dot: KnowledgeDot; ring: KnowledgeRing; ancestors: string[] }
    >();
    const walk = (dot: KnowledgeDot, ring: KnowledgeRing, ancestors: string[]) => {
      if (!byKey.has(dot.key)) byKey.set(dot.key, { dot, ring, ancestors });
      for (const child of dot.children ?? []) walk(child, ring, [...ancestors, dot.key]);
    };
    for (const ring of sourceRings) for (const dot of ring.dots) walk(dot, ring, []);
    return byKey;
  }, [sourceRings]);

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

  // Focus sets for the two view modes: normal click keeps the selected node
  // + descendants + 1-hop dependencies clear and dims ancestors/unrelated;
  // dependency (icon) mode keeps only the selected node + its dependencies.
  const focusSets = useMemo(() => {
    if (!selected)
      return {
        deps: new Set<string>(),
        desc: new Set<string>(),
        anc: new Set<string>(),
      };
    const deps = new Set<string>();
    for (const item of [...selected.dot.left, ...selected.dot.right]) deps.add(item.key);
    const desc = new Set<string>();
    const walkDown = (d: KnowledgeDot) => {
      for (const child of d.children ?? []) {
        desc.add(child.key);
        walkDown(child);
      }
    };
    walkDown(selected.dot);
    return { deps, desc, anc: new Set<string>(selected.ancestors) };
  }, [selected]);

  const nodeOpacity = (key: string): number => {
    if (!selectedKey || !selected) return 1;
    if (key === selected.dot.key) return 1;
    if (depFocus) return focusSets.deps.has(key) ? 1 : 0.1;
    if (focusSets.desc.has(key) || focusSets.deps.has(key)) return 1;
    if (focusSets.anc.has(key)) return 0.45;
    return 0.15;
  };
  const ringOpacity = (ring: KnowledgeRing): number => {
    if (!selectedKey || !selected) return 1;
    const hasDep =
      (ring.key ? focusSets.deps.has(ring.key) : false) ||
      [...dotIndex.values()].some(
        (entry) => entry.ring.id === ring.id && focusSets.deps.has(entry.dot.key),
      );
    if (depFocus) {
      if (ring.id === selected.ring.id) return 0.18;
      return hasDep ? 0.55 : 0.08;
    }
    if (ring.id === selected.ring.id) return 0.38;
    return hasDep ? 0.5 : 0.15;
  };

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

  const isDotExpanded = (dot: KnowledgeDot): boolean => {
    if (expandAll || expandedDots.has(dot.key) || selectedKey === dot.key) return true;
    const hasConnectedDescendant = (d: KnowledgeDot): boolean =>
      (d.children ?? []).some(
        (c) => connectedKeys.has(c.key) || hasConnectedDescendant(c),
      );
    return hasConnectedDescendant(dot);
  };

  const selectDot = (key: string, force = false) => {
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
    // Pill-body click = expand/focus mode: select + reveal children.
    // Clicking the selected pill again steps back one level (deselect only).
    setDepFocus(false);
    if (selectedKey === dot.key) {
      setSelectedKey(null);
      return;
    }
    selectDot(dot.key, true);
  };

  const handleIconClick = (e: React.MouseEvent, dot: KnowledgeDot) => {
    // ^ button click = dependency view: only this node + its dependencies.
    e.stopPropagation();
    selectDot(dot.key, true);
    setDepFocus(true);
    setDepKey(dot.key);
  };

  const clickRing = (ring: KnowledgeRing) => {
    setDepFocus(false);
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
    setExpandedDots(new Set());
    setExpandAll(false);
    setSelectedKey(null);
    setSelectedRingId(null);
    setQuery("");
    setDepFocus(false);
  };

  const stepBack = () => {
    setDepFocus(false);
    if (navPath.length) {
      setNavPath((p) => p.slice(0, -1));
      setSelectedKey(null);
      setSelectedRingId(null);
      return;
    }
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

  const onSearch = (value: string) => {
    setQuery(value);
    const q = value.trim().toLowerCase();
    if (!q) return;
    const hit = rings
      .flatMap((ring) => ring.dots.map((dot) => ({ dot, ring })))
      .find(({ dot }) => dot.label.toLowerCase().includes(q));
    if (hit) {
      setDepFocus(false);
      selectDot(hit.dot.key, true);
    }
  };

  /* ---------- current level (center-swap drill-down) ---------- */
  const synthRingFromDot = (dot: KnowledgeDot): KnowledgeRing => ({
    id: dot.key,
    key: dot.key,
    label: dot.label,
    sub: dot.meta,
    meta: dot.meta,
    graphNode: dot.graphNode,
    panel: {
      meta: dot.meta,
      metaLines: dot.metaLines,
      leftTitle: dot.leftTitle,
      left: dot.left,
      rightTitle: dot.rightTitle,
      right: dot.right,
      pillarCards: dot.pillarCards,
      impactText: dot.impactText,
    },
    dots: dot.children ?? [],
  });
  const navTop = navPath.at(-1);
  const levelRings: KnowledgeRing[] = !navTop
    ? sourceRings
    : navTop.kind === "ring"
      ? navTop.ring.dots.map(synthRingFromDot)
      : (navTop.dot.children ?? []).map(synthRingFromDot);
  const rings = levelRings;
  const centerNodeLabel = !navTop
    ? centerLabel
    : navTop.kind === "ring"
      ? navTop.ring.label
      : navTop.dot.label;
  const centerNodeSub = !navTop
    ? centerSub
    : navTop.kind === "ring"
      ? navTop.ring.sub ?? navTop.ring.meta
      : navTop.dot.meta;
  const centerDisplayBadge = !navTop
    ? centerBadge
    : navTop.kind === "ring"
      ? `${navTop.ring.dots.length} items`
      : `${navTop.dot.children?.length ?? 0} items`;
  const centerHubLabel = !navTop
    ? (hubLabel ?? "Organization Hub")
    : navPath.length <= 1
      ? "Domain Hub"
      : navPath.length === 2
        ? "Subdomain Hub"
        : "Micro Hub";

  const drillRing = (ring: KnowledgeRing) => {
    setDepFocus(false);
    setSelectedKey(null);
    setSelectedRingId(null);
    setExpandedDots(new Set());
    setNavPath((p) => [...p, { kind: "ring", ring }]);
  };
  const drillDot = (dot: KnowledgeDot, ring: KnowledgeRing) => {
    setDepFocus(false);
    setSelectedKey(null);
    setSelectedRingId(null);
    setExpandedDots(new Set());
    setNavPath((p) => [...p, { kind: "dot", dot, ring }]);
  };

  /* ---------- deterministic packed layout (local coords, center at 0,0) ---------- */
  const n = Math.max(rings.length, 1);
  const layout = useMemo(() => {
    // GraphCanvas exact ellipse: radiusX 410 / radiusY 285 at ≤8 children,
    // 470/330 above 8, grown a little further past 8 so uniform 260px cards
    // never overlap between 9 and 14 children.
    const ellipseRX =
      rings.length <= 8 ? 410 : 470 + Math.max(0, rings.length - 8) * 25;
    const ellipseRY =
      rings.length <= 8 ? 285 : 330 + Math.max(0, rings.length - 8) * 15;
    const ringPosAt = (i: number): Pos => {
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      return { x: Math.cos(angle) * ellipseRX, y: Math.sin(angle) * ellipseRY };
    };
    const rects: Rect[] = [{ key: "__hub", x: 0, y: 0, w: 210, h: 210, anchor: true }];
    // Exactly like single-repo GraphCanvas: ellipse ring for <=14 children,
    // dense grid (slots sorted nearest-first, hub zone skipped) above that —
    // at every level, root or drilled.
    const denseSlots: Pos[] = [];
    if (rings.length > 14) {
      const W0 = 1150;
      const H0 = 760;
      const slots: Pos[] = [];
      for (let row = 0; row < 13; row++) {
        for (let col = 0; col < 5; col++) {
          const x = 110 + col * ((W0 - 220) / 4);
          const y = 36 + row * ((H0 - 72) / 12);
          if (
            Math.abs(x - W0 / 2) < 360 &&
            y > H0 / 2 - H0 * 0.19 &&
            y < H0 / 2 + H0 * 0.22
          )
            continue;
          slots.push({ x: x - W0 / 2, y: y - H0 / 2 });
        }
      }
      slots.sort(
        (a, b) => Math.hypot(a.x / 1.4, a.y) - Math.hypot(b.x / 1.4, b.y),
      );
      denseSlots.push(...slots);
    }
    // GraphCanvas uniform cards: 260×56 on the ellipse, 200×46 dense.
    const denseCards = rings.length > 14;
    const ringRects = rings.map((ring, i) => {
      const p = denseSlots[i] ?? ringPosAt(i);
      const w = denseCards ? 200 : 260;
      rects.push({ key: `ring:${ring.id}`, x: p.x, y: p.y, w, h: denseCards ? 46 : 56, anchor: true });
      return { ring, pos: p, w };
    });
    const pillPos = new Map<string, Pos>();
    const pillRects = new Map<string, Rect>();
    const placeLevel = (
      dots: KnowledgeDot[],
      parentPos: Pos,
      angle: number,
      depth: number,
    ) => {
      const visible = dots.slice(0, 24);
      const cols = Math.max(1, Math.ceil(Math.sqrt(visible.length * 1.5)));
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const px = -uy;
      const py = ux;
      visible.forEach((dot, di) => {
        if (pillPos.has(dot.key)) return;
        const col = di % cols;
        const row = Math.floor(di / cols);
        const perp = (col - (cols - 1) / 2) * 176;
        const out = depth === 1 ? 86 + row * 40 : 62 + row * 36;
        const pos: Pos = {
          x: parentPos.x + ux * out + px * perp,
          y: parentPos.y + uy * out + py * perp,
        };
        const w = Math.min(168, Math.max(120, dot.label.length * 6.4 + 58));
        pillPos.set(dot.key, pos);
        const rect: Rect = { key: dot.key, x: pos.x, y: pos.y, w, h: PILL_H };
        pillRects.set(dot.key, rect);
        rects.push(rect);
        if (isDotExpanded(dot)) placeLevel(dot.children ?? [], pos, angle, depth + 1);
      });
    };
    ringRects.forEach(({ ring, pos }, ri) => {
      if (!isExpanded(ring.id)) return;
      const angle =
        navPath.length > 0
          ? Math.atan2(pos.y, pos.x)
          : (ri / n) * Math.PI * 2 - Math.PI / 2;
      placeLevel(ring.dots, pos, angle, 1);
    });
    // Deterministic separation: pills never overlap cards or each other.
    // Anchors (hub + ring cards) stay fixed; only pills move.
    for (let iter = 0; iter < 90; iter++) {
      let moved = false;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!;
          const b = rects[j]!;
          const overlapX = (a.w + b.w) / 2 + 8 - Math.abs(b.x - a.x);
          const overlapY = (a.h + b.h) / 2 + 8 - Math.abs(b.y - a.y);
          if (overlapX <= 0 || overlapY <= 0) continue;
          moved = true;
          if (overlapX < overlapY) {
            const push = (overlapX / 2 + 0.5) * (b.x >= a.x ? 1 : -1);
            if (!a.anchor) a.x -= push;
            if (!b.anchor) b.x += push;
            if (a.anchor && !b.anchor) b.x += push * 2;
            if (b.anchor && !a.anchor) a.x -= push * 2;
          } else {
            const push = (overlapY / 2 + 0.5) * (b.y >= a.y ? 1 : -1);
            if (!a.anchor) a.y -= push;
            if (!b.anchor) b.y += push;
            if (a.anchor && !b.anchor) b.y += push * 2;
            if (b.anchor && !a.anchor) a.y -= push * 2;
          }
        }
      }
      if (!moved) break;
    }
    for (const rect of pillRects.values()) pillPos.set(rect.key, { x: rect.x, y: rect.y });
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rects) {
      minX = Math.min(minX, r.x - r.w / 2);
      maxX = Math.max(maxX, r.x + r.w / 2);
      minY = Math.min(minY, r.y - r.h / 2);
      maxY = Math.max(maxY, r.y + r.h / 2);
    }
    const offX = -minX + PAD;
    const offY = -minY + PAD;
    const stageW = Math.round(maxX - minX + PAD * 2);
    const stageH = Math.round(maxY - minY + PAD * 2);
    const finalPills = new Map<string, Pos>();
    for (const [key, pos] of pillPos) finalPills.set(key, { x: pos.x + offX, y: pos.y + offY });
    const finalRings = new Map<string, Pos>();
    ringRects.forEach(({ ring, pos }) =>
      finalRings.set(ring.id, { x: pos.x + offX, y: pos.y + offY }),
    );
    return { pillPos: finalPills, ringPosOf: finalRings, stageW, stageH, offX, offY };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rings, expanded, expandedDots, expandAll, selectedKey]);

  const { pillPos, ringPosOf, stageW, stageH, offX, offY } = layout;
  const cx = offX;
  const cy = offY;
  const hubPos: Pos = { x: offX, y: offY };
  const hubFileTotal = rings.reduce((n, r) => n + (r.graphNode.blast?.files ?? 0), 0);
  const hubEdgeTotal = rings.reduce((n, r) => n + (r.edges?.length ?? 0), 0);

  const selectedRing = rings.find((r) => r.id === selectedRingId);
  const panelRing = selectedRing;
  // Drawer is for actual selections only. Drilling (center-swap) merely
  // navigates — like single-repo, the new center's children must all stay
  // visible, never hidden behind an auto-opened hub drawer.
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
  /* Dependency view (^ button): center node + grouped USED BY / DEPENDS ON. */
  const depRing = depKey?.startsWith("ring:")
    ? rings.find((r) => r.id === depKey.slice(5))
    : undefined;
  const depEntry = depKey && !depKey.startsWith("ring:") ? dotIndex.get(depKey) : undefined;
  const groupItems = (items: KnowledgeItem[]) => {
    const groups = new Map<
      string,
      { label: string; count: number; firstKey: string | null }
    >();
    for (const item of items) {
      let label = item.label;
      let firstKey: string | null = item.key;
      const hit = dotIndex.get(item.key);
      if (hit) {
        const chain = [
          hit.ring.label,
          ...hit.ancestors.map((k) => dotIndex.get(k)?.dot.label ?? k),
        ].filter(Boolean);
        label = chain.length ? chain.join(" › ") : hit.ring.label;
      } else {
        const ringHit = rings.find((r) => r.key === item.key);
        if (ringHit) label = ringHit.label;
        else firstKey = null;
      }
      const existing = groups.get(label);
      if (existing) existing.count += 1;
      else groups.set(label, { label, count: 1, firstKey });
    }
    return [...groups.values()];
  };
  const jumpToKey = (key: string) => {
    setDepKey(null);
    setDepFocus(false);
    const ring = rings.find((r) => r.key === key);
    if (ring) {
      setSelectedRingId(ring.id);
      setSelectedKey(null);
      setExpanded((prev) => new Set(prev).add(ring.id));
      return;
    }
    selectDot(key, true);
  };
  const depCenter = depRing || depEntry
    ? {
        label: depEntry?.dot.label ?? depRing!.label,
        sub: depEntry
          ? [
              depEntry.ring.label,
              ...depEntry.ancestors.map((k) => dotIndex.get(k)?.dot.label ?? k),
            ].join(" › ")
          : centerLabel,
        depends:
          depEntry?.dot.left ?? depRing?.panel?.left ?? [],
        usedBy:
          depEntry?.dot.right ?? depRing?.panel?.right ?? [],
        crumbs: [
          { label: centerLabel, key: null as string | null },
          ...(depEntry
            ? [
                { label: depEntry.ring.label, key: `ring:${depEntry.ring.id}` },
                ...depEntry.ancestors.map((k) => ({
                  label: dotIndex.get(k)?.dot.label ?? k,
                  key: k,
                })),
                { label: depEntry.dot.label, key: depEntry.dot.key },
              ]
            : [{ label: depRing!.label, key: `ring:${depRing!.id}` }]),
        ],
      }
    : null;

  // Inspector drawer opens when a node is selected, closes on ×.
  useEffect(() => {
    if (panelDot || panelRing) setDrawerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelDot?.key, panelRing?.id]);

  // Both views are graphs (Ownership Ring / Cross-Repo Matrix are the two
  // graph layouts, like the reference top bar) — never a table.
  const showMatrix = false;

  const visiblePills: Array<{
    dot: KnowledgeDot;
    depth: number;
    parentPos: Pos | null;
    ring: KnowledgeRing;
  }> = [];
  rings.forEach((ring) => {
    if (!isExpanded(ring.id)) return;
    const walk = (dots: KnowledgeDot[], depth: number, parentPos: Pos | null) => {
      dots.slice(0, 24).forEach((dot) => {
        const dp = pillPos.get(dot.key);
        if (!dp) return;
        visiblePills.push({ dot, depth, parentPos, ring });
        if (isDotExpanded(dot)) walk(dot.children ?? [], depth + 1, dp);
      });
    };
    walk(ring.dots, 1, ringPosOf.get(ring.id) ?? hubPos);
  });

  /* ---------- stage interactions: wheel zoom, drag pan, fit/reset ---------- */
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // plain wheel / two-finger scroll stays native
      e.preventDefault();
      setZoom((z) => Math.min(2.5, Math.max(0.35, z * (e.deltaY < 0 ? 1.12 : 0.89))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const fitZoom = () => {
    const el = frameRef.current;
    if (!el || !stageW || !stageH) return 1;
    const raw = Math.min(el.clientWidth / stageW, el.clientHeight / stageH);
    // Breathe like the reference: fill most of the frame with calm margins,
    // never upscale beyond a slight 1.15x (no giant zoomed cards).
    const margined = raw > 1 ? raw * 0.82 : raw * 0.94;
    return Math.min(1.15, Math.max(0.35, margined));
  };
  const fitView = () => {
    setZoom(fitZoom());
    const el = frameRef.current;
    if (el) requestAnimationFrame(() => el.scrollTo({ left: 0, top: 0 }));
  };

  // First impression: fit the whole stage into the frame (with breathing
  // margins) on mount and on view change so there is never a blank band
  // above the graph — and never an over-zoomed one either.
  useEffect(() => {
    const z = fitZoom();
    if (Number.isFinite(z) && z > 0) setZoom(z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerLabel, view, navPath.length, stageW, stageH]);
  const resetView = () => {
    reset();
    setZoom(fitZoom());
    const el = frameRef.current;
    if (el) requestAnimationFrame(() => el.scrollTo({ left: 0, top: 0 }));
  };

  // Auto-scroll the selected node into view.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    // Only a real selection scrolls into view — never on drill navigation,
    // and never merely because zoom changed (that would fight manual pan).
    const pos = selectedKey
      ? pillPos.get(selectedKey)
      : selectedRingId
        ? ringPosOf.get(selectedRingId)
        : undefined;
    if (!pos) return;
    const drawerW = drawerOpen && (panelDot || panelRing) ? 356 : 0;
    frame.scrollTo({
      left: Math.max(0, pos.x * zoom - (frame.clientWidth - drawerW) / 2),
      top: Math.max(0, pos.y * zoom - frame.clientHeight / 2),
      behavior: "smooth",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, selectedRingId, pillPos, ringPosOf, navPath.length]);

  const onPanStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest("[data-node]")) return;
    const el = frameRef.current;
    if (!el) return;
    panRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(e.pointerId);
  };
  const onPanMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const el = frameRef.current;
    if (!pan || !el) return;
    el.scrollLeft = pan.left - (e.clientX - pan.x);
    el.scrollTop = pan.top - (e.clientY - pan.y);
  };
  const onPanEnd = () => {
    panRef.current = null;
  };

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
        onClick={() => {
          setDepFocus(false);
          selectDot(item.key);
        }}
        className="border-border/70 bg-surface-2 hover:border-primary/50 hover:text-primary inline-flex rounded-md border px-2.5 py-1 text-[12px] transition-colors"
      >
        {item.label}
      </button>
    );
  };

  const metaIcons = [User, GitBranch, Users, Brain];

  const crumbs: Array<{ label: string; onClick: () => void }> = [];
  crumbs.push({
    label: centerLabel,
    onClick: () => {
      setNavPath([]);
      setSelectedKey(null);
      setSelectedRingId(null);
      setDepFocus(false);
    },
  });
  navPath.forEach((entry, i) => {
    crumbs.push({
      label: entry.kind === "ring" ? entry.ring.label : entry.dot.label,
      onClick: () => {
        setNavPath((p) => p.slice(0, i + 1));
        setSelectedKey(null);
        setSelectedRingId(null);
        setDepFocus(false);
      },
    });
  });
  if (selected)
    crumbs.push({ label: selected.dot.label, onClick: () => setSelectedKey(null) });

  const edgePath = (
    from: Pos,
    to: Pos,
    key: string,
    visual: { stroke: string | undefined; opacity: number; width: number },
  ) => {
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    const c1x = from.x + (midX - from.x) * 0.9;
    const c1y = from.y + (midY - from.y) * 0.35;
    const c2x = to.x - (to.x - midX) * 0.9;
    const c2y = to.y - (to.y - midY) * 0.35;
    return (
      <path
        key={key}
        d={`M ${from.x} ${from.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${to.x} ${to.y}`}
        fill="none"
        stroke={visual.stroke}
        style={
          visual.stroke
            ? undefined
            : { stroke: "color-mix(in oklab, var(--foreground) 16%, transparent)" }
        }
        strokeWidth={visual.width}
        strokeOpacity={visual.opacity}
        strokeLinecap="round"
      />
    );
  };
  const focusVisual = { stroke: "#38bdf8", opacity: 0.95, width: 2 };
  const depVisual = { stroke: "#f59e0b", opacity: 0.95, width: 2.2 };

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      style={{
        background:
          "radial-gradient(ellipse 70% 60% at 50% 42%, #0d1626 0%, #070b14 55%, #05070d 100%)",
      }}
    >
      <div className="flex flex-nowrap items-center gap-2 overflow-x-auto px-2 pt-2 pb-1">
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
                    ? "bg-primary/15 text-primary shrink-0 rounded-full px-3 py-1 text-[11px] font-medium whitespace-nowrap transition-colors"
                    : "text-muted-foreground hover:text-foreground shrink-0 rounded-full px-3 py-1 text-[11px] whitespace-nowrap transition-colors"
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
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <Expand className="size-3.5" /> {expandAll ? "Collapse All" : "Expand All"}
          </button>
          <button
            type="button"
            onClick={resetView}
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <RotateCcw className="size-3.5" /> Reset View
          </button>
          <button
            type="button"
            onClick={fitView}
            className="border-border/70 bg-surface/70 hover:border-primary/40 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] transition-colors"
          >
            <Frame className="size-3.5" /> Fit to View
          </button>
        </div>
      </div>

      {!depCenter && !showMatrix && (navPath.length > 0 || selectedRingId || selectedKey) && (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 px-3 pb-1 text-[11px]">
          {crumbs.map((crumb, i) => (
            <span key={`${crumb.label}-${i}`} className="flex items-center gap-1.5">
              {i > 0 && <span className="text-muted-foreground/60">›</span>}
              <button
                type="button"
                onClick={crumb.onClick}
                className={
                  i === crumbs.length - 1
                    ? "text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground transition-colors"
                }
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </nav>
      )}

      {!depCenter && (
        <>
      <div
        ref={frameRef}
        className="relative flex min-h-0 flex-1 cursor-grab overflow-auto select-none active:cursor-grabbing"
        onPointerDown={onPanStart}
        onPointerMove={onPanMove}
        onPointerUp={onPanEnd}
        onPointerLeave={onPanEnd}
      >
        {showMatrix && matrixData ? (
          <div className="min-w-0 flex-1 self-stretch overflow-auto">
            <table className="min-w-full border-collapse text-xs">
              <thead className="bg-surface sticky top-0 z-10">
                <tr>
                  <th className="bg-surface sticky left-0 z-20 px-3 py-2 text-left font-medium whitespace-nowrap">
                    Repository
                  </th>
                  {matrixData.surfaces.map((s) => (
                    <th
                      key={s.label}
                      className="px-3 py-2 text-left font-medium whitespace-nowrap"
                      title={s.label}
                    >
                      {s.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixData.repos.map((repo, ri) => (
                  <tr
                    key={repo.key}
                    className="border-border/50 hover:bg-surface-2/60 border-t"
                  >
                    <th className="bg-surface sticky left-0 px-3 py-2 text-left font-medium whitespace-nowrap">
                      {repo.label}
                      <span className="text-muted-foreground ml-2 font-normal">{repo.sub}</span>
                    </th>
                    {matrixData.surfaces.map((s, ci) => {
                      const v = matrixData.cells[ri]?.[ci] ?? 0;
                      return (
                        <td key={s.label} className="px-3 py-2 text-center">
                          {v > 0 ? (
                            <span className="text-primary font-mono">{v}</span>
                          ) : (
                            <span className="text-muted-foreground/40">·</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
        <div
          className="m-auto shrink-0"
          style={{ width: stageW * zoom, height: stageH * zoom }}
        >
          <svg
            viewBox={`0 0 ${stageW} ${stageH}`}
            className="block h-full w-full"
            role="img"
            aria-label={centerLabel}
          >
            {/* Soft halo behind the center, exactly like GraphCanvas. No orbit
                ellipses: they read as stray circles crossing cards. */}
            <defs>
              <radialGradient id="kgHaloGrad">
                <stop offset="0%" stopColor="#2f7fe8" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#2f7fe8" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx={hubPos.x} cy={hubPos.y} r={210} fill="url(#kgHaloGrad)" className="animate-halo" />

            {/* center -> ring spokes (subtle) */}
            {rings.map((ring) => {
              const p = ringPosOf.get(ring.id) ?? hubPos;
              return (
                <line
                  key={`l-${ring.id}`}
                  x1={hubPos.x}
                  y1={hubPos.y}
                  x2={mounted ? p.x : hubPos.x}
                  y2={mounted ? p.y : hubPos.y}
                  stroke="var(--input)"
                  strokeWidth={1}
                  strokeOpacity={ringOpacity(ring) * 0.45}
                  className="transition-all duration-500"
                />
              );
            })}

            {/* selected dot edges (1-hop only, subtle) */}
            {selected &&
              [...selected.dot.left, ...selected.dot.right].map((item) => {
                const from = pillPos.get(selected.dot.key);
                const targetRingIdx = rings.findIndex((r) => r.key === item.key);
                const to =
                  pillPos.get(item.key) ??
                  (targetRingIdx >= 0
                    ? ringPosOf.get(rings[targetRingIdx]!.id)
                    : undefined);
                if (!from || !to) return null;
                return edgePath(from, to, `e-${item.key}`, depFocus ? depVisual : focusVisual);
              })}

            {/* selected ring edges */}
            {!selected &&
              selectedRing?.edges &&
              selectedRing.edges.map((targetKey) => {
                const from = ringPosOf.get(selectedRing.id);
                const targetRingIdx = rings.findIndex((r) => r.key === targetKey);
                const to =
                  targetRingIdx >= 0
                    ? ringPosOf.get(rings[targetRingIdx]!.id)
                    : pillPos.get(targetKey);
                if (!from || !to) return null;
                return edgePath(from, to, `re-${targetKey}`, focusVisual);
              })}

            {/* parent -> member lines (all depths, subtle) */}
            {visiblePills.map(({ dot, parentPos }) => {
              const dp = pillPos.get(dot.key);
              if (!dp || !parentPos) return null;
              return edgePath(parentPos, dp, `dl-${dot.key}`, {
                stroke: undefined,
                opacity: selectedKey ? (nodeOpacity(dot.key) >= 1 ? 0.5 : 0.06) : 0.2,
                width: 1.1,
              });
            })}

            {/* member pills (all depths; outline color = depth) */}
            {visiblePills.map(({ dot, depth, ring }, di) => {
              const dp = pillPos.get(dot.key);
              if (!dp) return null;
              const isSel = selectedKey === dot.key;
              const isConn = connectedKeys.has(dot.key);
              const w = Math.min(168, Math.max(120, dot.label.length * 6.4 + 58));
              return (
                <g
                  key={dot.key}
                  data-node="pill"
                  transform={`translate(${dp.x}, ${dp.y})`}
                  className="transition-transform duration-500 ease-out"
                  style={{
                    transitionDelay: `${di * 15}ms`,
                    opacity: mounted ? nodeOpacity(dot.key) : 0,
                    filter: isSel ? "drop-shadow(0 0 10px rgba(56,189,248,0.55))" : undefined,
                  }}
                  onMouseEnter={() => setHoverKey(dot.key)}
                  onMouseLeave={() => setHoverKey(null)}
                  onClick={() =>
                    dot.children?.length
                      ? drillDot(dot, ring)
                      : handleDotClick(dot)
                  }
                >
                  <title>{`${dot.label} — ${dot.meta}`}</title>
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
                  <g
                    transform={`translate(${-w / 2 + 13}, 0)`}
                    className="cursor-pointer"
                    onClick={(e) => handleIconClick(e, dot)}
                  >
                    <title>Show dependencies</title>
                    <circle cx={0} cy={0} r={10} fill="transparent" />
                    <circle cx={0} cy={0} r={8} fill="none" stroke="#6ea8ff" strokeWidth={1.2} />
                    <text x={0} y={3.5} textAnchor="middle" fill="#6ea8ff" className="text-[11px] font-bold">
                      ^
                    </text>
                  </g>
                  <text
                    x={-w / 2 + 27}
                    y={4}
                    className={
                      isSel
                        ? "fill-white text-[11.5px] font-semibold cursor-pointer"
                        : "fill-foreground/85 text-[11.5px] cursor-pointer"
                    }
                  >
                    {truncate(dot.label, 16)}
                  </text>
                  <g
                    transform={`translate(${w / 2 - 13}, 0)`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectNode(dot.graphNode);
                    }}
                  >
                    <title>Inspect — core 5 pillars</title>
                    <circle cx={0} cy={0} r={10} fill="transparent" />
                    <circle
                      cx={0}
                      cy={0}
                      r={8}
                      fill="var(--surface-2)"
                      stroke="#6ea8ff"
                      strokeWidth={1.1}
                    />
                    <text
                      x={0}
                      y={3.5}
                      textAnchor="middle"
                      className="fill-[#7dd3fc] text-[10px] font-bold italic"
                      style={{ fontFamily: "Georgia, serif" }}
                    >
                      i
                    </text>
                  </g>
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
              data-node="hub"
              className="animate-node-in cursor-pointer"
              style={{ transformOrigin: `${hubPos.x}px ${hubPos.y}px` }}
              onClick={stepBack}
              opacity={selectedKey ? 0.8 : 1}
            >
              {/* GraphCanvas center: r84 disc + r100 hairline, label + kind only */}
              <circle cx={hubPos.x} cy={hubPos.y} r={100} fill="none" stroke="var(--border)" strokeWidth={1} />
              <circle cx={hubPos.x} cy={hubPos.y} r={84} fill="#0a1120" stroke="#2f7fe8" strokeWidth={1.5} />
              <text
                x={hubPos.x}
                y={hubPos.y - 6}
                textAnchor="middle"
                className="fill-white text-[18px] font-bold tracking-tight"
              >
                {truncate(centerNodeLabel, 16)}
              </text>
              <text x={hubPos.x} y={hubPos.y + 18} textAnchor="middle" className="fill-primary font-mono text-[11px] font-semibold tracking-normal">
                {centerHubLabel}
              </text>
              {/* Single-repo parity: center node carries its own inspect (i)
                  badge in the top-right quadrant; clicking it never navigates. */}
              {navTop && (
                <g
                  transform={`translate(${hubPos.x + 42}, ${hubPos.y - 38})`}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectNode(
                      navTop.kind === "dot" ? navTop.dot.graphNode : navTop.ring.graphNode,
                    );
                  }}
                >
                  <title>Inspect — core 5 pillars</title>
                  <circle cx={0} cy={0} r={9} fill="var(--surface-2)" stroke="#2f7fe8" strokeWidth={1} />
                  <text x={0} y={3.5} textAnchor="middle" fill="#7dd3fc" className="text-[10px] font-bold italic" style={{ fontFamily: "Georgia, serif" }}>
                    i
                  </text>
                </g>
              )}
              {/* Stats line below the circle (GraphCanvas techline slot, cy+130):
                  root shows totals, drilled levels show the item count —
                  the disc itself stays clean with just label + kind. */}
              {navPath.length === 0 && hubFileTotal > 0 ? (
                <text
                  x={hubPos.x}
                  y={hubPos.y + 130}
                  textAnchor="middle"
                  className="fill-muted-foreground font-mono text-[11px]"
                >
                  {hubFileTotal.toLocaleString()} files · {hubEdgeTotal} links
                </text>
              ) : navPath.length > 0 && centerDisplayBadge ? (
                <text
                  x={hubPos.x}
                  y={hubPos.y + 130}
                  textAnchor="middle"
                  className="fill-muted-foreground font-mono text-[11px]"
                >
                  {truncate(centerDisplayBadge, 30)}
                </text>
              ) : null}
            </g>

            {/* ring cards */}
            {rings.map((ring, ri) => {
              const p = ringPosOf.get(ring.id) ?? hubPos;
              // GraphCanvas uniform cards: 260×56, dense 200×46.
              const dense = rings.length > 14;
              const w = dense ? 200 : 260;
              const cardH = dense ? 46 : 56;
              const open = isExpanded(ring.id);
              const isSel = selectedRingId === ring.id;
              const badgeW = ring.badge ? ring.badge.label.length * 5.4 + 26 : 0;
              return (
                <g
                  key={ring.id}
                  data-node="ring"
                  transform={`translate(${mounted ? p.x : hubPos.x}, ${mounted ? p.y : hubPos.y})`}
                  className="transition-transform duration-500 ease-out cursor-pointer"
                  style={{
                    opacity: mounted ? ringOpacity(ring) : 0,
                    transitionDelay: `${ri * 30}ms`,
                  }}
                  onClick={() =>
                    ring.dots.length ? drillRing(ring) : clickRing(ring)
                  }
                >
                  <title>{`${ring.label} — ${ring.meta}`}</title>
                  {ring.badge && (
                    <g transform={`translate(${w / 2 - badgeW / 2 + 6}, ${-cardH / 2 - 10})`}>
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
                    y={-cardH / 2}
                    width={w}
                    height={cardH}
                    rx={12}
                    fill={isSel ? "var(--surface-2)" : "var(--surface)"}
                    stroke={isSel ? "var(--primary)" : "var(--border)"}
                    strokeWidth={isSel ? 2 : 1}
                    className="shadow-lg"
                  />
                  <g
                    transform={`translate(${w / 2 - 52}, 0)`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedRingId(ring.id);
                      setDepKey(`ring:${ring.id}`);
                    }}
                  >
                    <title>Show dependencies</title>
                    <circle cx={0} cy={0} r={11} fill="transparent" />
                    <circle cx={0} cy={0} r={9} fill="none" stroke="#6ea8ff" strokeWidth={1.2} />
                    <text x={0} y={3.5} textAnchor="middle" fill="#6ea8ff" className="text-[11px] font-bold">
                      ^
                    </text>
                  </g>
                  <g
                    transform={`translate(${w / 2 - 24}, 0)`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectNode(ring.graphNode);
                    }}
                  >
                    <title>Inspect — core 5 pillars</title>
                    <circle cx={0} cy={0} r={11} fill="transparent" />
                    <circle cx={0} cy={0} r={9} fill="var(--surface-2)" stroke="#6ea8ff" strokeWidth={1} />
                    <text
                      x={0}
                      y={3.5}
                      textAnchor="middle"
                      className="fill-[#7dd3fc] text-[10px] font-bold italic"
                      style={{ fontFamily: "Georgia, serif" }}
                    >
                      i
                    </text>
                  </g>
                  <circle cx={-w / 2 + 18} cy={-4} r={4} fill="#38bdf8" />
                  <text
                    x={-w / 2 + 32}
                    y={-2}
                    className="fill-foreground text-[12px] font-semibold tracking-tight"
                  >
                    {truncate(ring.label, dense ? 17 : 20)}
                  </text>
                  <text
                    x={-w / 2 + 32}
                    y={14}
                    className="fill-muted-foreground font-mono text-[9px]"
                  >
                    {truncate(ring.sub ?? `${ring.dots.length} repos`, dense ? 26 : 34)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        )}
      </div>

      {/* right inspector drawer — overlays the stage, never squashes it */}
      {(panelDot || panelRing) && drawerOpen && (
        <aside className="border-border/60 bg-surface/95 absolute top-3 right-3 bottom-3 z-20 w-[340px] max-w-[35vw] overflow-y-auto rounded-2xl border p-5 shadow-2xl">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close inspector"
              className="text-muted-foreground hover:text-foreground text-lg leading-none transition-colors"
            >
              ×
            </button>
          </div>
          <div className="space-y-5">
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
                      onClick={() => {
                        setDepFocus(false);
                        selectDot(dot.key);
                      }}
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
                        className="border-border/60 bg-surface/50 hover:border-primary/50 rounded-lg border px-1.5 py-2 text-left transition-colors"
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
                          title={card.value}
                          className={`mt-1 block truncate text-[9.5px] leading-tight font-medium ${TONE_TEXT[card.tone]}`}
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
        </aside>
      )}
        </>
      )}
      {depCenter && (
        <DependencyView
          centerLabel={depCenter.label}
          centerSub={depCenter.sub}
          crumbs={depCenter.crumbs.map((c) => ({
            label: c.label,
            onClick: () => {
              if (!c.key) {
                setDepKey(null);
                reset();
              } else if (c.key.startsWith("ring:")) {
                jumpToKey(c.key);
              } else {
                jumpToKey(c.key);
              }
            },
          }))}
          usedBy={groupItems(depCenter.usedBy)}
          dependsOn={groupItems(depCenter.depends)}
          totalCount={dotIndex.size + rings.length}
          onClose={() => setDepKey(null)}
          onJump={(key) => jumpToKey(key)}
        />
      )}
    </div>
  );
}

/* Cream dependency view (white-UI reference): USED BY groups on the left,
   center node, DEPENDS ON groups on the right, grouped by Domain › Subdomain. */
type DepGroup = { label: string; count: number; firstKey: string | null };

const DEP_COLORS = ["#7fb069", "#6ea8ff", "#d9a441", "#c9a86a", "#8fa8c8", "#b08968", "#7d9b76"];
const DEP_CENTER_COLORS = ["#3d9970", "#2563eb", "#b7791f", "#8a6d3b", "#4a6fa5", "#96705a", "#5b8c5a"];

function DependencyView({
  centerLabel,
  centerSub,
  crumbs,
  usedBy,
  dependsOn,
  totalCount,
  onClose,
  onJump,
}: {
  centerLabel: string;
  centerSub: string;
  crumbs: Array<{ label: string; onClick: () => void }>;
  usedBy: DepGroup[];
  dependsOn: DepGroup[];
  totalCount: number;
  onClose: () => void;
  onJump: (key: string) => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 900, h: 540 });
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const leftShown = usedBy.slice(0, 7);
  const rightShown = dependsOn.slice(0, 7);
  const leftRest = usedBy.slice(7);
  const rightRest = dependsOn.slice(7);
  const shownThings =
    leftShown.length + rightShown.length + (leftRest.length ? 1 : 0) + (rightRest.length ? 1 : 0) + 1;
  const usedTotal = usedBy.reduce((n, g) => n + g.count, 0);
  const depTotal = dependsOn.reduce((n, g) => n + g.count, 0);
  const centerColor = DEP_CENTER_COLORS[
    [...centerLabel].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0) %
      DEP_CENTER_COLORS.length
  ]!;

  const W = size.w;
  const H = size.h;
  const ccx = W / 2;
  const ccy = H / 2;
  const CARD_H = 60;
  const GAP = 14;
  const cardCenterY = (i: number, m: number) =>
    ccy - (m * CARD_H + (m - 1) * GAP) / 2 + i * (CARD_H + GAP) + CARD_H / 2;
  const edgeY = (i: number, m: number) =>
    ccy + Math.max(-54, Math.min(54, (i - (m - 1) / 2) * 30));

  const groupCard = (g: DepGroup, i: number) => (
    <button
      key={`${g.label}-${i}`}
      type="button"
      onClick={() => g.firstKey && onJump(g.firstKey)}
      className="w-full rounded-xl border border-[#ddd9c9] bg-white px-4 py-3 text-left shadow-[0_1px_4px_rgba(60,50,20,0.08)] transition-colors hover:border-[#b9a86a]"
      style={{ background: "#ffffff", borderColor: "#ddd9c9", color: "#23272f" }}
    >
      <span className="block truncate text-[14px] font-semibold text-[#23272f]">{g.label}</span>
      <span className="mt-0.5 block text-[12px] text-[#7a7f8a]">
        {g.count} node{g.count === 1 ? "" : "s"}
      </span>
    </button>
  );
  const otherCard = (rest: DepGroup[]) => (
    <div
      key="other-groups"
      className="w-full rounded-xl border border-dashed border-[#ddd9c9] bg-white/60 px-4 py-3 text-left"
    >
      <span className="block text-[14px] font-semibold text-[#6b7280]">
        +{rest.length} other group{rest.length === 1 ? "" : "s"}
      </span>
      <span className="mt-0.5 block text-[12px] text-[#7a7f8a]">
        {rest.reduce((n, g) => n + g.count, 0)} nodes
      </span>
    </div>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-[#fdfcf6] text-[#1c2027]"
      style={{ background: "#fdfcf6", color: "#1c2027" }}
    >
      <div className="flex items-center justify-between px-5 pt-4">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-[13px]">
          {crumbs.map((crumb, i) => (
            <span key={`${crumb.label}-${i}`} className="flex items-center gap-1.5">
              {i > 0 && <span className="text-[#9aa0aa]">›</span>}
              <button
                type="button"
                onClick={crumb.onClick}
                className={
                  i === crumbs.length - 1
                    ? "font-semibold text-[#1c2027]"
                    : "text-[#6b7280] transition-colors hover:text-[#1c2027]"
                }
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </nav>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dependency view"
          className="text-xl leading-none text-[#6b7280] transition-colors hover:text-[#1c2027]"
        >
          ×
        </button>
      </div>
      <p className="px-5 pt-1 text-[12px] text-[#8a8f9a]">
        {shownThings} things on screen · {totalCount.toLocaleString()} nodes in total
      </p>

      <div ref={bodyRef} className="relative min-h-0 flex-1 overflow-hidden">
        <span className="absolute top-3 left-6 text-[12px] tracking-[0.14em] text-[#9aa0aa]">
          USED BY · {usedTotal}
        </span>
        <span className="absolute top-3 right-6 text-[12px] tracking-[0.14em] text-[#9aa0aa]">
          DEPENDS ON · {depTotal}
        </span>

        <svg
          className="absolute inset-0 h-full w-full"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="dep-arrow"
              viewBox="0 0 10 10"
              refX={8}
              refY={5}
              markerWidth={7}
              markerHeight={7}
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
            </marker>
          </defs>
          {leftShown.map((g, i) => {
            const y1 = cardCenterY(i, leftShown.length);
            const y2 = edgeY(i, leftShown.length);
            return (
              <path
                key={`u-${g.label}-${i}`}
                d={`M 248 ${y1} C ${ccx - 140} ${y1}, ${ccx - 140} ${y2}, ${ccx - 78} ${y2}`}
                fill="none"
                stroke={DEP_COLORS[i % DEP_COLORS.length]}
                strokeWidth={3}
                strokeOpacity={0.55}
                markerEnd="url(#dep-arrow)"
              />
            );
          })}
          {rightShown.map((g, i) => {
            const y1 = edgeY(i, rightShown.length);
            const y2 = cardCenterY(i, rightShown.length);
            return (
              <path
                key={`d-${g.label}-${i}`}
                d={`M ${ccx + 78} ${y1} C ${ccx + 140} ${y1}, ${W - 248 - 60} ${y2}, ${W - 248} ${y2}`}
                fill="none"
                stroke={DEP_COLORS[i % DEP_COLORS.length]}
                strokeWidth={3}
                strokeOpacity={0.55}
                markerEnd="url(#dep-arrow)"
              />
            );
          })}
        </svg>

        <div className="absolute top-1/2 left-6 flex w-56 -translate-y-1/2 flex-col gap-3.5">
          {leftShown.map(groupCard)}
          {leftRest.length > 0 && otherCard(leftRest)}
          {usedTotal === 0 && (
            <p className="text-[12px] text-[#9aa0aa]">Nothing recorded as using this yet.</p>
          )}
        </div>

        <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
          <div
            className="flex h-36 w-36 items-center justify-center rounded-full shadow-[0_10px_30px_rgba(60,50,20,0.18)]"
            style={{ background: centerColor, width: 144, height: 144, flexShrink: 0 }}
          >
            <span className="px-4 text-center text-[17px] leading-tight font-bold text-white">
              {centerLabel}
            </span>
          </div>
          <p className="mt-3 text-sm text-[#6b7280]">{centerSub}</p>
        </div>

        <div className="absolute top-1/2 right-6 flex w-56 -translate-y-1/2 flex-col gap-3.5">
          {rightShown.map(groupCard)}
          {rightRest.length > 0 && otherCard(rightRest)}
          {depTotal === 0 && (
            <p className="text-right text-[12px] text-[#9aa0aa]">No recorded dependencies.</p>
          )}
        </div>
      </div>
    </div>
  );
}

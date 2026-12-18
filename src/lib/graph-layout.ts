/**
 * Universal radial layout for the system map.
 *
 * Pure geometry, no repo-specific knowledge: given a node count and a
 * viewport (in the same units as the output), it returns node centers
 * that provably do not overlap. Placement is deterministic (evenly
 * spaced angles per ring, rings filled from the inside out), so the
 * same input always produces the same picture on every repository.
 *
 * Card geometry is fixed by contract (every card the renderer draws is
 * CARD_W x CARD_H with text clamped to fit), which is what makes the
 * no-overlap guarantee possible: layout reserves exactly CARD_W x
 * CARD_H per node, plus CENTER_R for the root node.
 */

export const CARD_W = 252;
export const CARD_H = 58;
export const CENTER_R = 100; // root circle (r=84) plus its hairline ring (r=100)
export const GAP = 24; // minimum clear space between adjacent cards
export const PADDING = 32; // clear space between the outermost cards and the view edge

export type LayoutPoint = { x: number; y: number };

export type RadialLayout = {
  /** Per-node centers, same order as the input list. */
  points: LayoutPoint[];
  /** Ring index per node (0 = innermost). */
  ringOf: number[];
  /** Radius of each ring, innermost first. */
  ringRadii: number[];
  /** Full geometry in an origin-centered coordinate space (pre-fit). */
  width: number;
  height: number;
  /** Nodes the layout could not place within the ring cap (tail, in input order). */
  hidden: number[];
  /** Fit scale for this drawing in the requested viewport (≤ 1). */
  scale: number;
};

type CardDims = { w: number; h: number };

function ringCapacity(radius: number, card: CardDims): number {
  // Adjacent centers on a ring of radius R with k cards are
  // theta = 2pi/k apart. Two axis-aligned boxes overlap when BOTH
  // |dx| < card.w+GAP and |dy| < card.h+GAP. The minimum over ring
  // orientations of that predicate is the binding constraint; sample
  // the orientation to find the largest safe k.
  let maxK = 0;
  for (let k = 2; k <= 256; k += 1) {
    const step = (2 * Math.PI) / k;
    let ok = true;
    for (let s = 0; s < 24 && ok; s += 1) {
      const base = (s / 24) * step;
      const chord = 2 * radius * Math.sin(step / 2);
      const dx = Math.abs(chord * Math.cos(base + step / 2));
      const dy = Math.abs(chord * Math.sin(base + step / 2));
      if (dx < card.w + GAP && dy < card.h + GAP) ok = false;
    }
    if (!ok) break;
    maxK = k;
  }
  return maxK;
}

const capacityCache = new Map<string, number>();
function ringCapacityCached(radius: number, card: CardDims): number {
  const key = `${Math.round(radius)}:${Math.round(card.w)}x${Math.round(card.h)}`;
  const hit = capacityCache.get(key);
  if (hit !== undefined) return hit;
  const value = ringCapacity(radius, card);
  capacityCache.set(key, value);
  return value;
}

const MAX_RINGS = 8;

/** Fitted scale for a drawing of `extents` inside `viewport` (never > 1). */
export function fitScale(
  extents: { width: number; height: number },
  viewport: { width: number; height: number },
): number {
  const availW = Math.max(1, viewport.width - PADDING * 2);
  const availH = Math.max(1, viewport.height - PADDING * 2);
  return Math.min(1, availW / Math.max(1, extents.width), availH / Math.max(1, extents.height));
}

/**
 * Lays out `count` nodes at natural card size.
 *
 * Model: the renderer draws the whole scene inside one SVG group and
 * applies the view transform (fit scale, plus user pan/zoom) to that
 * group. Zooming out therefore shrinks cards *with* the drawing, so
 * a layout that is overlap-free at natural size stays overlap-free
 * at every zoom. (The alternative — fixed-size cards over a shrunk
 * drawing — is what made the old renderer overlap: 40 cards at
 * 252x58 cannot tile a 1280x720 viewport at natural size, full stop.)
 *
 * `viewport` only shapes the ellipse aspect. Nodes that do not fit
 * within MAX_RINGS are reported in `hidden` for the "+N more" note.
 */
export function layoutRadial(count: number, viewport: { width: number; height: number }): RadialLayout {
  if (count <= 0)
    return { points: [], ringOf: [], ringRadii: [], width: 0, height: 0, hidden: [], scale: 1 };

  const aspect = Math.max(0.5, Math.min(3, viewport.width / Math.max(1, viewport.height)));
  const layout = layoutOnce(count, viewport, aspect, MAX_RINGS, { w: CARD_W, h: CARD_H });
  layout.scale = fitScale(layout, viewport);
  return layout;
}

function layoutOnce(
  count: number,
  viewport: { width: number; height: number },
  aspect: number,
  ringsWanted: number,
  card: CardDims,
): RadialLayout {
  void viewport;
  const points: LayoutPoint[] = [];
  const ringOf: number[] = [];
  const ringRadii: number[] = [];
  const radiusX = (radius: number) => radius * Math.sqrt(aspect);
  const radiusY = (radius: number) => radius / Math.sqrt(aspect);
  const ringStart = CENTER_R + Math.hypot(card.w, card.h) / 2 + GAP;
  const ringStep = card.h + GAP;

  const radii: number[] = [];
  for (let ring = 0; ring < Math.max(1, Math.min(ringsWanted, MAX_RINGS)); ring += 1)
    radii.push(ringStart + ring * ringStep);

  // Greedy ring insertion: nodes go ring by ring (input order is the
  // renderer's priority order). Each candidate position is accepted
  // only if its effective card box overlaps no already-placed box and
  // clears the root disc; otherwise the angle sweeps in small steps
  // around the ring, then falls through to the next ring. This is
  // deterministic and guarantees the no-overlap invariant by
  // construction rather than by post-hoc repair.
  const clearOfPlaced = (x: number, y: number): boolean => {
    if (Math.hypot(x, y) < CENTER_R + Math.hypot(card.w, card.h) / 2 + GAP) return false;
    for (const p of points) {
      if (Math.abs(p.x - x) < card.w + GAP && Math.abs(p.y - y) < card.h + GAP) return false;
    }
    return true;
  };

  let placed = 0;
  for (let ring = 0; ring < radii.length && placed < count; ring += 1) {
    const radius = radii[ring]!;
    const capacity = ringCapacityCached(Math.min(radiusX(radius), radiusY(radius)), card);
    if (capacity <= 0) continue;
    const take = Math.min(capacity, count - placed);
    const slots = Math.max(take, capacity);
    const baseOffset = ring % 2 === 0 ? 0 : Math.PI / slots;
    let ringPlaced = 0;
    for (let i = 0; i < take && placed < count; i += 1) {
      const baseAngle = (i / slots) * Math.PI * 2 - Math.PI / 2 + baseOffset;
      let spot: LayoutPoint | null = null;
      for (let probe = 0; probe < 48; probe += 1) {
        const angle = baseAngle + (probe / 48) * Math.PI * 2;
        const x = Math.cos(angle) * radiusX(radius);
        const y = Math.sin(angle) * radiusY(radius);
        if (clearOfPlaced(x, y)) {
          spot = { x, y };
          break;
        }
      }
      if (!spot) continue; // ring full at this density; next ring takes the rest
      points.push(spot);
      ringOf.push(ring);
      placed += 1;
      ringPlaced += 1;
    }
    if (ringPlaced > 0) ringRadii.push(radius);
  }
  // (No post-hoc repair: greedy insertion above guarantees the
  // no-overlap invariant by construction.)

  const hidden: number[] = [];
  for (let i = placed; i < count; i += 1) hidden.push(i);

  const outer = ringRadii[ringRadii.length - 1] ?? ringStart;
  return {
    points,
    ringOf,
    ringRadii,
    width: 2 * (radiusX(outer) + card.w / 2),
    height: 2 * (radiusY(outer) + card.h / 2),
    hidden,
    scale: 1,
  };
}

/**
 * Uniform scale + translation that fits a layout extents box
 * (width x height, centered at 0,0) inside a viewport with PADDING.
 * Never scales up beyond 1: a crisp drawing stays crisp and small
 * graphs simply sit centered at natural size.
 */
export function fitTransform(
  extents: { width: number; height: number },
  viewport: { width: number; height: number },
): { scale: number; tx: number; ty: number } {
  const availW = Math.max(1, viewport.width - PADDING * 2);
  const availH = Math.max(1, viewport.height - PADDING * 2);
  const scale = Math.min(1, availW / Math.max(1, extents.width), availH / Math.max(1, extents.height));
  return {
    scale,
    tx: viewport.width / 2,
    ty: viewport.height / 2,
  };
}

/** Node centers in viewport coordinates after fitting. */
export function fitPoints(
  points: LayoutPoint[],
  extents: { width: number; height: number },
  viewport: { width: number; height: number },
): LayoutPoint[] {
  const { scale, tx, ty } = fitTransform(extents, viewport);
  return points.map((p) => ({ x: tx + p.x * scale, y: ty + p.y * scale }));
}

export type ViewTransform = { k: number; x: number; y: number };

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;

/** The fitted view for a layout: centered, whole drawing visible. */
export function viewForFit(
  extents: { width: number; height: number },
  viewport: { width: number; height: number },
): ViewTransform {
  const { scale, tx, ty } = fitTransform(extents, viewport);
  return { k: scale, x: tx, y: ty };
}

/**
 * Keeps a user pan/zoom sane: zoom within [MIN_ZOOM, MAX_ZOOM], and the
 * translation clamped so at least part of the fitted drawing stays on
 * screen (the drawing is centered at the viewport center by fit, so
 * |x - vw/2| and |y - vh/2| are bounded by the viewport size).
 */
export function clampView(
  view: ViewTransform,
  viewport: { width: number; height: number },
): ViewTransform {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k));
  const maxDx = viewport.width;
  const maxDy = viewport.height;
  return {
    k,
    x: Math.min(viewport.width / 2 + maxDx, Math.max(viewport.width / 2 - maxDx, view.x)),
    y: Math.min(viewport.height / 2 + maxDy, Math.max(viewport.height / 2 - maxDy, view.y)),
  };
}

/**
 * AABB overlap test for axis-aligned cards. Returns the first
 * overlapping pair (indices into `points`), or null when clean.
 */
export function findOverlap(
  points: LayoutPoint[],
  cardW: number = CARD_W,
  cardH: number = CARD_H,
): { a: number; b: number } | null {
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dx = Math.abs(points[i]!.x - points[j]!.x);
      const dy = Math.abs(points[i]!.y - points[j]!.y);
      if (dx < cardW && dy < cardH) return { a: i, b: j };
    }
  }
  return null;
}

import { describe, expect, test } from "bun:test";
import {
  CARD_H,
  CARD_W,
  CENTER_R,
  GAP,
  clampView,
  fitPoints,
  fitTransform,
  findOverlap,
  layoutRadial,
  PADDING,
  viewForFit,
} from "../src/lib/graph-layout";

const VIEWPORTS = {
  "1280x720": { width: 1280, height: 720 },
  "1440x900": { width: 1440, height: 900 },
} as const;

function assertClean(count: number, viewport: { width: number; height: number }) {
  const layout = layoutRadial(count, viewport);
  // Natural size: zero overlaps, root clearance, all placed.
  expect(layout.hidden).toEqual([]);
  expect(layout.points).toHaveLength(count);
  expect(findOverlap(layout.points)).toBeNull();
  for (const p of layout.points) {
    expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(CENTER_R + GAP);
  }
  // Fitted (the renderer's transform): the whole drawing is inside the
  // viewport with padding, and cards — scaled by the same factor —
  // still do not overlap.
  const fitted = fitPoints(layout.points, layout, viewport);
  const k = layout.scale;
  for (const p of fitted) {
    expect(p.x - (CARD_W * k) / 2).toBeGreaterThanOrEqual(0);
    expect(p.x + (CARD_W * k) / 2).toBeLessThanOrEqual(viewport.width);
    expect(p.y - (CARD_H * k) / 2).toBeGreaterThanOrEqual(0);
    expect(p.y + (CARD_H * k) / 2).toBeLessThanOrEqual(viewport.height);
  }
  expect(findOverlap(fitted, CARD_W * k, CARD_H * k)).toBeNull();
  return { layout, fitted };
}

describe("layoutRadial - required size cases", () => {
  test("small repo (~5 nodes) at 1280x720 and 1440x900", () => {
    for (const viewport of Object.values(VIEWPORTS)) assertClean(5, viewport);
  });

  test("medium repo (12-15 nodes) at 1280x720 and 1440x900", () => {
    for (const n of [12, 15])
      for (const viewport of Object.values(VIEWPORTS)) assertClean(n, viewport);
  });

  test("large repo (25+ nodes) at 1280x720 and 1440x900", () => {
    for (const n of [25, 40])
      for (const viewport of Object.values(VIEWPORTS)) assertClean(n, viewport);
  });

  test("extreme counts still place or report hidden, never overlap", () => {
    for (const viewport of Object.values(VIEWPORTS)) {
      const layout = layoutRadial(200, viewport);
      // ring cap reached: the tail must be reported, not drawn overlapping
      expect(layout.hidden.length).toBeGreaterThan(0);
      expect(findOverlap(layout.points)).toBeNull();
      const fitted = fitPoints(layout.points, layout, viewport);
      expect(findOverlap(fitted, CARD_W * layout.scale, CARD_H * layout.scale)).toBeNull();
    }
  });

  test("deterministic: same input, same geometry", () => {
    const a = layoutRadial(14, VIEWPORTS["1280x720"]);
    const b = layoutRadial(14, VIEWPORTS["1280x720"]);
    expect(a.points).toEqual(b.points);
    expect(a.ringRadii).toEqual(b.ringRadii);
  });

  test("small layouts stay at natural scale (no upscale)", () => {
    const layout = layoutRadial(5, VIEWPORTS["1440x900"]);
    const t = fitTransform(layout, VIEWPORTS["1440x900"]);
    expect(t.scale).toBe(1);
    expect(t.tx).toBe(720);
    expect(t.ty).toBe(450);
  });

  test("degenerate inputs are safe", () => {
    expect(layoutRadial(0, VIEWPORTS["1280x720"]).points).toEqual([]);
    const one = layoutRadial(1, VIEWPORTS["1280x720"]);
    expect(one.points).toHaveLength(1);
    expect(findOverlap(one.points)).toBeNull();
    expect(PADDING).toBeGreaterThan(0);
  });
});

describe("view transform (pan/zoom/fit)", () => {
  test("viewForFit centers the fitted scale and clears user transform", () => {
    const layout = layoutRadial(25, VIEWPORTS["1280x720"]);
    const view = viewForFit(layout, VIEWPORTS["1280x720"]);
    expect(view.k).toBeLessThanOrEqual(1);
    expect(view.x).toBe(640);
    expect(view.y).toBe(360);
  });

  test("clampView keeps zoom in [0.25, 2.5] and content reachable", () => {
    expect(clampView({ k: 100, x: 0, y: 0 }, { width: 1280, height: 720 }).k).toBe(2.5);
    expect(clampView({ k: 0.01, x: 0, y: 0 }, { width: 1280, height: 720 }).k).toBe(0.25);
    // panning far away is pulled back so content stays reachable:
    // translation stays within one viewport of the fitted center
    const clamped = clampView({ k: 1, x: 99999, y: -99999 }, { width: 1280, height: 720 });
    expect(Math.abs(clamped.x - 640)).toBeLessThanOrEqual(1280);
    expect(Math.abs(clamped.y - 360)).toBeLessThanOrEqual(720);
  });
});

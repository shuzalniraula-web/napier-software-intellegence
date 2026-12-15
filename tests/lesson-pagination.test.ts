import { describe, expect, test } from "bun:test";
import { filterLessons, pageLessons, type ConsequenceLesson } from "../src/lib/neural-consequence";

const lesson = (over: Partial<ConsequenceLesson>): ConsequenceLesson =>
  ({
    id: over.id ?? "x",
    repository: "acme/billing",
    path: "src/lib/x.ts",
    kind: "unproven",
    title: "Not enough outcomes yet",
    lesson: "plain lesson text",
    confidence: 0.5,
    reviews: 3,
    resolved: 0,
    breaks: 0,
    caught: 0,
    misses: 0,
    falseAlarms: 0,
    breakRate: 0,
    breakRatePercent: 0,
    baseRate: 0.1,
    lift: 1,
    riskMultiplier: 1,
    firstAt: "2026-11-01T00:00:00Z",
    lastAt: "2026-12-01T00:00:00Z",
    evidenceRefs: [],
    calibration: {} as ConsequenceLesson["calibration"],
    ...over,
  }) as ConsequenceLesson;

const many = Array.from({ length: 120 }, (_, i) =>
  lesson({
    id: `l${i}`,
    path: `src/lib/file-${i}.ts`,
    kind: i % 3 === 0 ? "protected-path" : "unproven",
    resolved: i % 3 === 0 ? i : 0,
    lastAt: `2026-12-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`,
  }),
);

describe("lesson paging (thousands of lessons stay navigable)", () => {
  test("pageLessons slices with total + hasMore across pages", () => {
    const first = pageLessons(many, { limit: 25, offset: 0 });
    expect(first.page.length).toBe(25);
    expect(first.total).toBe(120);
    expect(first.hasMore).toBe(true);
    const last = pageLessons(many, { limit: 25, offset: 100 });
    expect(last.page.length).toBe(20);
    expect(last.hasMore).toBe(false);
  });

  test("proven-first ordering: resolved desc, then most recent", () => {
    const { page } = pageLessons(many, { limit: 5, offset: 0 });
    expect(page.every((l) => l.resolved > 0)).toBe(true);
    expect(page[0]!.resolved).toBeGreaterThanOrEqual(page[4]!.resolved);
  });

  test("kind filters: proven / watching / specific kind", () => {
    expect(filterLessons(many, { kind: "proven" }).every((l) => l.kind !== "unproven")).toBe(true);
    expect(filterLessons(many, { kind: "watching" }).every((l) => l.kind === "unproven")).toBe(
      true,
    );
    expect(
      filterLessons(many, { kind: "protected-path" }).every((l) => l.kind === "protected-path"),
    ).toBe(true);
    expect(filterLessons(many, { kind: "all" }).length).toBe(120);
    expect(filterLessons(many, {}).length).toBe(120);
  });

  test("search matches repository, path, title, and lesson text", () => {
    const hit = filterLessons(
      [lesson({ path: "src/lib/money.ts", lesson: "rounding broke twice" })],
      { q: "MONEY" },
    );
    expect(hit.length).toBe(1);
    const hitText = filterLessons([lesson({ lesson: "rounding broke twice" })], { q: "broke" });
    expect(hitText.length).toBe(1);
    const miss = filterLessons([lesson({})], { q: "checkout" });
    expect(miss.length).toBe(0);
  });

  test("offset beyond the end returns an empty page, not an error", () => {
    const out = pageLessons(many, { limit: 25, offset: 10_000 });
    expect(out.page).toEqual([]);
    expect(out.total).toBe(120);
    expect(out.hasMore).toBe(false);
  });
});

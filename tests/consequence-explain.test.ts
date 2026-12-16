import { describe, expect, test } from "bun:test";
import {
  evidenceRefUrl,
  explainLesson,
  githubCodeUrl,
  lessonDisplay,
} from "../src/lib/consequence-explain";
import type { ConsequenceLesson } from "../src/lib/neural-consequence";

const lesson = (over: Partial<ConsequenceLesson>): ConsequenceLesson =>
  ({
    id: "x",
    repository: "acme/billing",
    path: "src/charge.ts",
    kind: "protected-path",
    title: "Treat this path as protected",
    lesson: "irrelevant here",
    confidence: 0.8,
    reviews: 12,
    resolved: 10,
    breaks: 4,
    caught: 3,
    misses: 1,
    falseAlarms: 0,
    breakRate: 0.4,
    breakRatePercent: 40,
    baseRate: 0.1,
    lift: 4,
    riskMultiplier: 1.5,
    firstAt: "2026-11-01T00:00:00Z",
    lastAt: "2026-12-01T00:00:00Z",
    evidenceRefs: [],
    calibration: {} as ConsequenceLesson["calibration"],
    ...over,
  }) as ConsequenceLesson;

describe("consequence explanations (plain language from measured numbers)", () => {
  test("protected path: what broke + how it was handled", () => {
    const ex = explainLesson(lesson({}));
    expect(ex.what).toContain("4 of 10 checked changes broke (40%)");
    expect(ex.what).toContain("protected");
    expect(ex.handled).toContain("caught 3");
    expect(ex.handled).toContain("missed (1)".replace(" (1)", " (1)"));
  });

  test("blind spot names the misses", () => {
    const ex = explainLesson(lesson({ kind: "blind-spot", misses: 2, caught: 0 }));
    expect(ex.what).toContain("said “safe” and it still broke");
    expect(ex.what).toContain("2 missed breaks");
  });

  test("over-guard names false alarms", () => {
    const ex = explainLesson(lesson({ kind: "over-guard", falseAlarms: 5, breaks: 0 }));
    expect(ex.what).toContain("crying wolf");
    expect(ex.handled).toContain("loosened");
  });

  test("stable path says none broke", () => {
    const ex = explainLesson(lesson({ kind: "stable-path", breaks: 0 }));
    expect(ex.what).toContain("none broke");
  });

  test("unproven never claims a lesson", () => {
    const ex = explainLesson(lesson({ kind: "unproven", resolved: 1, reviews: 3 }));
    expect(ex.what).toContain("Not enough evidence");
    expect(ex.handled).toContain("stays neutral");
  });
});

describe("lessonDisplay (list rows never dump raw payloads)", () => {
  const selfHealJson = JSON.stringify({
    nykSelfHealFix: {
      patternId: "unguarded-fetch",
      patternName: "fetch with no error handling",
      severity: "medium",
      filePath: "src/lib/unsafe.ts",
      originalCode: "export function read(id: string) {\n  return fetch(url);\n}",
      fixedCode:
        "export function read(id: string) {\n  try {\n    return fetch(url);\n  } catch {}\n}",
      origin: "deterministic",
      provider: null,
      changedLines: 7,
      reuseCount: 0,
    },
  });

  test("self-heal JSON becomes one plain sentence + kept evidence", () => {
    const display = lessonDisplay(
      lesson({ kind: "unproven", resolved: 0, reviews: 0, lesson: selfHealJson }),
    );
    expect(display.unproven).toBe(true);
    expect(display.summary).toContain("fetch with no error handling");
    expect(display.summary).toContain("src/lib/unsafe.ts");
    expect(display.summary).toContain("no outcomes checked");
    // The mess being fixed: no raw JSON syntax may reach the row.
    expect(display.summary).not.toContain("{");
    expect(display.summary).not.toContain("originalCode");
    expect(display.fix?.before).toContain("return fetch(url)");
    expect(display.fix?.after).toContain("catch");
    expect(display.fix?.patternName).toBe("fetch with no error handling");
  });

  test("self-heal JSON with checked outcomes is not flagged unproven", () => {
    const display = lessonDisplay(lesson({ resolved: 6, lesson: selfHealJson }));
    expect(display.unproven).toBe(false);
    expect(display.summary).not.toContain("no outcomes checked");
  });

  test("plain lesson text passes through, whitespace collapsed", () => {
    const display = lessonDisplay(lesson({ lesson: "Changes here\n  broke things   often." }));
    expect(display.summary).toBe("Changes here broke things often.");
    expect(display.fix).toBeUndefined();
  });

  test("unrecognised or malformed JSON never renders raw", () => {
    const unknown = lessonDisplay(lesson({ lesson: JSON.stringify({ something: 1 }) }));
    expect(unknown.summary).not.toContain("{");
    expect(unknown.summary).toContain("A lesson was recorded");
    const malformed = lessonDisplay(lesson({ lesson: '{"broken": ' }));
    expect(malformed.summary).not.toContain("{");
    expect(malformed.summary).toContain("A lesson was recorded");
  });

  test("repetitive unproven texts shorten to one calm line", () => {
    const display = lessonDisplay(
      lesson({
        kind: "unproven",
        resolved: 0,
        lesson:
          "No reviewed changes recorded for self-healing/audit-123 yet. The guard stays neutral until real outcomes arrive.",
      }),
    );
    expect(display.summary).toBe(
      "Napier is still watching this path — no reviewed changes recorded yet.",
    );
    expect(display.unproven).toBe(true);
  });

  test("githubCodeUrl builds a HEAD blob link, segments encoded", () => {
    expect(githubCodeUrl("acme/billing", "src/lib/my file.ts")).toBe(
      "https://github.com/acme/billing/blob/HEAD/src/lib/my%20file.ts",
    );
    expect(githubCodeUrl("acme/billing", "./src\\lib\\x.ts")).toBe(
      "https://github.com/acme/billing/blob/HEAD/src/lib/x.ts",
    );
    expect(githubCodeUrl("acme/billing", null)).toBeNull();
    expect(githubCodeUrl("acme/billing", "  ")).toBeNull();
  });

  test("evidenceRefUrl links commit shas and PR refs, leaves labels plain", () => {
    expect(evidenceRefUrl("acme/billing", "b0f3dfa9c1e2")).toBe(
      "https://github.com/acme/billing/commit/b0f3dfa9c1e2",
    );
    expect(evidenceRefUrl("acme/billing", "#123")).toBe("https://github.com/acme/billing/pull/123");
    expect(evidenceRefUrl("acme/billing", "pr:45")).toBe("https://github.com/acme/billing/pull/45");
    expect(evidenceRefUrl("acme/billing", "42")).toBe("https://github.com/acme/billing/pull/42");
    expect(evidenceRefUrl("acme/billing", "ci:123")).toBeNull();
    expect(evidenceRefUrl("acme/billing", "deploy-2026-12-01")).toBeNull();
  });

  test("flat fix shape (no wrapper key) is also understood", () => {
    const flat = JSON.stringify({
      patternName: "Empty catch block",
      filePath: "src/lib/demo-bug.ts",
      originalCode: "try { work(); } catch {}",
      fixedCode: "try { work(); } catch (e) { console.error(e); }",
    });
    const display = lessonDisplay(lesson({ kind: "unproven", resolved: 0, lesson: flat }));
    expect(display.summary).toContain("Empty catch block");
    expect(display.fix?.filePath).toBe("src/lib/demo-bug.ts");
  });
});

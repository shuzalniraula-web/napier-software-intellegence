import { describe, expect, test } from "bun:test";
import {
  buildMetricRecords,
  buildPathRecords,
  decodeCursor,
  encodeCursor,
  redactSecrets,
  recordsToCsv,
  type ExplorerInput,
} from "../src/lib/scorecard-explorer";
import type { LedgerEntry } from "../src/lib/consequence-ledger";

const at = (h: number) => new Date(Date.parse("2026-12-29T00:00:00Z") + h * 3_600_000).toISOString();

const joined: LedgerEntry[] = [
  {
    at: at(0),
    prediction: { repository: "o/r", path: "src/pay.ts", paths: ["src/pay.ts"], verdict: "block", ref: "SHA1", prNumber: 7 },
    outcome: { repository: "o/r", eventType: "workflow_run", severity: "error", summary: "tests failed", ref: "sha1", paths: ["src/pay.ts"] },
    outcomeAt: at(2),
    attribution: "exact",
  },
  {
    at: at(1),
    prediction: { repository: "o/r", path: "src/pay.ts", paths: ["src/pay.ts"], verdict: "clear", ref: "sha2" },
    outcome: { repository: "o/r", eventType: "workflow_run", severity: "error", summary: "tests failed", ref: "sha2", paths: ["src/pay.ts"] },
    outcomeAt: at(3),
    attribution: "exact",
  },
  {
    at: at(4),
    prediction: { repository: "o/r", path: "src/ui.ts", verdict: "clear", ref: "sha3" },
    outcome: null,
    attribution: "none",
  },
];

const input: ExplorerInput = {
  joined,
  predictions: joined.map((j) => ({ at: j.at, props: j.prediction, sessionId: null })),
  outcomes: [
    { at: at(2), props: { repository: "o/r", eventType: "workflow_run", severity: "error", summary: "tests failed", ref: "sha1", deliveryId: "d1", paths: ["src/pay.ts"] }, sessionId: "s1" },
    { at: at(2), props: { repository: "o/r", eventType: "workflow_run", severity: "error", summary: "tests failed", ref: "sha1", deliveryId: "d1", paths: ["src/pay.ts"] }, sessionId: "s1-dup" },
    { at: at(3), props: { repository: "o/r", eventType: "workflow_run", severity: "info", summary: "passed", ref: "sha9" }, sessionId: "s2" },
  ],
  lessons: [
    {
      id: "l1",
      repository: "o/r",
      path: "src/pay.ts",
      kind: "blind-spot",
      title: "t",
      lesson: "l",
      confidence: 0.5,
      reviews: 2,
      resolved: 2,
      breaks: 2,
      caught: 1,
      misses: 1,
      falseAlarms: 0,
      breakRate: 0.6,
      breakRatePercent: 60,
      baseRate: 0.25,
      lift: 2.4,
      riskMultiplier: 1.2,
      firstAt: at(0),
      lastAt: at(3),
      evidenceRefs: [],
    } as never,
  ],
  summary: { lessons: 1, protectedPaths: 0, blindSpots: 1, stablePaths: 0 },
};

describe("metric record builders reconcile with card counts", () => {
  test("predictions/resolved/caught counts", () => {
    expect(buildMetricRecords(input, "predictions")).toMatchObject({ cardCount: 3 });
    expect(buildMetricRecords(input, "resolved")).toMatchObject({ cardCount: 2 });
    const caught = buildMetricRecords(input, "caught-breaks");
    expect(caught.cardCount).toBe(1);
    expect(caught.records[0]!.raw["failedPathOverlap"]).toEqual(["src/pay.ts"]);
    expect(caught.records[0]!.status).toBe("true-positive");
  });

  test("ci-outcomes dedupes by delivery id and reports both counts", () => {
    const built = buildMetricRecords(input, "ci-outcomes");
    expect(built.cardCount).toBe(3);
    expect(built.deduped).toBe(2);
    expect(built.records.length).toBe(2);
  });

  test("blind-spots lists the kind with threshold context", () => {
    const built = buildMetricRecords(input, "blind-spots");
    expect(built.cardCount).toBe(1);
    expect(built.records[0]!.detail).toContain("n=2");
  });

  test("path view returns only touching entries plus the lesson first", () => {
    const records = buildPathRecords(input, "src/pay.ts");
    expect(records.length).toBe(3); // lesson + 2 predictions on pay.ts
    expect(records[0]!.title).toContain("Lesson");
    expect(buildPathRecords(input, "src/ui.ts").length).toBe(1);
  });
});

describe("redaction, cursor, csv", () => {
  test("secrets are redacted by key and by value shape", () => {
    const out = redactSecrets({
      token: "abc",
      nested: { apiKey: "sk-1234567890", note: "used Bearer xyz987654321 and nvapi-deadbeefcode" },
      keep: "visible",
    }) as Record<string, unknown>;
    expect(out["token"]).toBe("[redacted]");
    const nested = out["nested"] as Record<string, string>;
    expect(nested["apiKey"]).toBe("[redacted]");
    expect(nested["note"]).not.toContain("xyz987654321");
    expect(nested["note"]).not.toContain("nvapi-");
    expect(out["keep"]).toBe("visible");
  });

  test("cursor round-trips and pagination slices without overlap", () => {
    expect(decodeCursor(encodeCursor(150))).toBe(150);
    expect(decodeCursor("garbage")).toBe(0);
    const records = buildMetricRecords(input, "predictions").records;
    const page1 = records.slice(decodeCursor(encodeCursor(0)), decodeCursor(encodeCursor(0)) + 2);
    const page2 = records.slice(decodeCursor(encodeCursor(2)), decodeCursor(encodeCursor(2)) + 2);
    expect(page1.length + page2.length).toBe(records.length);
    expect(new Set([...page1, ...page2].map((r) => r.id)).size).toBe(records.length);
  });

  test("csv escapes commas and quotes", () => {
    const csv = recordsToCsv([
      { id: "1", at: at(0), title: 'a, "b"', status: "ok", detail: "x,y", path: null, ref: null, prNumber: null, raw: {} },
    ]);
    expect(csv).toContain('"a, ""b"""');
    expect(csv).toContain('"x,y"');
  });
});

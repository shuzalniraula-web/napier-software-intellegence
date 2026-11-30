import { describe, expect, test } from "bun:test";
import { toCsv, toJsonl, type LedgerRow } from "../src/lib/decision-export";

const row: LedgerRow = {
  sequence: 1,
  event_type: "change_guarded",
  actor_github_login: "ada",
  subject: "src/checkout.ts",
  payload: { verdict: "risk", score: 55 },
  prev_hash: "a",
  hash: "b",
  created_at: "2026-12-01T00:00:00Z",
};

describe("decision ledger export", () => {
  test("jsonl contains one JSON object per entry", () => {
    const lines = toJsonl([row]).split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).hash).toBe("b");
  });

  test("csv quotes payload and escapes values", () => {
    const csv = toCsv([row]);
    expect(csv).toContain("sequence,event_type,actor,subject,payload,prev_hash,hash,created_at");
    expect(csv).toContain('"change_guarded"');
    expect(csv).toContain('"ada"');
  });
});

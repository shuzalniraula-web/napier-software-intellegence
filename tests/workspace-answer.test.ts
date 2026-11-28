import { describe, expect, test } from "bun:test";
import {
  ANSWER_MAX_EVIDENCE,
  answerPrompt,
  citationsIn,
  deterministicAnswer,
  evidenceWithIds,
  supportedAnswer,
} from "../src/lib/workspace-answer";

const raw = Array.from({ length: 12 }, (_, index) => ({
  source: "github",
  title: `Evidence ${index}`,
  detail: "A real workspace signal",
  repository: "octo/shop",
  path: "src/checkout.ts",
  actor: "dev",
  at: "2026-01-01",
  strength: "direct" as const,
}));

describe("workspace answer engine", () => {
  test("assigns bounded citation ids", () => {
    const evidence = evidenceWithIds(raw);
    expect(evidence).toHaveLength(ANSWER_MAX_EVIDENCE);
    expect(evidence[0]?.id).toBe("S1");
    expect(evidence.at(-1)?.id).toBe(`S${ANSWER_MAX_EVIDENCE}`);
  });

  test("builds a prompt that supplies only real evidence", () => {
    const prompt = answerPrompt("Why does checkout retry?", evidenceWithIds(raw));
    expect(prompt).toContain("Why does checkout retry?");
    expect(prompt).toContain("[S1]");
    expect(prompt).toContain("Never invent an id or a fact");
    expect(prompt).not.toContain("Evidence 9");
  });

  test("removes unsupported citations", () => {
    const evidence = evidenceWithIds(raw.slice(0, 2));
    const result = supportedAnswer("Because of retries [S1] and magic [S9].", evidence);
    expect(result.text).not.toContain("[S9]");
    expect(result.text).toContain("[S1]");
    expect(result.citedIds).toEqual(["S1"]);
  });

  test("deterministic mode cites real evidence and admits no evidence", () => {
    const answer = deterministicAnswer("Why does checkout retry?", evidenceWithIds(raw));
    expect(answer).toContain("[S1]");
    expect(citationsIn(answer).length).toBeGreaterThan(0);
    expect(deterministicAnswer("anything", [])).toContain("No evidence");
  });
});

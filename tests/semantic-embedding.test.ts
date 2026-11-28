import { describe, expect, test } from "bun:test";
import {
  cosineSimilarity,
  EMBEDDING_DIMENSIONS,
  embedText,
  vectorLiteral,
} from "../src/lib/semantic-embedding";

describe("keyless semantic embeddings", () => {
  test("are deterministic, bounded and normalized", () => {
    const a = embedText("Checkout retry payments");
    const b = embedText("Checkout retry payments");
    expect(a).toEqual(b);
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    const magnitude = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0));
    expect(magnitude).toBeGreaterThan(0.99);
    expect(magnitude).toBeLessThan(1.01);
  });

  test("engineering synonyms improve relatedness", () => {
    const checkout = embedText("checkout payment retry");
    const billing = embedText("billing backoff charge");
    const unrelated = embedText("database schema migration");
    expect(cosineSimilarity(checkout, billing)).toBeGreaterThan(
      cosineSimilarity(checkout, unrelated),
    );
  });

  test("produces a pgvector literal", () => {
    const literal = vectorLiteral(embedText("decision"));
    expect(literal.startsWith("[")).toBe(true);
    expect(literal.split(",")).toHaveLength(EMBEDDING_DIMENSIONS);
  });
});

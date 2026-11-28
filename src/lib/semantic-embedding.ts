/**
 * Deterministic, keyless embedding for company memory.
 *
 * This is a local hashing embedding with a small engineering synonym map. It
 * is not a neural model, but it is stable, fast, private, and lets pgvector
 * rank memory by meaning more usefully than plain keyword matching. A provider
 * embedding can replace it later without changing the storage contract.
 */

export const EMBEDDING_DIMENSIONS = 1536;

const SYNONYMS: Record<string, string> = {
  retry: "backoff repeat",
  retries: "backoff repeat",
  bug: "defect fix failure",
  failure: "error break outage",
  failed: "error break outage",
  error: "failure break",
  deploy: "deployment release ship",
  deployment: "deploy release ship",
  decision: "adr choice rationale",
  decisions: "adr choice rationale",
  adr: "decision rationale",
  owner: "ownership responsibility",
  owners: "ownership responsibility",
  history: "past changes commits",
  memory: "context knowledge decision",
  architecture: "structure modules boundaries",
  dependency: "depends import coupling",
  dependencies: "depends import coupling",
  impact: "blast consequence affected",
  security: "credential secret auth",
  payment: "checkout billing charge",
  checkout: "payment billing charge",
};

function hash(token: string) {
  let value = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    value ^= token.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

export function tokenize(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2)
    .slice(0, 400);
}

export function embedText(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const tokens = tokenize(text);
  for (const token of tokens) {
    const words = [token, ...(SYNONYMS[token] ?? "").split(" ").filter(Boolean)];
    for (const word of words) {
      const primary = hash(word) % EMBEDDING_DIMENSIONS;
      vector[primary]! += 2;
      const secondary = hash(`${word}#context`) % EMBEDDING_DIMENSIONS;
      vector[secondary]! += 1;
    }
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => Math.round((value / magnitude) * 10_000) / 10_000);
}

export function vectorLiteral(vector: number[]) {
  return `[${vector.join(",")}]`;
}

export function cosineSimilarity(a: number[], b: number[]) {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let magnitudeA = 0;
  let magnitudeB = 0;
  for (let i = 0; i < length; i += 1) {
    dot += a[i]! * b[i]!;
    magnitudeA += a[i]! * a[i]!;
    magnitudeB += b[i]! * b[i]!;
  }
  if (!magnitudeA || !magnitudeB) return 0;
  return dot / (Math.sqrt(magnitudeA) * Math.sqrt(magnitudeB));
}

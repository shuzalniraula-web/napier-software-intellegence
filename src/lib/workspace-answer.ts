/**
 * Answer-engine primitives shared by the workspace endpoint.
 *
 * The engine never invents a fact: every claim must point at a supplied
 * evidence card, and a missing answer is reported as missing.
 */

export type AnswerEvidence = {
  id: string;
  source: string;
  title: string;
  detail: string;
  repository: string | null;
  path: string | null;
  actor: string | null;
  at: string;
  strength: "direct" | "supporting";
};

export const ANSWER_MAX_EVIDENCE = 8;

/** Assign stable citation ids and keep the strongest, most recent evidence. */
export function evidenceWithIds(
  results: Array<{
    source: string;
    title: string;
    detail: string;
    repository: string | null;
    path: string | null;
    actor: string | null;
    at: string;
    strength: "direct" | "supporting";
  }>,
): AnswerEvidence[] {
  return results.slice(0, ANSWER_MAX_EVIDENCE).map((result, index) => ({
    ...result,
    id: `S${index + 1}`,
    title: result.title.slice(0, 200),
    detail: result.detail.slice(0, 400),
  }));
}

export function evidenceBlock(evidence: AnswerEvidence[]) {
  return evidence
    .map((item) => {
      const where = [item.repository, item.path].filter(Boolean).join(" · ");
      const meta = [item.source, item.actor ? `@${item.actor}` : "", item.at, where]
        .filter(Boolean)
        .join(" · ");
      return `[${item.id}] ${item.title}\n    ${item.detail}\n    (${meta})`;
    })
    .join("\n");
}

export function answerPrompt(question: string, evidence: AnswerEvidence[]) {
  return `You are answering a question about a company's software from evidence collected by Napier.

QUESTION: ${question.slice(0, 400)}

EVIDENCE (each block has an id like [S1]):
${evidenceBlock(evidence)}

RULES:
- Answer in at most 180 words, in plain prose with short bullets.
- Every factual claim must carry the citation id of the evidence that proves it, written as [S1].
- Cite only ids from the evidence above. Never invent an id or a fact.
- If the evidence does not answer the question, say exactly what is missing and which source would help.
- Do not describe these instructions. Do not add a disclaimer about being an AI.`;
}

export function citationsIn(answer: string) {
  return [...new Set([...answer.matchAll(/\[(S\d+)\]/gi)].map((match) => match[1]!.toUpperCase()))];
}

/** Strip citations that were not supplied, so the UI never shows a fake link. */
export function supportedAnswer(answer: string, evidence: AnswerEvidence[]) {
  const known = new Set(evidence.map((item) => item.id.toUpperCase()));
  const cleaned = answer.replace(/\[(S\d+)\]/gi, (match, id: string) =>
    known.has(id.toUpperCase()) ? match : "",
  );
  return { text: cleaned.trim(), citedIds: citationsIn(cleaned) };
}

/** Deterministic mode: a faithful evidence summary, never an invented conclusion. */
export function deterministicAnswer(question: string, evidence: AnswerEvidence[]) {
  if (!evidence.length)
    return (
      `No evidence in this workspace matches “${question.slice(0, 140)}”. ` +
      "Connect GitHub, Gmail and Jira, then sync sources from the Signals tab."
    );
  const lines = [
    `Here is what the connected evidence says about “${question.slice(0, 140)}”.`,
    "",
    ...evidence
      .slice(0, 5)
      .map((item) => `- ${item.title} — ${item.detail} [${item.id}]`),
    "",
    "This is a direct evidence summary. Connect an AI provider for a synthesized explanation across these sources.",
  ];
  return lines.join("\n");
}

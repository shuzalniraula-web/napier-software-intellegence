/**
 * The recording's calm pattern, adapted to Napier's real pillars:
 * each pillar answers ONE plain question in a colored label above the
 * domain name. Labels mirror the explorer mockup; content stays real data.
 */
export const PILLAR_QUESTIONS: Record<string, { question: string; tone: string }> = {
  code: { question: "Is it healthy?", tone: "#0284c7" },
  architecture: { question: "What does it connect to?", tone: "#7c3aed" },
  dependencies: { question: "What breaks if I change it?", tone: "#ea580c" },
  impact: { question: "What breaks if I change it?", tone: "#ea580c" },
  history: { question: "What happened here?", tone: "#16a34a" },
  memory: { question: "What must I remember?", tone: "#db2777" },
};

import { intentTopics } from "@/lib/workspace-intent";

/**
 * Finds questions the organisation keeps asking but its memory cannot answer.
 * A gap is a real pattern (repeated questions + missing evidence), not a guess.
 */

export type AskedQuestion = { question: string; at: string };

export type KnowledgeGap = {
  question: string;
  asked: number;
  lastAt: string;
  topics: string[];
  reason: string;
  suggestedTitle: string;
};

type Cluster = { question: string; members: AskedQuestion[]; topics: string[] };

function words(question: string) {
  return new Set(intentTopics([{ question }]));
}

function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / new Set([...a, ...b]).size;
}

export function findKnowledgeGaps(
  questions: AskedQuestion[],
  evidenceTitles: string[],
  minAsked = 2,
): KnowledgeGap[] {
  const clusters: Cluster[] = [];
  for (const asked of questions.slice(0, 200)) {
    const tokens = words(asked.question);
    const match = clusters.find((cluster) => overlap(new Set(cluster.topics), tokens) >= 0.5);
    if (match) {
      match.members.push(asked);
    } else {
      clusters.push({ question: asked.question, members: [asked], topics: [...tokens] });
    }
  }

  return clusters
    .filter((cluster) => cluster.members.length >= minAsked)
    .filter((cluster) => {
      const tokens = new Set(cluster.topics);
      return !evidenceTitles.some((title) => overlap(tokens, words(title)) >= 0.4);
    })
    .map((cluster) => ({
      question: cluster.question,
      asked: cluster.members.length,
      lastAt: cluster.members.reduce(
        (latest, member) => (member.at > latest ? member.at : latest),
        cluster.members[0]!.at,
      ),
      topics: cluster.topics,
      reason: `Asked ${cluster.members.length} times with no matching decision or saved answer.`,
      suggestedTitle: `Decision: ${cluster.question.slice(0, 110)}`,
    }))
    .sort((a, b) => b.asked - a.asked || b.lastAt.localeCompare(a.lastAt))
    .slice(0, 8);
}

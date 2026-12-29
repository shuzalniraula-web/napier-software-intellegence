import type { CalibratedRisk } from "@/lib/calibrated-risk";
import type { PartHealth } from "@/lib/part-health";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type Phase2Snapshot = {
  health: PartHealth[];
  risk: CalibratedRisk;
  repositories: string[];
  generatedAt: string;
  learning: {
    predictions: number;
    outcomes: number;
    resolved: number;
    caught: number;
    lastOutcomeAt: string | null;
    /** Repo these counts are scoped to; null = whole workspace. */
    repository?: string | null;
  };
  consequence?: {
    lessons: ConsequenceLesson[];
    summary: {
      lessons: number;
      learned: number;
      protectedPaths: number;
      blindSpots: number;
      overGuards: number;
      stablePaths: number;
      averageConfidence: number;
      reviewsExplained: number;
      outcomesExplained: number;
    };
  };
};

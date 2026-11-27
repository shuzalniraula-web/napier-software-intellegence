import type { CalibratedRisk } from "@/lib/calibrated-risk";
import type { PartHealth } from "@/lib/part-health";

export type Phase2Snapshot = {
  health: PartHealth[];
  risk: CalibratedRisk;
  repositories: string[];
  generatedAt: string;
};

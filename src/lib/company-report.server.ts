import { loadCompanyMetrics } from "@/lib/analytics.server";
import { loadCompanyGraph } from "@/lib/company-graph.server";
import { loadEvaluation } from "@/lib/evaluation.server";

/** One-page, evidence-only report for a design partner. No invented numbers. */
export async function loadCompanyReport(userId: string) {
  const [graph, metrics, evaluation] = await Promise.all([
    loadCompanyGraph(userId),
    loadCompanyMetrics(userId).catch(() => null),
    loadEvaluation(userId).catch(() => null),
  ]);
  const repositories = graph.repositories;
  const workspaces = graph.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    repositories: workspace.repositories.length,
    guard: workspace.policy.maxRiskScore,
    inherited: workspace.inherited,
  }));

  return {
    generatedAt: new Date().toISOString(),
    workspaces,
    repositories: repositories.length,
    policy: graph.companyPolicy,
    metrics,
    evaluation,
    headline: evaluation?.coverage === "measured"
      ? `Measured loop: ${evaluation.changesReviewed} reviews, ${evaluation.risksCaught} risks caught, ${evaluation.accuracy ?? "—"}% accuracy.`
      : "Not yet measured — connect repositories and let outcomes arrive.",
  };
}

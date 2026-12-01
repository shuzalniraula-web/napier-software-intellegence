import { loadCompanyMetrics } from "@/lib/analytics.server";
import { loadCompanyGraph } from "@/lib/company-graph.server";
import { loadEvaluation } from "@/lib/evaluation.server";
import { loadStoredLessons } from "@/lib/consequence-memory.server";
import { consequenceSummary } from "@/lib/neural-consequence";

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

  // Neural consequence memory across every workspace this user belongs to.
  const lessons = (
    await Promise.all(
      graph.workspaces.map((workspace) =>
        loadStoredLessons(workspace.id).catch(() => []),
      ),
    )
  ).flat();
  const consequence = {
    summary: consequenceSummary(lessons),
    topLessons: lessons
      .filter((lesson) => lesson.kind !== "unproven")
      .slice(0, 8)
      .map((lesson) => ({
        repository: lesson.repository,
        path: lesson.path,
        kind: lesson.kind,
        title: lesson.title,
        lesson: lesson.lesson,
        confidence: lesson.confidence,
        breaks: lesson.breaks,
        resolved: lesson.resolved,
        caught: lesson.caught,
        misses: lesson.misses,
        lastAt: lesson.lastAt,
      })),
  };

  return {
    generatedAt: new Date().toISOString(),
    workspaces,
    repositories: repositories.length,
    policy: graph.companyPolicy,
    metrics,
    evaluation,
    consequence,
    headline: evaluation?.coverage === "measured"
      ? `Measured loop: ${evaluation.changesReviewed} reviews, ${evaluation.risksCaught} risks caught, ${evaluation.accuracy ?? "—"}% accuracy.`
      : "Not yet measured — connect repositories and let outcomes arrive.",
  };
}

import { loadCompanyMetrics } from "@/lib/analytics.server";
import { loadCompanyGraph } from "@/lib/company-graph.server";
import { loadEvaluation } from "@/lib/evaluation.server";
import { loadStoredLessons } from "@/lib/consequence-memory.server";
import { type OperationsNumbers } from "@/lib/evaluation";
import { consequenceSummary } from "@/lib/neural-consequence";

/**
 * One plain sentence summarising what the closed loop actually did. Every part
 * is measured; where a number is not yet supported by data, the sentence says
 * "not measured yet" rather than reporting a flattering zero.
 */
function operationHeadline(operations: OperationsNumbers | null): string {
  if (!operations)
    return "No measurement yet: connect repositories and let CI outcomes arrive.";
  const consulted =
    operations.consulted.coverage === "measured"
      ? `${operations.consulted.value}% of real changes consulted Nykst (${operations.consulted.consulted}/${operations.consulted.pushes})`
      : "how often changes consult Nykst is not measured yet — no pushes observed in the window";
  const guard =
    operations.guard.coverage === "measured"
      ? `the guard was right ${operations.guard.value}% of ${operations.guard.resolved} resolved outcomes`
      : "guard accuracy is not measured yet — fewer than 3 resolved outcomes";
  const memory =
    operations.memory.coverage === "measured"
      ? `paths with memory break ${operations.memory.withMemory.breakRate}% versus ${operations.memory.withoutMemory.breakRate}% without`
      : "the memory effect is not measured yet — not enough resolved outcomes on both sides";
  return `In the last 30 days: ${consulted}; ${guard}; ${memory}.`;
}

/** One-page, evidence-only report for a design partner. No invented numbers. */
export async function loadCompanyReport(userId: string) {
  const [graph, metrics] = await Promise.all([
    loadCompanyGraph(userId),
    loadCompanyMetrics(userId).catch(() => null),
  ]);
  // Paths the company has a real, resolved lesson for. The memory-effect number
  // compares those against paths with no recorded history — never an opinion.
  const storedLessons = (
    await Promise.all(
      graph.workspaces.map((workspace) => loadStoredLessons(workspace.id).catch(() => [])),
    )
  ).flat();
  const memoryPaths = new Set(
    storedLessons
      .filter((lesson) => lesson.resolved > 0 && !lesson.path?.endsWith("/"))
      .map((lesson) => lesson.path!)
      .filter(Boolean),
  );
  const evaluation = await loadEvaluation(userId, 30, memoryPaths).catch(() => null);
  const repositories = graph.repositories;
  const workspaces = graph.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    repositories: workspace.repositories.length,
    guard: workspace.policy.maxRiskScore,
    inherited: workspace.inherited,
  }));

  // Neural consequence memory across every workspace this user belongs to.
  const consequence = {
    summary: consequenceSummary(storedLessons),
    topLessons: storedLessons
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
    headline:
      evaluation?.coverage === "measured"
        ? `Measured loop: ${evaluation.changesReviewed} reviews, ${evaluation.risksCaught} risks caught, ${evaluation.accuracy ?? "—"}% accuracy.`
        : "Not yet measured — connect repositories and let outcomes arrive.",
    operations: evaluation?.operations ?? null,
    /** The one sentence a design partner can screenshot: what the loop did. */
    operationHeadline: operationHeadline(evaluation?.operations ?? null),
  };
}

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
  if (!operations) return "Connect your repositories and this fills itself in.";

  const consulted =
    operations.consulted.coverage === "measured"
      ? `agents checked ${operations.consulted.consulted} of ${operations.consulted.pushes} real changes with Napier first`
      : "no changes have landed yet, so there is nothing to check";

  const guard =
    operations.guard.coverage === "measured"
      ? `the guard was right ${operations.guard.value}% of ${operations.guard.resolved} times`
      : "CI has not reported back on enough changes yet";

  const memory =
    operations.memory.coverage === "measured"
      ? `paths Napier learned from broke ${operations.memory.withMemory.breakRate}% of the time, against ${operations.memory.withoutMemory.breakRate}% for paths it never learned`
      : "there is not enough history on both sides to compare yet";

  return `Yes — and here is the proof. In the last 30 days, ${consulted}. ${guard}. ${memory}.`;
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
        ? `Napier checked ${evaluation.changesReviewed} changes, was right ${evaluation.accuracy ?? "—"}% of the time, and caught ${evaluation.risksCaught} risks.`
        : "Nothing measured yet. Connect your repositories and it fills itself in.",
    operations: evaluation?.operations ?? null,
    /** The one sentence a design partner can screenshot: what the loop did. */
    operationHeadline: operationHeadline(evaluation?.operations ?? null),
  };
}

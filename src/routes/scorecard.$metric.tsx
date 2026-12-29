import { createFileRoute } from "@tanstack/react-router";
import { ScorecardExplorer } from "@/components/scorecard/ScorecardExplorer";
import { isMetricId } from "@/lib/scorecard-explorer";

/**
 * Dedicated full-page causal artifact explorer for one Scorecard metric:
 * /scorecard/predictions?repo=owner/repo (also resolved, caught-breaks,
 * ci-outcomes, lessons, protected-paths, blind-spots, stable-paths).
 * Bookmarkable and shareable; every load re-checks (tenant, repo) access.
 */
export const Route = createFileRoute("/scorecard/$metric")({
  validateSearch: (search: Record<string, unknown>) => ({
    repo: typeof search["repo"] === "string" ? search["repo"] : "",
    cursor: typeof search["cursor"] === "string" ? search["cursor"] : "",
  }),
  component: ScorecardMetricPage,
});

function ScorecardMetricPage() {
  const { metric } = Route.useParams();
  const { repo, cursor } = Route.useSearch();
  if (!isMetricId(metric))
    return (
      <main className="mx-auto max-w-3xl px-5 py-16">
        <h1 className="text-xl font-bold">Unknown scorecard metric</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          This metric does not exist.{" "}
          <a href="/graph?mode=scorecard" className="text-primary underline underline-offset-4">
            Back to Scorecard →
          </a>
        </p>
      </main>
    );
  return <ScorecardExplorer metric={metric} repo={repo} initialCursor={cursor} />;
}

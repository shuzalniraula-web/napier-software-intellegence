import { createFileRoute } from "@tanstack/react-router";
import { ScorecardExplorer } from "@/components/scorecard/ScorecardExplorer";

/**
 * Per-path drill-down: /scorecard/paths/src%2Flib%2Fauth.ts?repo=owner/repo
 * Shows the path's lesson plus every verdict/outcome pair touching it.
 */
export const Route = createFileRoute("/scorecard/paths/$encodedPath")({
  validateSearch: (search: Record<string, unknown>) => ({
    repo: typeof search["repo"] === "string" ? search["repo"] : "",
    cursor: typeof search["cursor"] === "string" ? search["cursor"] : "",
  }),
  component: ScorecardPathPage,
});

function ScorecardPathPage() {
  const { encodedPath } = Route.useParams();
  const { repo, cursor } = Route.useSearch();
  let path = encodedPath;
  try {
    path = decodeURIComponent(encodedPath);
  } catch {
    path = encodedPath;
  }
  return <ScorecardExplorer metric="path" path={path} repo={repo} initialCursor={cursor} />;
}

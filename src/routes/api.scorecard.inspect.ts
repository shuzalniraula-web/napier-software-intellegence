import { createFileRoute } from "@tanstack/react-router";
import { githubError, githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  authorizeRepoAccess,
  loadRepoScorecard,
  loadRepoSnapshot,
  REPOSITORY_RE,
} from "@/lib/scorecard-ledger.server";
import {
  ACTIVITY_METRIC_IDS,
  buildMetricRecords,
  buildPathRecords,
  decodeCursor,
  encodeCursor,
  isMetricId,
  recordsToCsv,
} from "@/lib/scorecard-explorer";

/**
 * GET /api/scorecard/inspect?repo=owner/repo&metric=resolved&limit=50&cursor=…
 * GET /api/scorecard/inspect?repo=owner/repo&metric=path&path=src/a.ts
 * GET /api/scorecard/inspect?…&format=csv
 *
 * Full-page Causal Artifact Explorer backing API. Tenant-scoped by the
 * same repo-access check as the ledger (own ingestion or workspace
 * membership). Cursor pagination over offset tokens — no silent 1,000-row
 * truncation; `total` always reflects the full filtered set.
 */
export const Route = createFileRoute("/api/scorecard/inspect")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const url = new URL(request.url);
          const repository = url.searchParams.get("repo")?.trim() ?? "";
          const metric = url.searchParams.get("metric")?.trim() ?? "";
          const pathFilter = url.searchParams.get("path")?.trim() || null;
          if (!REPOSITORY_RE.test(repository))
            return json({ error: "Pass repo=owner/name." }, { status: 400 });
          if (metric !== "path" && !isMetricId(metric))
            return json({ error: "Pass a valid metric." }, { status: 400 });
          if (metric === "path" && !pathFilter)
            return json({ error: "Pass path=… for the path view." }, { status: 400 });
          const access = await authorizeRepoAccess(String(user.id), repository);
          if (!access.ok)
            return json({ error: "You don't have access to this repository's scorecard." }, { status: 403 });
          const windowDays = Math.min(
            365,
            Math.max(1, Math.floor(Number(url.searchParams.get("window") ?? 90)) || 90),
          );
          const limit = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get("limit") ?? 50)) || 50));
          const offset = decodeCursor(url.searchParams.get("cursor"));
          const data = await loadRepoScorecard(String(user.id), repository, access.workspaceIds, windowDays);

          let records;
          let cardCount: number;
          let deduped: number | undefined;
          const snapshot = (ACTIVITY_METRIC_IDS as readonly string[]).includes(metric)
            ? await loadRepoSnapshot(String(user.id), repository, access.workspaceIds)
            : null;
          if (metric === "path") {
            records = buildPathRecords({ ...data, snapshot }, pathFilter!);
            cardCount = records.length;
          } else {
            const built = buildMetricRecords({ ...data, snapshot }, metric);
            records = built.records;
            cardCount = built.cardCount;
            deduped = built.deduped;
          }
          const total = records.length;
          const page = records.slice(offset, offset + limit);
          const nextOffset = offset + page.length;

          if (url.searchParams.get("format") === "csv") {
            return new Response(recordsToCsv(page), {
              status: 200,
              headers: {
                "content-type": "text/csv; charset=utf-8",
                "content-disposition": `attachment; filename="scorecard-${metric}.csv"`,
                "cache-control": "no-store",
              },
            });
          }

          return json({
            repository,
            metric,
            path: pathFilter,
            windowDays,
            total,
            cardCount,
            ...(deduped !== undefined ? { deduped } : {}),
            returned: page.length,
            nextCursor: nextOffset < total ? encodeCursor(nextOffset) : null,
            resolvedCount: data.rollup.resolved,
            generatedAt: new Date().toISOString(),
            records: page,
          });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});

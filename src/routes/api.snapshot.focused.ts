import { createFileRoute } from "@tanstack/react-router";
import { githubUser, json, requireGithubToken } from "@/lib/integrations/github";
import {
  hasNormalizedSnapshot,
  queryFocusedFiles,
} from "@/lib/snapshot-store.server";
import { FOCUSED_CANVAS_LIMIT } from "@/lib/focused-graph";

/**
 * Indexed focused-files reader (Phase 3).
 *
 * GET /api/snapshot/focused?repo=owner/name&sha=<base>&folder=src/lib&limit=16
 *
 * Answers the canvas top-N query from snapshot_files with SQL ordering —
 * never deserializing the whole blob. Tenant = the signed-in GitHub user;
 * every read is scoped to (tenant_id, repo_full_name, base_sha), so another
 * tenant's rows are structurally invisible. Falls back to an explicit
 * `{ available: false }` (never fake rows) when no normalized snapshot
 * exists for the scope — the legacy blob remains the read path elsewhere
 * until its readers flip, and this fallback is logged as a deprecation hit.
 */
export const Route = createFileRoute("/api/snapshot/focused")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const user = await githubUser(token);
          const url = new URL(request.url);
          const repo = (url.searchParams.get("repo") ?? "").trim();
          const baseSha = (url.searchParams.get("sha") ?? "").trim();
          const folder = (url.searchParams.get("folder") ?? "").trim();
          const limitRaw = Number(url.searchParams.get("limit") ?? FOCUSED_CANVAS_LIMIT);
          const limit = Number.isFinite(limitRaw)
            ? Math.max(1, Math.min(Math.floor(limitRaw), 24))
            : FOCUSED_CANVAS_LIMIT;
          if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !baseSha) {
            return json({ error: "Pass repo=owner/name and sha=<base_sha>." }, { status: 400 });
          }

          const scope = { tenantId: String(user.id), repoFullName: repo, baseSha };
          const exists = await hasNormalizedSnapshot(scope);
          if (!exists) {
            console.warn(
              `snapshot.fallback.blob tenant=${scope.tenantId} repo=${repo} sha=${baseSha} (no repo_snapshots row)`,
            );
            return json({
              available: false,
              reason: "no-normalized-snapshot",
              top: [],
              total: 0,
              groupedCount: 0,
            });
          }

          const result = await queryFocusedFiles(scope, folder, limit);
          return json({ available: true, ...result });
        } catch (error) {
          return json(
            { error: error instanceof Error ? error.message : "Focused snapshot query failed." },
            { status: 500 },
          );
        }
      },
    },
  },
});

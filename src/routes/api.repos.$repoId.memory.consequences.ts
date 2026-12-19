import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { listConsequenceRecords } from "@/lib/consequence-records.server";

/**
 * GET /api/repos/$repoId/memory/consequences
 * $repoId is the URL-encoded `owner/name`. Records are scoped to the
 * caller's workspace(s) containing that repo; no membership, no data.
 */
export const Route = createFileRoute("/api/repos/$repoId/memory/consequences")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          const repository = decodeURIComponent(params.repoId);
          const { data: rows, error } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("workspace_id")
            .eq("repository_full_name", repository)
            .limit(10);
          if (error) throw new Error("Could not resolve repository workspace.");
          let workspaceId: string | null = null;
          for (const row of (rows ?? []) as Array<{ workspace_id?: unknown }>) {
            const candidate = String(row.workspace_id ?? "");
            if (!candidate) continue;
            try {
              await requireWorkspaceMember(candidate, identity);
              workspaceId = candidate;
              break;
            } catch {
              // Not a member of this workspace — try the next share.
            }
          }
          if (!workspaceId)
            return json(
              { error: "Repository is not in a workspace you belong to.", records: [], total: 0 },
              { status: 403 },
            );
          const url = new URL(request.url);
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
          const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
          const isSolvedRaw = url.searchParams.get("is_solved");
          const result = await listConsequenceRecords({
            workspaceId,
            repository,
            isSolved: isSolvedRaw === null ? undefined : isSolvedRaw === "true",
            resolutionStatus: url.searchParams.get("resolution_status") ?? undefined,
            severity: url.searchParams.get("severity") ?? undefined,
            limit,
            offset,
          });
          return json({ ...result, limit, offset });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";

const PAGE_SIZE = 200;

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/issues")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);
          const rawOffset = Number(url.searchParams.get("offset") ?? 0);
          const offset = Number.isSafeInteger(rawOffset)
            ? Math.max(0, Math.min(rawOffset, 100_000))
            : 0;
          const { data, error } = await supabaseAdmin.rpc("team_workspace_issue_feed", {
            p_workspace_id: params.workspaceId,
            p_limit: PAGE_SIZE,
            p_offset: offset,
          });
          if (error) throw new Error("Could not load workspace GitHub issues.");
          const issues = data ?? [];
          return json({
            issues,
            nextOffset: offset + issues.length,
            hasMore: issues.length === PAGE_SIZE,
            source: "github-snapshots",
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

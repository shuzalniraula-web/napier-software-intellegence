import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getConnection } from "@/lib/connectors/store.server";
import { gmailMessages, type GmailMessage } from "@/lib/integrations/google.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

type GmailEvidence = GmailMessage & { contributor: string };

/** Read-only Gmail evidence from workspace members, bounded for the Free plan. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/gmail")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const { data: members, error } = await supabaseAdmin
            .from("team_workspace_members")
            .select("github_user_id, github_login")
            .eq("workspace_id", params.workspaceId)
            .limit(100);
          if (error) throw new Error("Could not load workspace members.");

          const evidence: GmailEvidence[] = [];
          // Two subrequests per member; cap keeps a single invocation well below
          // Cloudflare's 50-subrequest ceiling.
          for (const member of (members ?? []).slice(0, 8)) {
            const connection = await getConnection(member.github_user_id, "gmail").catch(() => null);
            const token = connection?.secrets["access_token"];
            if (!token) continue;
            const messages = await gmailMessages(token, 6).catch(() => []);
            for (const message of messages)
              evidence.push({ ...message, contributor: member.github_login });
          }
          return Response.json({
            messages: evidence.slice(0, 40),
            note: "Read-only Gmail metadata from connected members. Content is not stored by Nykst.",
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

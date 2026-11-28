import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getConnection } from "@/lib/connectors/store.server";
import { recentIssues, type JiraIssue } from "@/lib/connectors/jira.server";
import { gmailMessages, type GmailMessage } from "@/lib/integrations/google.server";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import { insertWorkspaceSignal } from "@/lib/workspace-signals.server";

const MAX_MEMBERS = 3;

/** Bounded sync: Gmail + Jira signals for the workspace, in one call. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/signals/sync")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const { data: members, error } = await supabaseAdmin
            .from("team_workspace_members")
            .select("github_user_id, github_login")
            .eq("workspace_id", params.workspaceId)
            .limit(50);
          if (error) throw new Error("Could not load workspace members.");

          let imported = 0;
          for (const member of (members ?? []).slice(0, MAX_MEMBERS)) {
            const gmail = await getConnection(member.github_user_id, "gmail").catch(() => null);
            if (gmail?.secrets["access_token"]) {
              const messages: GmailMessage[] = await gmailMessages(
                gmail.secrets["access_token"],
                5,
              ).catch(() => []);
              for (const message of messages) {
                const ok = await insertWorkspaceSignal({
                  workspace_id: params.workspaceId,
                  source: "gmail",
                  source_id: message.id,
                  repository_full_name: null,
                  path: null,
                  actor: member.github_login,
                  severity: "info",
                  title: message.subject.slice(0, 180),
                  summary: `${message.from} · ${message.snippet}`.slice(0, 400),
                  occurred_at: message.date || new Date().toISOString(),
                  payload: { from: message.from },
                });
                if (ok) imported += 1;
              }
            }

            const jira = await getConnection(member.github_user_id, "jira").catch(() => null);
            if (jira) {
              const issues: JiraIssue[] = await recentIssues(member.github_user_id).catch(() => []);
              for (const issue of issues.slice(0, 5)) {
                const ok = await insertWorkspaceSignal({
                  workspace_id: params.workspaceId,
                  source: "jira",
                  source_id: String(issue.key ?? ""),
                  repository_full_name: null,
                  path: null,
                  actor: member.github_login,
                  severity: "warning",
                  title: String(issue.summary ?? issue.key ?? "Jira issue").slice(0, 180),
                  summary: `${issue.key ?? ""} · ${issue.status ?? ""}`.slice(0, 200),
                  occurred_at: new Date().toISOString(),
                  payload: { key: issue.key ?? null },
                });
                if (ok) imported += 1;
              }
            }
          }
          return json({ imported, membersChecked: Math.min((members ?? []).length, MAX_MEMBERS) });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

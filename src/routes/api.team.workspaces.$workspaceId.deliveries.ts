import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getConnection } from "@/lib/connectors/store.server";
import { postToSlack } from "@/lib/connectors/slack.server";
import { githubCreateComment, json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import { requireWorkspacePermission } from "@/lib/workspace-permissions.server";
import { insertWorkspaceSignal } from "@/lib/workspace-signals.server";
import { appendDecision } from "@/lib/decision-ledger.server";

/** Pushes a guarded artifact to the PR and/or the team's Slack channel. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/deliveries")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity, token } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const body = await readTeamJson<{ draftId?: unknown; pullNumber?: unknown; slack?: unknown }>(
            request,
            16_384,
          );
          const draftId = typeof body.draftId === "string" ? body.draftId : "";
          if (!/^[0-9a-f-]{36}$/i.test(draftId))
            return json({ error: "A saved artifact is required." }, { status: 400 });
          const { data: draft, error } = await supabaseAdmin
            .from("team_workspace_code_drafts")
            .select(
              "id, repository_full_name, path, prompt, review_status, review_note, reviewed_by_github_login",
            )
            .eq("workspace_id", params.workspaceId)
            .eq("id", draftId)
            .maybeSingle();
          if (error || !draft) throw new Error("That artifact is not in this workspace.");
          await requireWorkspacePermission(params.workspaceId, identity, "publish", {
            repository: draft.repository_full_name,
            path: draft.path,
          });

          const text = [
            `Napier guarded artifact · ${draft.review_status}`,
            `${draft.repository_full_name} · ${draft.path}`,
            draft.review_note ?? "",
            `Task: ${String(draft.prompt).slice(0, 200)}`,
            "CI is authoritative. Napier did not run tests or deploy this change.",
          ]
            .filter(Boolean)
            .join("\n");

          let prCommented = false;
          const pullNumber = Number(body.pullNumber);
          if (Number.isInteger(pullNumber) && pullNumber > 0 && token) {
            const [owner, repo] = draft.repository_full_name.split("/");
            await githubCreateComment(token, owner!, repo!, pullNumber, text);
            prCommented = true;
          }

          let slackPosted = false;
          if (body.slack === true) {
            const slack = await getConnection(identity.id, "slack").catch(() => null);
            const webhookUrl = slack?.secrets["webhookUrl"];
            if (webhookUrl) {
              await postToSlack(webhookUrl, text);
              slackPosted = true;
            }
          }

          await insertWorkspaceSignal({
            workspace_id: params.workspaceId,
            source: "system",
            source_id: draft.id,
            repository_full_name: draft.repository_full_name,
            path: draft.path,
            actor: identity.login,
            severity: "info",
            title: `Delivered guarded artifact · ${draft.path}`,
            summary: text.slice(0, 6000),
            occurred_at: new Date().toISOString(),
            payload: { kind: "delivery", prCommented, slackPosted },
          });

          try {
            await appendDecision({
              workspaceId: params.workspaceId,
              actor: identity.login,
              eventType: "artifact_delivered",
              subject: `${draft.path}${prCommented ? ` · PR #${pullNumber}` : ""}`,
              payload: { draftId: draft.id, prCommented, slackPosted, reviewStatus: draft.review_status },
            });
          } catch {
            // Ledger migration is optional; delivery already succeeded.
          }
          return json({ prCommented, slackPosted, text });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getTeamPerspective, perspectiveForRole } from "@/lib/team-perspectives";
import type { TeamMember } from "@/lib/team-workspaces.server";
import { buildIntentBrief, type IntentBrief } from "@/lib/workspace-intent";
import { loadWorkspaceSignals } from "@/lib/workspace-signals.server";

const BRIEF_WINDOW_MS = 7 * 24 * 3_600_000;

/**
 * Reads the viewer's role, their own past questions and the last week of
 * signals to produce a brief they never had to ask for.
 */
export async function loadIntentBrief(
  workspaceId: string,
  member: TeamMember,
): Promise<IntentBrief> {
  const since = new Date(Date.now() - BRIEF_WINDOW_MS).toISOString();
  const [{ signals }, runs] = await Promise.all([
    loadWorkspaceSignals(workspaceId, since, 200),
    supabaseAdmin
      .from("team_workspace_cowork_runs")
      .select("question, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  const perspective = getTeamPerspective(perspectiveForRole(member.role));
  return buildIntentBrief({
    signals: signals.map((signal) => ({
      id: signal.id,
      source: signal.source,
      severity: signal.severity,
      title: signal.title,
      summary: signal.summary,
      repository_full_name: signal.repository_full_name,
      path: signal.path,
      actor: signal.actor,
      occurred_at: signal.occurred_at,
      kind: typeof signal.payload?.["kind"] === "string" ? signal.payload["kind"] : undefined,
    })),
    questions: (runs.data ?? []).map((run) => ({
      question: run.question,
      created_at: run.created_at,
    })),
    role: member.role,
    perspectiveId: perspective.id,
    perspectiveName: perspective.name,
    perspectiveFocus: perspective.focus,
  });
}

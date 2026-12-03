import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { evaluateEvents, type EvalEvent } from "@/lib/evaluation";

type EventRow = {
  event: string;
  props: Record<string, unknown>;
  created_at: string;
  session_id: string | null;
};

export async function loadEvaluation(
  userId: string,
  windowDays = 30,
  memoryPaths: ReadonlySet<string> = new Set<string>(),
) {
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();
  const client = supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          gte(column: string, value: string): {
            limit(count: number): Promise<{ data: EventRow[] | null }>;
          };
        };
      };
    };
  };
  const { data } = await client
    .from("nykst_activation_events")
    .select("event, props, created_at, session_id")
    .eq("github_user_id", userId)
    .gte("created_at", since)
    .limit(5_000);
  const events: EvalEvent[] = (data ?? []).map((row) => ({
    event: row.event,
    at: row.created_at,
    sessionId: row.session_id,
    props: row.props,
  }));
  return evaluateEvents(events, windowDays, Date.now(), memoryPaths);
}

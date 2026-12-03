import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Reads the loop's events through the index instead of a table scan.
 *
 * The table carries an index on (event, created_at desc). A single query that
 * orders by created_at and limits ignores it, so it walks the whole table to
 * return the newest rows — seconds of latency for four small sets. Asking for
 * each event type by name, bounded by time, lets Postgres use the index and
 * answer in milliseconds.
 */

export type LoopEventRow = {
  event: string;
  props: Record<string, unknown>;
  created_at: string;
};

const LOOP_EVENTS = ["change_reviewed", "change_outcome", "guard_retuned", "lesson_inherited"];

export async function readLoopEvents(days: number, perType = 400): Promise<LoopEventRow[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const client = supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          gte(column: string, value: string): {
            order(column: string, options: { ascending: boolean }): {
              limit(count: number): Promise<{ data: LoopEventRow[] | null; error: unknown }>;
            };
          };
        };
      };
    };
  };

  const results = await Promise.all(
    LOOP_EVENTS.map((event) =>
      client
        .from("nykst_activation_events")
        .select("event, props, created_at")
        .eq("event", event)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(perType)
        .then((result) => result.data ?? [])
        .catch(() => [] as LoopEventRow[]),
    ),
  );
  return results.flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
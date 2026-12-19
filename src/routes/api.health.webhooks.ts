import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Aggregate-only webhook health probe. Uses the worker's real service key
 * and returns counts and a boolean — no repository names, paths or tokens.
 * Safe to call without a session: it cannot reveal which repos exist.
 */
export const Route = createFileRoute("/api/health/webhooks")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
          const { data, error } = await supabaseAdmin
            .from("production_signals")
            .select("event_type")
            .eq("source", "github")
            .in("event_type", ["check_run", "workflow_run"])
            .gte("occurred_at", since)
            .limit(1000);
          if (error) return json({ receiving: false, note: error.message });
          const rows = (data ?? []) as Array<{ event_type?: unknown }>;
          const checkRuns = rows.filter((r) => r.event_type === "check_run").length;
          const workflowRuns = rows.filter((r) => r.event_type === "workflow_run").length;
          // consequence_memories is not in the generated Supabase types yet;
          // use a narrow untyped client for this count-only probe.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const db = supabaseAdmin as unknown as { from(table: string): any }; // eslint-disable-line @typescript-eslint/no-explicit-any
          const memoryProbe = await db
            .from("consequence_memories")
            .select("id", { count: "exact", head: true });
          return json({
            receiving: checkRuns + workflowRuns > 0,
            checkRuns14d: checkRuns,
            workflowRuns14d: workflowRuns,
            consequenceTable: memoryProbe.error ? "missing" : "exists",
            consequenceRecords: memoryProbe.error ? 0 : (memoryProbe.count ?? 0),
            note: "Counts only; no repository identifiers exposed.",
          });
        } catch (error) {
          return json({
            receiving: false,
            note: error instanceof Error ? error.message : "unavailable",
          });
        }
      },
    },
  },
});

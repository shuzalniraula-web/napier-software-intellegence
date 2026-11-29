import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { computeSlo, type Observation, type SloReport } from "@/lib/slo";

type ObservationRow = { duration_ms: number; ok: boolean; created_at: string };
type MeteringRow = { metric: string; quantity: number; unit: string; created_at: string };

type SelectChain = {
  eq(column: string, value: string): SelectChain;
  order(column: string, options: { ascending: boolean }): {
    limit(count: number): Promise<{ data: Record<string, unknown>[] | null }>;
  };
};

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): SelectChain;
      insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    };
  };

export async function recordObservation(args: {
  workspaceId: string;
  service: string;
  durationMs: number;
  ok: boolean;
}) {
  try {
    const { error } = await client().from("nykst_slo_observations").insert({
      workspace_id: args.workspaceId,
      service: args.service.slice(0, 80),
      duration_ms: Math.max(0, Math.round(args.durationMs)),
      ok: args.ok,
      created_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function loadSlo(workspaceId: string, service?: string): Promise<SloReport> {
  try {
    let query = client()
      .from("nykst_slo_observations")
      .select("duration_ms, ok, created_at")
      .eq("workspace_id", workspaceId);
    if (service) query = query.eq("service", service) as typeof query;
    const { data } = await query.order("created_at", { ascending: false }).limit(2_000);
    const observations: Observation[] = (data ?? []).map((row) => ({
      at: String(row["created_at"] ?? ""),
      durationMs: Number(row["duration_ms"] ?? 0),
      ok: Boolean(row["ok"]),
    }));
    return computeSlo(observations);
  } catch {
    return computeSlo([]);
  }
}

export async function recordMetering(args: {
  workspaceId: string;
  metric: string;
  quantity: number;
  unit: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const { error } = await client().from("nykst_metering_events").insert({
      workspace_id: args.workspaceId,
      metric: args.metric.slice(0, 80),
      quantity: Math.max(0, Math.round(args.quantity)),
      unit: args.unit.slice(0, 40),
      metadata: args.metadata ?? {},
      created_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function loadMetering(workspaceId: string) {
  try {
    const { data } = await client()
      .from("nykst_metering_events")
      .select("metric, quantity, unit, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(5_000);
    const totals = new Map<string, { metric: string; quantity: number; unit: string }>();
    for (const row of (data ?? []) as MeteringRow[]) {
      const current = totals.get(row.metric) ?? { metric: row.metric, quantity: 0, unit: row.unit };
      current.quantity += Number(row.quantity);
      totals.set(row.metric, current);
    }
    return [...totals.values()].sort((a, b) => b.quantity - a.quantity);
  } catch {
    return [];
  }
}

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SpanRow } from "../../observability/gateway/src/otlp";

/**
 * Worker-native OTLP ingestion storage (Supabase Postgres).
 * This is the zero-hosting path: spans land in `otel_traces` (migration
 * 20261229140000) with no separate gateway/ClickHouse deployment. The
 * standalone gateway + ClickHouse remain the scale-out option behind
 * CLICKHOUSE_URL. Tenant keys come from OTEL_API_KEYS
 * ("key:tenantId,key2:tenantId") or a single OTEL_API_KEY.
 */

export function parseTenantKeys(env: Record<string, string | undefined> = process.env): Map<string, string> {
  const tenants = new Map<string, string>();
  const defaultTenant = env["OTEL_TENANT_ID"]?.trim() || "default";
  for (const pair of (env["OTEL_API_KEYS"] ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const sep = pair.indexOf(":");
    if (sep > 0) tenants.set(pair.slice(0, sep), pair.slice(sep + 1) || defaultTenant);
    else tenants.set(pair, defaultTenant);
  }
  const single = env["OTEL_API_KEY"]?.trim() ?? "";
  if (single && !tenants.has(single)) tenants.set(single, defaultTenant);
  return tenants;
}

export function tenantForIngestKey(
  key: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!key) return env["OTEL_ALLOW_UNAUTHENTICATED"]?.trim() === "1" ? (env["OTEL_TENANT_ID"]?.trim() || "default") : null;
  return parseTenantKeys(env).get(key) ?? null;
}

export function ingestConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return parseTenantKeys(env).size > 0 || env["OTEL_ALLOW_UNAUTHENTICATED"]?.trim() === "1";
}

export function spanRowToDbRow(row: SpanRow) {
  return {
    tenant_id: row.TenantId,
    timestamp: row.Timestamp,
    trace_id: row.TraceId,
    span_id: row.SpanId,
    parent_span_id: row.ParentSpanId,
    trace_flags: row.TraceFlags,
    service_name: row.ServiceName,
    span_name: row.SpanName,
    span_kind: row.SpanKind,
    duration_ms: row.DurationMs,
    status_code: row.StatusCode,
    status_message: row.StatusMessage,
    http_method: row.HttpMethod,
    http_route: row.HttpRoute,
    http_status_code: row.HttpStatusCode,
    rpc_system: row.RpcSystem,
    rpc_service: row.RpcService,
    rpc_method: row.RpcMethod,
    messaging_system: row.MessagingSystem,
    messaging_destination: row.MessagingDestination,
    peer_service_name: row.PeerServiceName,
    resource_attributes: row.ResourceAttributes,
    span_attributes: row.SpanAttributes,
  };
}

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      upsert(
        rows: Array<Record<string, unknown>>,
        opts: { onConflict: string; ignoreDuplicates: boolean },
      ): Promise<{ error: { message: string; code?: string } | null }>;
      delete(opts?: { count?: "exact" }): {
        lt(
          column: string,
          value: string,
        ): Promise<{ error: { message: string } | null; count: number | null }>;
      };
    };
  };

/** Bulk insert with dedupe on (tenant, trace, span, timestamp). */
export async function insertSpansToSupabase(rows: SpanRow[]): Promise<void> {
  if (!rows.length) return;
  const dbRows = rows.map(spanRowToDbRow);
  for (let i = 0; i < dbRows.length; i += 500) {
    const { error } = await client()
      .from("otel_traces")
      .upsert(dbRows.slice(i, i + 500), {
        onConflict: "tenant_id,trace_id,span_id,timestamp",
        ignoreDuplicates: true,
      });
    if (error) {
      const missing = /otel_traces|does not exist|PGRST205|42P01/i.test(
        `${error.code ?? ""} ${error.message}`,
      );
      throw new Error(
        missing
          ? "otel_traces table is missing — apply supabase/migrations/20261229140000_otel_traces.sql (Supabase SQL editor or db push)."
          : `Could not store spans (${error.message}).`,
      );
    }
  }
}

/** Retention: spans older than `days` are deleted by the cron watchdog.
    Returns the exact deleted row count (null-count deletes report 0). */
export async function cleanupOldSpans(days = 30): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const { error, count } = await client()
    .from("otel_traces")
    .delete({ count: "exact" })
    .lt("timestamp", cutoff);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Weekly cleanup window: Mondays 03:00–03:09 UTC. The watchdog ticks every
 * 5 minutes, so exactly one or two ticks fall in the window each week —
 * retention runs weekly (not every tick) while staying stateless.
 */
export function isWeeklyCleanupWindow(date: Date = new Date()): boolean {
  return date.getUTCDay() === 1 && date.getUTCHours() === 3 && date.getUTCMinutes() < 10;
}

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { computeSlo, type Observation, type SloReport } from "@/lib/slo";
import {
  deriveTelemetryIssues,
  type TelemetryEdge,
  type TelemetryServiceStat,
  type TelemetrySnapshot,
} from "@/lib/observability";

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

/* -------------------- OpenTelemetry / ClickHouse telemetry --------------------
 * Live span aggregates for Scorecard + Issues (see observability/schema.sql
 * and observability/gateway). Env-gated like analytics.server.ts: without
 * CLICKHOUSE_URL the snapshot reports configured:false and surfaces keep
 * their static evidence — telemetry is additive, never fabricated.
 * SLO/metering helpers above are the existing Supabase-backed path. */

const telemetryDbName = () => {
  const raw = process.env["CLICKHOUSE_DB"]?.trim() || "napier";
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw) ? raw : "napier";
};

const telemetryTenantId = () => process.env["CLICKHOUSE_TENANT_ID"]?.trim() || "default";

export function observabilityConfigured() {
  return Boolean(process.env["CLICKHOUSE_URL"]?.trim());
}

/**
 * Storage backend selection (the env switch): ClickHouse when
 * CLICKHOUSE_URL is set (scale path, TTL retention built in), otherwise
 * Supabase Postgres otel_traces (zero-hosting default, weekly retention
 * via the cron watchdog). Panels/API shape are identical either way.
 */
export function telemetryBackend(
  env: Record<string, string | undefined> = process.env,
): "clickhouse" | "supabase" {
  return env["CLICKHOUSE_URL"]?.trim() ? "clickhouse" : "supabase";
}

async function telemetryClickhouse<T>(sql: string): Promise<T[]> {
  const base = process.env["CLICKHOUSE_URL"]?.trim().replace(/\/$/, "") as string;
  const user = process.env["CLICKHOUSE_USER"]?.trim() || "default";
  const key = process.env["CLICKHOUSE_PASSWORD"]?.trim() || "";
  const response = await fetch(`${base}/?default_format=JSON`, {
    method: "POST",
    headers: {
      "content-type": "application/sql",
      "X-ClickHouse-User": user,
      ...(key ? { "X-ClickHouse-Key": key } : {}),
    },
    body: sql,
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`ClickHouse returned ${response.status}`);
  const data = (await response.json()) as { data?: T[] };
  return data.data ?? [];
}

const telemetryEsc = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

type TelemetryServiceRow = {
  service: string;
  requests: string;
  errors: string;
  p95Ms: number;
  lastSeen: string | null;
};

type TelemetryEdgeRow = {
  source: string;
  target: string;
  protocol: string;
  endpoint: string;
  requests: string;
  errors: string;
  lastSeen: string | null;
};

export async function loadTelemetrySnapshot(opts: {
  repository?: string | null;
  hours?: number;
}): Promise<TelemetrySnapshot> {
  // ClickHouse when configured (scale path); otherwise the zero-hosting
  // Supabase path (otel_traces + RPC aggregates, same response shape).
  if (telemetryBackend() === "clickhouse") return loadClickhouseTelemetry(opts);
  return loadSupabaseTelemetry(opts);
}

async function loadClickhouseTelemetry(opts: {
  repository?: string | null;
  hours?: number;
}): Promise<TelemetrySnapshot> {
  const hours = Math.min(168, Math.max(1, Math.floor(opts.hours ?? 24) || 24));
  const repository = opts.repository?.trim() || null;
  const generatedAt = new Date().toISOString();
  const base: TelemetrySnapshot = {
    configured: false,
    available: false,
    windowHours: hours,
    generatedAt,
    repository,
    services: [],
    edges: [],
    issues: [],
  };

  const db = telemetryDbName();
  const tenant = telemetryTenantId();
  const repoFilter = repository
    ? ` AND (NOT mapContains(ResourceAttributes, 'napier.repository') OR ResourceAttributes['napier.repository'] = '${telemetryEsc(repository)}')`
    : "";

  try {
    const [serviceRows, edgeRows] = await Promise.all([
      telemetryClickhouse<TelemetryServiceRow>(`
        SELECT ServiceName AS service,
               count() AS requests,
               countIf(StatusCode = 2 OR HttpStatusCode >= 500) AS errors,
               quantile(0.95)(DurationMs) AS p95Ms,
               max(Timestamp) AS lastSeen
        FROM ${db}.otel_traces
        WHERE TenantId = '${telemetryEsc(tenant)}'
          AND Timestamp >= now() - INTERVAL ${hours} HOUR${repoFilter}
        GROUP BY ServiceName
        ORDER BY requests DESC
        LIMIT 100`),
      telemetryClickhouse<TelemetryEdgeRow>(`
        SELECT SourceService AS source,
               TargetService AS target,
               Protocol AS protocol,
               EndpointOrTopic AS endpoint,
               sumMerge(request_count) AS requests,
               sumMerge(error_count) AS errors,
               maxMerge(last_seen) AS lastSeen
        FROM ${db}.service_dependency_edges
        WHERE TenantId = '${telemetryEsc(tenant)}'
          AND Day >= toDate(now() - INTERVAL ${hours} HOUR)
        GROUP BY source, target, protocol, endpoint
        ORDER BY requests DESC
        LIMIT 50`),
    ]);

    const services: TelemetryServiceStat[] = serviceRows
      .map((row) => ({
        service: row.service,
        requests: Number(row.requests),
        errors: Number(row.errors),
        errorRate: Number(row.requests) > 0 ? Number(row.errors) / Number(row.requests) : 0,
        p95Ms: Number(row.p95Ms),
        lastSeen: row.lastSeen,
      }))
      .filter((s) => s.service && s.requests > 0);

    let edges: TelemetryEdge[] = edgeRows.map((row) => ({
      source: row.source,
      target: row.target,
      protocol: row.protocol,
      endpoint: row.endpoint,
      requests: Number(row.requests),
      errors: Number(row.errors),
      errorRate: Number(row.requests) > 0 ? Number(row.errors) / Number(row.requests) : 0,
      lastSeen: row.lastSeen,
    }));
    let edgesSource: TelemetrySnapshot["edgesSource"] = edges.length ? "materialized-view" : null;

    // The streaming MV only sees parent/child pairs landing in one insert
    // block; out-of-order spans are missed there. When the MV is empty but
    // spans exist, project edges with a bounded query-time self-join.
    if (!edges.length && services.length) {
      const joined = await telemetryClickhouse<TelemetryEdgeRow>(`
        SELECT parent.ServiceName AS source,
               child.ServiceName AS target,
               multiIf(parent.MessagingDestination != '', 'messaging', parent.RpcService != '', 'grpc', 'http') AS protocol,
               if(parent.MessagingDestination != '', parent.MessagingDestination,
                  if(child.HttpRoute != '', child.HttpRoute, child.SpanName)) AS endpoint,
               count() AS requests,
               countIf(child.StatusCode = 2 OR parent.StatusCode = 2 OR child.HttpStatusCode >= 500 OR parent.HttpStatusCode >= 500) AS errors,
               max(child.Timestamp) AS lastSeen
        FROM ${db}.otel_traces child
        INNER JOIN ${db}.otel_traces parent
          ON child.TenantId = parent.TenantId
         AND child.TraceId = parent.TraceId
         AND child.ParentSpanId = parent.SpanId
        WHERE child.TenantId = '${telemetryEsc(tenant)}'
          AND child.Timestamp >= now() - INTERVAL ${hours} HOUR
          AND child.ServiceName != parent.ServiceName${repoFilter.replaceAll("ResourceAttributes", "child.ResourceAttributes")}
        GROUP BY source, target, protocol, endpoint
        ORDER BY requests DESC
        LIMIT 50`);
      edges = joined.map((row) => ({
        source: row.source,
        target: row.target,
        protocol: row.protocol,
        endpoint: row.endpoint,
        requests: Number(row.requests),
        errors: Number(row.errors),
        errorRate: Number(row.requests) > 0 ? Number(row.errors) / Number(row.requests) : 0,
        lastSeen: row.lastSeen,
      }));
      edgesSource = edges.length ? "span-join" : null;
    }

    return {
      ...base,
      configured: true,
      available: true,
      source: "clickhouse",
      edgesSource,
      tenant,
      services,
      edges,
      issues: deriveTelemetryIssues(services, edges, hours),
    };
  } catch (cause) {
    return {
      ...base,
      configured: true,
      available: false,
      error: cause instanceof Error ? cause.message : "ClickHouse query failed.",
    };
  }
}

/* ------------------- Supabase path (zero-hosting default) ------------------- */

type PgServiceRow = {
  service: string;
  requests: number;
  errors: number;
  p95_ms: number;
  last_seen: string | null;
};

type PgEdgeRow = {
  source: string;
  target: string;
  protocol: string;
  endpoint: string;
  requests: number;
  errors: number;
  last_seen: string | null;
};

async function loadSupabaseTelemetry(opts: {
  repository?: string | null;
  hours?: number;
}): Promise<TelemetrySnapshot> {
  const hours = Math.min(168, Math.max(1, Math.floor(opts.hours ?? 24) || 24));
  const repository = opts.repository?.trim() || null;
  const generatedAt = new Date().toISOString();
  const base: TelemetrySnapshot = {
    configured: true,
    available: false,
    source: "supabase",
    tenant: telemetryTenantId(),
    windowHours: hours,
    generatedAt,
    repository,
    services: [],
    edges: [],
    issues: [],
  };
  try {
    const since = new Date(Date.now() - hours * 3_600_000).toISOString();
    const rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
    const [statsRes, edgesRes] = await Promise.all([
      rpc("otel_service_stats", {
        p_tenant: telemetryTenantId(),
        p_since: since,
        p_repo: repository,
      }),
      rpc("otel_service_edges", { p_tenant: telemetryTenantId(), p_since: since }),
    ]);
    const firstError = statsRes.error ?? edgesRes.error;
    if (firstError) {
      const missing = /otel_service|does not exist|PGRST202|42883/i.test(
        `${firstError.code ?? ""} ${firstError.message}`,
      );
      throw new Error(
        missing
          ? "otel_traces storage is not installed yet — apply supabase/migrations/20261229140000_otel_traces.sql (Supabase SQL editor or db push)."
          : firstError.message,
      );
    }
    const services: TelemetryServiceStat[] = ((statsRes.data ?? []) as PgServiceRow[])
      .map((row) => ({
        service: row.service,
        requests: Number(row.requests),
        errors: Number(row.errors),
        errorRate: Number(row.requests) > 0 ? Number(row.errors) / Number(row.requests) : 0,
        p95Ms: Number(row.p95_ms),
        lastSeen: row.last_seen,
      }))
      .filter((s) => s.service && s.requests > 0);
    const edges: TelemetryEdge[] = ((edgesRes.data ?? []) as PgEdgeRow[]).map((row) => ({
      source: row.source,
      target: row.target,
      protocol: row.protocol,
      endpoint: row.endpoint,
      requests: Number(row.requests),
      errors: Number(row.errors),
      errorRate: Number(row.requests) > 0 ? Number(row.errors) / Number(row.requests) : 0,
      lastSeen: row.last_seen,
    }));
    return {
      ...base,
      available: true,
      edgesSource: edges.length ? "span-join" : null,
      services,
      edges,
      issues: deriveTelemetryIssues(services, edges, hours),
    };
  } catch (cause) {
    return {
      ...base,
      error: cause instanceof Error ? cause.message : "Supabase telemetry query failed.",
    };
  }
}

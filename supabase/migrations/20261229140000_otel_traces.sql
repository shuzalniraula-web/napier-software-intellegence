-- OpenTelemetry span storage on Supabase Postgres (zero-hosting path).
-- The Napier Worker ingests POST /v1/traces directly here; ClickHouse
-- (observability/schema.sql) remains the scale-out option behind
-- CLICKHOUSE_URL. Apply with `supabase db push` or paste into the
-- Supabase SQL editor. Additive only; span rows are new data.

create table if not exists public.otel_traces (
  id bigint generated always as identity primary key,
  tenant_id text not null default 'default',
  "timestamp" timestamptz not null,
  trace_id text not null,
  span_id text not null,
  parent_span_id text not null default '',
  trace_flags integer not null default 0,
  service_name text not null,
  span_name text not null default '',
  span_kind text not null default 'INTERNAL',
  duration_ms double precision not null default 0,
  status_code smallint not null default 0,
  status_message text not null default '',
  http_method text not null default '',
  http_route text not null default '',
  http_status_code smallint not null default 0,
  rpc_system text not null default '',
  rpc_service text not null default '',
  rpc_method text not null default '',
  messaging_system text not null default '',
  messaging_destination text not null default '',
  peer_service_name text not null default '',
  resource_attributes jsonb not null default '{}'::jsonb,
  span_attributes jsonb not null default '{}'::jsonb,
  inserted_at timestamptz not null default now()
);

-- Dedupe re-sent spans (collector retries) on their identity.
create unique index if not exists otel_traces_dedupe_idx
  on public.otel_traces (tenant_id, trace_id, span_id, "timestamp");
create index if not exists otel_traces_service_time_idx
  on public.otel_traces (tenant_id, service_name, "timestamp" desc);
create index if not exists otel_traces_trace_idx
  on public.otel_traces (tenant_id, trace_id);

alter table public.otel_traces enable row level security;
revoke all on public.otel_traces from anon, authenticated;
grant all on public.otel_traces to service_role;

-- Per-service aggregates for the Scorecard/Issues telemetry windows.
-- p_repo = NULL means tenant-wide; spans without a napier.repository
-- resource attribute are included for a repo filter (single-tenant-per-
-- repo deployments stamp it; unstamped spans are deployment telemetry).
create or replace function public.otel_service_stats(
  p_tenant text, p_since timestamptz, p_repo text default null
)
returns table (
  service text, requests bigint, errors bigint, p95_ms double precision, last_seen timestamptz
)
language sql stable as $$
  select
    service_name as service,
    count(*) as requests,
    count(*) filter (where status_code = 2 or http_status_code >= 500) as errors,
    percentile_cont(0.95) within group (order by duration_ms) as p95_ms,
    max("timestamp") as last_seen
  from public.otel_traces
  where tenant_id = p_tenant
    and "timestamp" >= p_since
    and (p_repo is null
         or resource_attributes->>'napier.repository' is null
         or resource_attributes->>'napier.repository' = p_repo)
  group by service_name
  order by requests desc
  limit 100
$$;

-- Live dependency edges projected from parent/child spans (caller =
-- parent span's service, callee = child span's service).
create or replace function public.otel_service_edges(
  p_tenant text, p_since timestamptz
)
returns table (
  source text, target text, protocol text, endpoint text,
  requests bigint, errors bigint, last_seen timestamptz
)
language sql stable as $$
  select
    parent.service_name,
    child.service_name,
    case
      when parent.messaging_destination <> '' then 'messaging'
      when parent.rpc_service <> '' then 'grpc'
      else 'http'
    end,
    case
      when parent.messaging_destination <> '' then parent.messaging_destination
      when child.http_route <> '' then child.http_route
      else child.span_name
    end,
    count(*) as requests,
    count(*) filter (
      where child.status_code = 2 or parent.status_code = 2
         or child.http_status_code >= 500 or parent.http_status_code >= 500
    ) as errors,
    max(child."timestamp") as last_seen
  from public.otel_traces child
  join public.otel_traces parent
    on child.tenant_id = parent.tenant_id
   and child.trace_id = parent.trace_id
   and child.parent_span_id = parent.span_id
  where child.tenant_id = p_tenant
    and child."timestamp" >= p_since
    and child.service_name <> parent.service_name
  group by 1, 2, 3, 4
  order by requests desc
  limit 50
$$;

revoke all on function public.otel_service_stats(text, timestamptz, text) from public;
revoke all on function public.otel_service_edges(text, timestamptz) from public;
grant execute on function public.otel_service_stats(text, timestamptz, text) to service_role;
grant execute on function public.otel_service_edges(text, timestamptz) to service_role;

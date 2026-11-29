-- Pure-infra observability and metering. Service role only.
create table if not exists public.nykst_slo_observations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.team_workspaces(id) on delete cascade,
  service text not null,
  duration_ms integer not null check (duration_ms >= 0),
  ok boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists nykst_slo_observations_lookup_idx
  on public.nykst_slo_observations (workspace_id, service, created_at desc);

create table if not exists public.nykst_metering_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.team_workspaces(id) on delete cascade,
  metric text not null,
  quantity integer not null default 0,
  unit text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists nykst_metering_events_lookup_idx
  on public.nykst_metering_events (workspace_id, metric, created_at desc);

alter table public.nykst_slo_observations enable row level security;
alter table public.nykst_metering_events enable row level security;
revoke all on public.nykst_slo_observations from anon, authenticated;
revoke all on public.nykst_metering_events from anon, authenticated;
grant all on public.nykst_slo_observations to service_role;
grant all on public.nykst_metering_events to service_role;

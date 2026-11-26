-- Activation funnel events for launch readiness.
create table if not exists public.nykst_activation_events (
  id uuid primary key default gen_random_uuid(),
  session_id text not null,
  github_user_id text,
  event text not null,
  props jsonb not null default '{}'::jsonb,
  path text,
  created_at timestamptz not null default now()
);

create index if not exists nykst_activation_events_event_created_idx
  on public.nykst_activation_events (event, created_at desc);
create index if not exists nykst_activation_events_session_idx
  on public.nykst_activation_events (session_id, created_at);

alter table public.nykst_activation_events enable row level security;
revoke all on public.nykst_activation_events from anon, authenticated;
grant all on public.nykst_activation_events to service_role;

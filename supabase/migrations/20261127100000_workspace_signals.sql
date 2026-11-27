-- Phase 1 of the company nervous system: one signal bus for every source.
create table if not exists public.workspace_signals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  source text not null check (source in ('github', 'gmail', 'slack', 'jira', 'deploy', 'system')),
  source_id text,
  repository_full_name text,
  path text,
  actor text,
  severity text not null default 'info' check (severity in ('info', 'warning', 'error', 'critical')),
  title text not null,
  summary text not null default '',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

create index if not exists workspace_signals_workspace_time_idx
  on public.workspace_signals (workspace_id, occurred_at desc);
create index if not exists workspace_signals_repo_idx
  on public.workspace_signals (workspace_id, repository_full_name);
create index if not exists workspace_signals_source_idx
  on public.workspace_signals (workspace_id, source, occurred_at desc);

alter table public.workspace_signals enable row level security;
revoke all on public.workspace_signals from anon, authenticated;
grant all on public.workspace_signals to service_role;

-- One request returns the whole company's recent activity, not one per source.
create or replace function public.team_workspace_signal_feed(
  p_workspace_id uuid,
  p_since timestamptz default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  source text,
  source_id text,
  repository_full_name text,
  path text,
  actor text,
  severity text,
  title text,
  summary text,
  occurred_at timestamptz,
  payload jsonb
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select s.id, s.source, s.source_id, s.repository_full_name, s.path, s.actor,
         s.severity, s.title, s.summary, s.occurred_at, s.payload
  from public.workspace_signals s
  where s.workspace_id = p_workspace_id
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit least(greatest(p_limit, 1), 500);
end;
$$;

revoke all on function public.team_workspace_signal_feed(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.team_workspace_signal_feed(uuid, timestamptz, integer) to service_role;

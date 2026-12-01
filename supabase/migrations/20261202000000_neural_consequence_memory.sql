-- Neural consequence memory: durable, confidence-scored lessons derived from
-- real prediction/outcome pairs. Service role only.
create table if not exists public.nykst_consequence_memory (
  id text primary key,
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository text not null check (char_length(repository) between 1 and 200),
  path text check (path is null or char_length(path) between 1 and 400),
  kind text not null check (kind in ('protected-path','blind-spot','over-guard','stable-path','unproven')),
  title text not null check (char_length(title) between 1 and 200),
  lesson text not null check (char_length(lesson) between 1 and 2000),
  confidence real not null default 0 check (confidence between 0 and 1),
  reviews integer not null default 0,
  resolved integer not null default 0,
  breaks integer not null default 0,
  caught integer not null default 0,
  misses integer not null default 0,
  false_alarms integer not null default 0,
  break_rate real not null default 0,
  base_rate real not null default 0,
  lift real not null default 1,
  risk_multiplier real not null default 1,
  first_at timestamptz,
  last_at timestamptz,
  evidence_refs jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists nykst_consequence_memory_workspace_idx
  on public.nykst_consequence_memory (workspace_id, last_at desc);
create index if not exists nykst_consequence_memory_repo_idx
  on public.nykst_consequence_memory (workspace_id, repository, path);

alter table public.nykst_consequence_memory enable row level security;
revoke all on public.nykst_consequence_memory from anon, authenticated;
grant select, insert, update on public.nykst_consequence_memory to service_role;

-- Outcome attribution: records how a CI result was tied back to a review.
alter table public.nykst_activation_events
  add column if not exists workspace_id uuid references public.team_workspaces(id) on delete cascade;
create index if not exists nykst_activation_events_workspace_idx
  on public.nykst_activation_events (workspace_id, created_at desc)
  where workspace_id is not null;

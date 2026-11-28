-- Durable queue for the optional Go learning worker.
create table if not exists public.nykst_worker_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.team_workspaces(id) on delete cascade,
  repository text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists nykst_worker_jobs_status_idx
  on public.nykst_worker_jobs (status, created_at);

alter table public.nykst_worker_jobs enable row level security;
revoke all on public.nykst_worker_jobs from anon, authenticated;
grant select, insert, update on public.nykst_worker_jobs to service_role;

-- Finer per-user permissions and audit retention settings.
create table if not exists public.team_workspace_permissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  github_user_id text not null,
  action text not null check (action in ('read','ask','draft','approve','publish','manage_policy','manage_members')),
  repository_full_name text,
  path text,
  effect text not null check (effect in ('allow','deny')),
  created_by_github_login text,
  created_at timestamptz not null default now()
);

create index if not exists team_workspace_permissions_lookup_idx
  on public.team_workspace_permissions (workspace_id, github_user_id, action);

create table if not exists public.team_decision_ledger_settings (
  workspace_id uuid primary key references public.team_workspaces(id) on delete cascade,
  retention_days integer not null default 2557 check (retention_days between 30 and 36500),
  updated_at timestamptz not null default now(),
  updated_by_github_login text
);

alter table public.team_workspace_permissions enable row level security;
alter table public.team_decision_ledger_settings enable row level security;
revoke all on public.team_workspace_permissions from anon, authenticated;
revoke all on public.team_decision_ledger_settings from anon, authenticated;
grant all on public.team_workspace_permissions to service_role;
grant all on public.team_decision_ledger_settings to service_role;

-- Retention pruning is a service-role operation; the chain stays append-only otherwise.
grant delete on public.team_decision_ledger to service_role;

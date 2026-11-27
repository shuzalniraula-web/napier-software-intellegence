-- Phase 4: one operating policy for the whole company workspace.
create table if not exists public.team_workspace_policies (
  workspace_id uuid primary key references public.team_workspaces(id) on delete cascade,
  max_risk_score integer not null default 60 check (max_risk_score between 0 and 100),
  require_review_for_high_blast boolean not null default true,
  protected_paths jsonb not null default '[]'::jsonb,
  owner_overrides jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by_github_login text
);

alter table public.team_workspace_policies enable row level security;
revoke all on public.team_workspace_policies from anon, authenticated;
grant all on public.team_workspace_policies to service_role;

alter table public.team_workspace_members
  add column if not exists team_name text,
  add column if not exists reports_to_github_user_id text,
  add column if not exists technical_lead boolean not null default false,
  add column if not exists updated_at timestamptz not null default now();

alter table public.team_workspace_members
  drop constraint if exists team_workspace_members_role_check;

alter table public.team_workspace_members
  add constraint team_workspace_members_role_check
  check (role in (
    'owner', 'cto', 'vp_engineering', 'engineering_director',
    'engineering_manager', 'team_lead', 'principal_engineer',
    'staff_engineer', 'senior_engineer', 'mid_engineer',
    'junior_engineer', 'member'
  ));

alter table public.team_workspace_members
  add constraint team_workspace_members_team_name_check
  check (team_name is null or char_length(btrim(team_name)) between 1 and 100);

alter table public.team_workspace_members
  add constraint team_workspace_members_reports_to_fk
  foreign key (workspace_id, reports_to_github_user_id)
  references public.team_workspace_members (workspace_id, github_user_id);

create index if not exists team_workspace_members_team_idx
  on public.team_workspace_members (workspace_id, team_name, role);

create table if not exists public.team_workspace_member_audit (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  target_github_user_id text not null,
  changed_by_github_user_id text not null,
  previous_role text,
  next_role text not null,
  previous_team_name text,
  next_team_name text,
  previous_reports_to_github_user_id text,
  next_reports_to_github_user_id text,
  previous_technical_lead boolean,
  next_technical_lead boolean,
  created_at timestamptz not null default now()
);

create index if not exists team_workspace_member_audit_recent_idx
  on public.team_workspace_member_audit (workspace_id, created_at desc);

alter table public.team_workspace_member_audit enable row level security;
revoke all on public.team_workspace_member_audit from anon, authenticated;
grant all on public.team_workspace_member_audit to service_role;

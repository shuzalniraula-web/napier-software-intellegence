-- Company Shared: explicit collaborators for a single shared repository.
-- Optional: the app falls back to workspace membership when this is not applied.
create table if not exists public.team_workspace_repository_collaborators (
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository_full_name text not null,
  github_user_id text not null,
  github_login text not null,
  role text not null default 'member',
  team_name text,
  technical_lead boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (workspace_id, repository_full_name, github_user_id)
);

create index if not exists team_workspace_repo_collaborators_repo_idx
  on public.team_workspace_repository_collaborators (workspace_id, repository_full_name);

alter table public.team_workspace_repository_collaborators enable row level security;
revoke all on public.team_workspace_repository_collaborators from anon, authenticated;
grant all on public.team_workspace_repository_collaborators to service_role;

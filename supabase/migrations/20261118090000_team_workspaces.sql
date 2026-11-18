create table if not exists public.team_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_by_github_user_id text not null,
  created_by_github_login text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.team_workspace_members (
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  github_user_id text not null,
  github_login text not null,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, github_user_id)
);

create table if not exists public.team_workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  created_by_github_user_id text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.team_workspace_repositories (
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository_full_name text not null,
  contributor_github_user_id text not null,
  contributor_github_login text not null,
  ingestion_id uuid references public.repository_ingestions(id) on delete set null,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repository_full_name)
);

create index if not exists team_workspace_members_user_idx
  on public.team_workspace_members (github_user_id, joined_at desc);
create index if not exists team_workspace_invites_workspace_idx
  on public.team_workspace_invites (workspace_id, expires_at desc);
create index if not exists team_workspace_repositories_workspace_idx
  on public.team_workspace_repositories (workspace_id, repository_full_name);

alter table public.team_workspaces enable row level security;
alter table public.team_workspace_members enable row level security;
alter table public.team_workspace_invites enable row level security;
alter table public.team_workspace_repositories enable row level security;

revoke all on public.team_workspaces from anon, authenticated;
revoke all on public.team_workspace_members from anon, authenticated;
revoke all on public.team_workspace_invites from anon, authenticated;
revoke all on public.team_workspace_repositories from anon, authenticated;
grant all on public.team_workspaces to service_role;
grant all on public.team_workspace_members to service_role;
grant all on public.team_workspace_invites to service_role;
grant all on public.team_workspace_repositories to service_role;

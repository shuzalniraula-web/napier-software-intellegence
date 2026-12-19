-- History backfill schema for the Team Workspace History pillar.
-- The pillar endpoint currently reads stored ingestion history and reports
-- isComplete=false until a backfill job populates these tables from the
-- paginated GitHub API. Service role only.
create table if not exists public.repo_commits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository text not null,
  sha text not null,
  message text not null default '',
  author text,
  committed_at timestamptz not null,
  files text[] not null default '{}',
  url text,
  is_complete boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, repository, sha)
);

create table if not exists public.file_lineage_stats (
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository text not null,
  path text not null,
  changes integer not null default 0,
  fixes integer not null default 0,
  reverts integer not null default 0,
  first_commit_at timestamptz,
  last_commit_at timestamptz,
  authors text[] not null default '{}',
  is_complete boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repository, path)
);

create table if not exists public.team_cochange_edges (
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository_a text not null,
  repository_b text not null,
  same_day_commits integer not null default 0,
  first_joint_at timestamptz,
  last_joint_at timestamptz,
  primary key (workspace_id, repository_a, repository_b)
);

create index if not exists repo_commits_workspace_repo_idx
  on public.repo_commits (workspace_id, repository, committed_at desc);
create index if not exists file_lineage_stats_workspace_repo_idx
  on public.file_lineage_stats (workspace_id, repository, changes desc);

alter table public.repo_commits enable row level security;
alter table public.file_lineage_stats enable row level security;
alter table public.team_cochange_edges enable row level security;
revoke all on public.repo_commits, public.file_lineage_stats, public.team_cochange_edges from anon, authenticated;
grant select, insert, update on public.repo_commits, public.file_lineage_stats, public.team_cochange_edges to service_role;

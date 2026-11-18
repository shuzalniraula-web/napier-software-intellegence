create table if not exists public.team_workspace_cowork_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  created_by_github_user_id text not null,
  created_by_github_login text not null,
  question text not null check (char_length(question) between 1 and 4000),
  repository_names text[] not null check (cardinality(repository_names) between 1 and 20),
  provider text not null,
  status text not null default 'running' check (status in ('running', 'complete', 'partial', 'cancelled', 'failed')),
  summary text,
  report text,
  evidence jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (summary is null or char_length(summary) <= 6000),
  check (report is null or char_length(report) <= 50000)
);

create index if not exists team_workspace_cowork_runs_recent_idx
  on public.team_workspace_cowork_runs (workspace_id, created_at desc);

create table if not exists public.team_workspace_code_drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository_full_name text not null,
  path text not null check (char_length(path) between 1 and 300),
  base_branch text not null check (char_length(base_branch) between 1 and 100),
  base_sha text not null check (char_length(base_sha) between 1 and 100),
  prompt text not null check (char_length(prompt) between 1 and 4000),
  before_content text not null check (char_length(before_content) <= 200000),
  after_content text not null check (char_length(after_content) <= 220000),
  diff text not null check (char_length(diff) <= 450000),
  created_by_github_user_id text not null,
  created_by_github_login text not null,
  review_status text not null default 'draft' check (review_status in ('draft', 'reviewed', 'changes_requested')),
  review_note text,
  reviewed_by_github_user_id text,
  reviewed_by_github_login text,
  supersedes_draft_id uuid references public.team_workspace_code_drafts(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (review_note is null or char_length(review_note) <= 2000)
);

create index if not exists team_workspace_code_drafts_recent_idx
  on public.team_workspace_code_drafts (workspace_id, created_at desc);
create index if not exists team_workspace_code_drafts_repo_idx
  on public.team_workspace_code_drafts (workspace_id, repository_full_name, path, created_at desc);

create table if not exists public.team_workspace_cowork_locks (
  github_user_id text primary key,
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  run_id uuid not null,
  expires_at timestamptz not null
);

alter table public.team_workspace_cowork_runs enable row level security;
alter table public.team_workspace_code_drafts enable row level security;
alter table public.team_workspace_cowork_locks enable row level security;
revoke all on public.team_workspace_cowork_runs from anon, authenticated;
revoke all on public.team_workspace_code_drafts from anon, authenticated;
revoke all on public.team_workspace_cowork_locks from anon, authenticated;
grant all on public.team_workspace_cowork_runs to service_role;
grant all on public.team_workspace_code_drafts to service_role;
grant all on public.team_workspace_cowork_locks to service_role;

create or replace function public.team_workspace_slice_json(p_value jsonb, p_limit integer)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_agg(items.item order by items.ordinality), '[]'::jsonb)
  from jsonb_array_elements(
    case when jsonb_typeof(p_value) = 'array' then p_value else '[]'::jsonb end
  ) with ordinality as items(item, ordinality)
  where items.ordinality <= greatest(least(coalesce(p_limit, 0), 200), 0)
$$;

create or replace function public.team_workspace_shared_context(
  p_workspace_id uuid,
  p_repository_names text[] default null
)
returns table (
  repository_full_name text,
  contributor_github_login text,
  snapshot_created_at timestamptz,
  context jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select
    linked.repository_full_name,
    linked.contributor_github_login,
    ingestion.created_at,
    jsonb_build_object(
      'repository', ingestion.payload -> 'repository',
      'analysis', case
        when jsonb_typeof(ingestion.payload -> 'analysis') = 'object' then jsonb_build_object(
          'ref', ingestion.payload #> '{analysis,ref}',
          'generatedAt', ingestion.payload #> '{analysis,generatedAt}',
          'stats', ingestion.payload #> '{analysis,stats}',
          'packages', public.team_workspace_slice_json(ingestion.payload #> '{analysis,packages}', 12),
          'files', public.team_workspace_slice_json(ingestion.payload #> '{analysis,files}', 100),
          'services', public.team_workspace_slice_json(ingestion.payload #> '{analysis,services}', 16),
          'resources', public.team_workspace_slice_json(ingestion.payload #> '{analysis,resources}', 20),
          'cycles', public.team_workspace_slice_json(ingestion.payload #> '{analysis,cycles}', 8),
          'limitations', public.team_workspace_slice_json(ingestion.payload #> '{analysis,limitations}', 8)
        )
        else null
      end,
      'issues', public.team_workspace_slice_json(ingestion.payload -> 'issues', 12),
      'pull_requests', public.team_workspace_slice_json(ingestion.payload -> 'pull_requests', 8),
      'commits', public.team_workspace_slice_json(ingestion.payload -> 'commits', 8),
      'history', case
        when jsonb_typeof(ingestion.payload -> 'history') = 'object' then jsonb_build_object(
          'commits', public.team_workspace_slice_json(ingestion.payload #> '{history,commits}', 8),
          'pullRequests', public.team_workspace_slice_json(ingestion.payload #> '{history,pullRequests}', 8)
        )
        else null
      end,
      'dependency_graph', case
        when jsonb_typeof(ingestion.payload -> 'dependency_graph') = 'object' then jsonb_build_object(
          'generated_at', ingestion.payload #> '{dependency_graph,generated_at}',
          'method', ingestion.payload #> '{dependency_graph,method}',
          'edges', public.team_workspace_slice_json(ingestion.payload #> '{dependency_graph,edges}', 120)
        )
        else null
      end
    )
  from public.team_workspace_repositories as linked
  join public.repository_ingestions as ingestion
    on ingestion.id = linked.ingestion_id
   and ingestion.provider = 'github'
   and ingestion.status = 'complete'
  where linked.workspace_id = p_workspace_id
    and (p_repository_names is null or linked.repository_full_name = any(p_repository_names))
  order by linked.repository_full_name
$$;

create or replace function public.team_workspace_issue_feed(
  p_workspace_id uuid,
  p_limit integer default 500,
  p_offset integer default 0
)
returns table (
  repository_full_name text,
  issue_id text,
  issue_number text,
  title text,
  body text,
  state text,
  url text,
  issue_updated_at text,
  labels jsonb,
  is_pull_request boolean,
  author_login text,
  contributor_github_login text,
  snapshot_created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with expanded as (
    select
      linked.repository_full_name,
      linked.contributor_github_login,
      ingestion.created_at as snapshot_created_at,
      issue.item,
      row_number() over (
        partition by linked.repository_full_name
        order by coalesce(issue.item ->> 'updated_at', issue.item ->> 'created_at', '') desc
      ) as repo_rank
    from public.team_workspace_repositories as linked
    join public.repository_ingestions as ingestion
      on ingestion.id = linked.ingestion_id
     and ingestion.provider = 'github'
     and ingestion.status = 'complete'
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(ingestion.payload -> 'issues') = 'array'
        then ingestion.payload -> 'issues' else '[]'::jsonb end
    ) as issue(item)
    where linked.workspace_id = p_workspace_id
  )
  select
    expanded.repository_full_name,
    coalesce(expanded.item ->> 'id', expanded.item ->> 'number', '') as issue_id,
    coalesce(expanded.item ->> 'number', '') as issue_number,
    left(coalesce(expanded.item ->> 'title', 'Untitled GitHub issue'), 300) as title,
    left(coalesce(expanded.item ->> 'body', ''), 1200) as body,
    coalesce(expanded.item ->> 'state', 'unknown') as state,
    left(coalesce(expanded.item ->> 'html_url', ''), 1000) as url,
    coalesce(expanded.item ->> 'updated_at', expanded.item ->> 'created_at', '') as issue_updated_at,
    public.team_workspace_slice_json(expanded.item -> 'labels', 20) as labels,
    expanded.item ? 'pull_request' as is_pull_request,
    left(coalesce(expanded.item #>> '{user,login}', ''), 100) as author_login,
    expanded.contributor_github_login,
    expanded.snapshot_created_at
  from expanded
  where expanded.repo_rank <= 50
  order by coalesce(expanded.item ->> 'updated_at', expanded.item ->> 'created_at', '') desc
  limit greatest(1, least(coalesce(p_limit, 500), 1000))
  offset greatest(0, least(coalesce(p_offset, 0), 100000))
$$;

create or replace function public.team_workspace_claim_cowork_lock(
  p_workspace_id uuid,
  p_github_user_id text,
  p_run_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed boolean := false;
begin
  insert into public.team_workspace_cowork_locks (github_user_id, workspace_id, run_id, expires_at)
  values (p_github_user_id, p_workspace_id, p_run_id, now() + interval '2 minutes')
  on conflict (github_user_id) do update
    set workspace_id = excluded.workspace_id,
        run_id = excluded.run_id,
        expires_at = excluded.expires_at
    where public.team_workspace_cowork_locks.expires_at < now()
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.team_workspace_release_cowork_lock(
  p_github_user_id text,
  p_run_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.team_workspace_cowork_locks
  where github_user_id = p_github_user_id and run_id = p_run_id
$$;

revoke all on function public.team_workspace_slice_json(jsonb, integer) from public, anon, authenticated;
revoke all on function public.team_workspace_shared_context(uuid, text[]) from public, anon, authenticated;
revoke all on function public.team_workspace_issue_feed(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.team_workspace_claim_cowork_lock(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.team_workspace_release_cowork_lock(text, uuid) from public, anon, authenticated;
grant execute on function public.team_workspace_slice_json(jsonb, integer) to service_role;
grant execute on function public.team_workspace_shared_context(uuid, text[]) to service_role;
grant execute on function public.team_workspace_issue_feed(uuid, integer, integer) to service_role;
grant execute on function public.team_workspace_claim_cowork_lock(uuid, text, uuid) to service_role;
grant execute on function public.team_workspace_release_cowork_lock(text, uuid) to service_role;

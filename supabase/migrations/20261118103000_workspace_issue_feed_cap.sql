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
  where expanded.repo_rank <= 1000
  order by coalesce(expanded.item ->> 'updated_at', expanded.item ->> 'created_at', '') desc
  limit greatest(1, least(coalesce(p_limit, 500), 1000))
  offset greatest(0, least(coalesce(p_offset, 0), 100000))
$$;

comment on function public.team_workspace_issue_feed(uuid, integer, integer)
  is 'Member-authorized application endpoint feed over GitHub snapshots; returns up to 1,000 retained issue/PR records per linked repository, matching snapshot pagination.';

revoke all on function public.team_workspace_issue_feed(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.team_workspace_issue_feed(uuid, integer, integer) to service_role;

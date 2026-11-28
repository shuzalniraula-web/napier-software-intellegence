create or replace function public.team_workspace_project_array(p_value jsonb, p_kind text, p_limit integer)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      case p_kind
        when 'file' then jsonb_build_object(
          'path', items.item -> 'path',
          'role', items.item -> 'role',
          'language', items.item -> 'language',
          'loc', items.item -> 'loc',
          'imports', public.team_workspace_slice_json(items.item -> 'imports', 6),
          'services', public.team_workspace_slice_json(items.item -> 'services', 6),
          'resources', public.team_workspace_slice_json(items.item -> 'resources', 6)
        )
        when 'service' then jsonb_build_object(
          'id', items.item -> 'id',
          'name', items.item -> 'name',
          'category', items.item -> 'category',
          'type', items.item -> 'type',
          'files', public.team_workspace_slice_json(items.item -> 'files', 8),
          'packages', public.team_workspace_slice_json(items.item -> 'packages', 5)
        )
        when 'resource' then jsonb_build_object(
          'id', items.item -> 'id',
          'name', items.item -> 'name',
          'kind', items.item -> 'kind',
          'type', items.item -> 'type',
          'service', items.item -> 'service',
          'definedIn', public.team_workspace_slice_json(items.item -> 'definedIn', 5),
          'files', public.team_workspace_slice_json(items.item -> 'files', 5)
        )
        when 'commit' then jsonb_build_object(
          'sha', coalesce(items.item -> 'sha', items.item #> '{commit,sha}'),
          'message', left(coalesce(items.item ->> 'message', items.item #>> '{commit,message}', ''), 240),
          'date', coalesce(items.item -> 'date', items.item #> '{commit,author,date}'),
          'author', coalesce(items.item #> '{author,login}', items.item #> '{commit,author,name}'),
          'html_url', items.item -> 'html_url'
        )
        when 'pull_request' then jsonb_build_object(
          'number', items.item -> 'number',
          'title', left(coalesce(items.item ->> 'title', ''), 240),
          'state', items.item -> 'state',
          'created_at', items.item -> 'created_at',
          'updated_at', items.item -> 'updated_at',
          'merged_at', items.item -> 'merged_at',
          'html_url', items.item -> 'html_url'
        )
        when 'edge' then jsonb_build_object(
          'from', items.item -> 'from',
          'to', items.item -> 'to',
          'source', items.item -> 'source',
          'target', items.item -> 'target',
          'kind', items.item -> 'kind',
          'type', items.item -> 'type'
        )
        else items.item
      end
      order by items.ordinality
    ),
    '[]'::jsonb
  )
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
      'repository', jsonb_build_object(
        'full_name', ingestion.payload #> '{repository,full_name}',
        'default_branch', ingestion.payload #> '{repository,default_branch}',
        'description', left(coalesce(ingestion.payload #>> '{repository,description}', ''), 500),
        'language', ingestion.payload #> '{repository,language}'
      ),
      'analysis', case
        when jsonb_typeof(ingestion.payload -> 'analysis') = 'object' then jsonb_build_object(
          'ref', ingestion.payload #> '{analysis,ref}',
          'generatedAt', ingestion.payload #> '{analysis,generatedAt}',
          'stats', ingestion.payload #> '{analysis,stats}',
          'packages', public.team_workspace_slice_json(ingestion.payload #> '{analysis,packages}', 12),
          'files', public.team_workspace_project_array(ingestion.payload #> '{analysis,files}', 'file', 100),
          'services', public.team_workspace_project_array(ingestion.payload #> '{analysis,services}', 'service', 16),
          'resources', public.team_workspace_project_array(ingestion.payload #> '{analysis,resources}', 'resource', 20),
          'cycles', public.team_workspace_slice_json(ingestion.payload #> '{analysis,cycles}', 8),
          'limitations', public.team_workspace_slice_json(ingestion.payload #> '{analysis,limitations}', 8)
        )
        else null
      end,
      'pull_requests', public.team_workspace_project_array(ingestion.payload -> 'pull_requests', 'pull_request', 8),
      'commits', public.team_workspace_project_array(ingestion.payload -> 'commits', 'commit', 8),
      'history', case
        when jsonb_typeof(ingestion.payload -> 'history') = 'object' then jsonb_build_object(
          'commits', public.team_workspace_project_array(ingestion.payload #> '{history,commits}', 'commit', 8),
          'pullRequests', public.team_workspace_project_array(ingestion.payload #> '{history,pullRequests}', 'pull_request', 8)
        )
        else null
      end,
      'dependency_graph', case
        when jsonb_typeof(ingestion.payload -> 'dependency_graph') = 'object' then jsonb_build_object(
          'generated_at', ingestion.payload #> '{dependency_graph,generated_at}',
          'method', ingestion.payload #> '{dependency_graph,method}',
          'edges', public.team_workspace_project_array(ingestion.payload #> '{dependency_graph,edges}', 'edge', 120)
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

revoke all on function public.team_workspace_project_array(jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.team_workspace_project_array(jsonb, text, integer) to service_role;

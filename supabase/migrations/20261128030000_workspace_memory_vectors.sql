-- Phase 5: semantic company memory. Keyless deterministic embeddings (1536 dims).
create extension if not exists vector with schema extensions;

create table if not exists public.workspace_memory_vectors (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  source text not null,
  ref_id text not null,
  title text not null,
  detail text not null default '',
  repository_full_name text,
  path text,
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, source, ref_id)
);

create index if not exists workspace_memory_vectors_workspace_idx
  on public.workspace_memory_vectors (workspace_id, created_at desc);

-- Cosine index may be unsupported on older pgvector versions; the query works without it.
do $$
begin
  create index workspace_memory_vectors_embedding_idx
    on public.workspace_memory_vectors
    using hnsw (embedding extensions.vector_cosine_ops);
exception when others then null;
end $$;

create or replace function public.team_workspace_semantic_search(
  p_workspace_id uuid,
  p_query extensions.vector(1536),
  p_limit integer default 20
)
returns table (
  id uuid,
  source text,
  ref_id text,
  title text,
  detail text,
  repository_full_name text,
  path text,
  similarity double precision
)
language sql stable security definer
set search_path = public, extensions
as $$
  select id, source, ref_id, title, detail, repository_full_name, path,
         1 - (embedding <=> p_query) as similarity
  from public.workspace_memory_vectors
  where workspace_id = p_workspace_id
  order by embedding <=> p_query
  limit least(greatest(p_limit, 1), 100);
$$;

alter table public.workspace_memory_vectors enable row level security;
revoke all on public.workspace_memory_vectors from anon, authenticated;
grant all on public.workspace_memory_vectors to service_role;

revoke all on function public.team_workspace_semantic_search(uuid, extensions.vector, integer) from public, anon, authenticated;
grant execute on function public.team_workspace_semantic_search(uuid, extensions.vector, integer) to service_role;

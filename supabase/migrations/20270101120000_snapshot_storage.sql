-- Normalized per-file analysis storage (Phase 2 of the blob migration).
-- Additive only; the legacy repository_ingestions blob remains the fallback
-- read path until the per-file readers are verified (Phase 3). Every query
-- is scoped by (tenant_id, repo_full_name, base_sha) — tenant isolation is
-- structural: rows for another tenant are never visible to a scoped query.
-- Apply with `supabase db push` or paste into the Supabase SQL editor.
-- Service-role (server) access only: RLS enabled with no client policies.

create table if not exists public.repo_snapshots (
  tenant_id text not null,
  repo_full_name text not null,
  base_sha text not null,
  status text not null default 'complete',
  files_analyzed int not null default 0,
  files_skipped int not null default 0,
  internal_edges int not null default 0,
  total_loc int not null default 0,
  unverified_gaps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, repo_full_name, base_sha)
);

create table if not exists public.snapshot_files (
  tenant_id text not null,
  repo_full_name text not null,
  base_sha text not null,
  file_path text not null,
  language text not null default 'unknown',
  loc int not null default 0,
  package_dir text not null default '',
  role text not null default 'other',
  layer text not null default '',
  blast_level text not null default 'Low',
  dependent_count int not null default 0,
  dependency_count int not null default 0,
  is_verified boolean not null default true,
  skip_reason text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, repo_full_name, base_sha, file_path),
  foreign key (tenant_id, repo_full_name, base_sha)
    references public.repo_snapshots(tenant_id, repo_full_name, base_sha)
    on delete cascade
);

create table if not exists public.snapshot_edges (
  tenant_id text not null,
  repo_full_name text not null,
  base_sha text not null,
  from_path text not null,
  to_path text not null,
  edge_kind text not null default 'import',
  line_no int not null default 0,
  type_only boolean not null default false,
  rule_violation text,
  primary key (tenant_id, repo_full_name, base_sha, from_path, to_path, edge_kind, line_no),
  foreign key (tenant_id, repo_full_name, base_sha)
    references public.repo_snapshots(tenant_id, repo_full_name, base_sha)
    on delete cascade
);

create table if not exists public.snapshot_symbols (
  tenant_id text not null,
  repo_full_name text not null,
  base_sha text not null,
  file_path text not null,
  symbol_name text not null,
  symbol_kind text not null default 'other',
  primary key (tenant_id, repo_full_name, base_sha, file_path, symbol_name, symbol_kind),
  foreign key (tenant_id, repo_full_name, base_sha, file_path)
    references public.snapshot_files(tenant_id, repo_full_name, base_sha, file_path)
    on delete cascade
);

alter table public.repo_snapshots enable row level security;
alter table public.snapshot_files enable row level security;
alter table public.snapshot_edges enable row level security;
alter table public.snapshot_symbols enable row level security;

-- Canvas top-N: ORDER BY blast_level, dependent_count, dependency_count.
create index if not exists snapshot_files_rank_idx
  on public.snapshot_files(tenant_id, repo_full_name, base_sha, blast_level, dependent_count desc, dependency_count desc);
-- Folder grouping for the overflow summaries.
create index if not exists snapshot_files_path_idx
  on public.snapshot_files(tenant_id, repo_full_name, base_sha, file_path);
-- Forward + reverse reachability.
create index if not exists snapshot_edges_from_idx
  on public.snapshot_edges(tenant_id, repo_full_name, base_sha, from_path);
create index if not exists snapshot_edges_to_idx
  on public.snapshot_edges(tenant_id, repo_full_name, base_sha, to_path);
create index if not exists snapshot_symbols_file_idx
  on public.snapshot_symbols(tenant_id, repo_full_name, base_sha, file_path);

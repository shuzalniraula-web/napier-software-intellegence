-- Org units (SAP spine) for the team workspace hierarchy.
--
-- Napier derives units from evidence today (member team_name / reports-to /
-- technical-lead + repository contributors — see src/lib/org-units.ts), so
-- this migration is NOT required for the product to work. It persists
-- explicit units so leads can override the derivation later without any
-- code change: readers prefer these rows when present and fall back to the
-- derived tree otherwise.
--
-- Hierarchy is recursive: org (the workspace itself, implicit root)
--   -> domain (unit.parent_id -> another unit)
--     -> pod
-- A repository belongs to at most one unit (its contract owner); a member
-- belongs to exactly one unit. Self-references are guarded by a trigger-free
-- check in application code (depth <= 4) to keep the migration simple.

create table if not exists public.team_units (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  parent_id uuid references public.team_units(id) on delete cascade,
  kind text not null check (kind in ('domain', 'pod')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  lead_github_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, lower(name))
);

create table if not exists public.team_unit_members (
  unit_id uuid not null references public.team_units(id) on delete cascade,
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  github_user_id text not null,
  primary key (workspace_id, github_user_id)
);

create table if not exists public.team_unit_repositories (
  unit_id uuid not null references public.team_units(id) on delete cascade,
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository_full_name text not null,
  primary key (workspace_id, repository_full_name)
);

create index if not exists team_units_workspace_parent_idx
  on public.team_units (workspace_id, parent_id);
create index if not exists team_unit_members_unit_idx
  on public.team_unit_members (unit_id);

alter table public.team_units enable row level security;
alter table public.team_unit_members enable row level security;
alter table public.team_unit_repositories enable row level security;

revoke all on public.team_units, public.team_unit_members, public.team_unit_repositories
  from anon, authenticated;
grant all on public.team_units, public.team_unit_members, public.team_unit_repositories
  to service_role;

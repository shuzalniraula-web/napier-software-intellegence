-- Consequence memories: evidence-backed causal chains for CI/deploy errors.
-- Every derived field is nullable by design: when a value cannot yet be
-- derived from real webhooks/commits/diffs, the *_status column says so
-- (pending_analysis / unverified / unavailable) instead of storing a guess.
-- Service role only, scoped by workspace (team) + repository.

create table if not exists public.consequence_memories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  repository text not null check (char_length(repository) between 1 and 200),
  error_signature text not null,
  severity text not null default 'high'
    check (severity in ('low', 'medium', 'high', 'critical')),

  previous_error jsonb,
  why_it_came text,
  why_it_came_status text not null default 'pending_analysis'
    check (why_it_came_status in ('derived', 'pending_analysis', 'unverified', 'unavailable')),
  root_cause jsonb,
  root_cause_status text not null default 'unavailable'
    check (root_cause_status in ('derived', 'pending_analysis', 'unverified', 'unavailable')),

  dependencies jsonb not null default '{"upstream": [], "downstream": []}'::jsonb,
  affected_items jsonb not null default '[]'::jsonb,
  impact_count integer not null default 0 check (impact_count >= 0),
  impact_breakdown jsonb not null default '{}'::jsonb,
  impact_engine text,

  is_solved boolean not null default false,
  resolution_status text not null default 'open'
    check (resolution_status in ('open', 'solved', 'regressed', 'mitigated')),
  how_it_was_solved jsonb,
  how_it_was_solved_status text not null default 'unavailable'
    check (how_it_was_solved_status in ('derived', 'pending_analysis', 'unverified', 'unavailable')),
  logic_behind_fix text,
  logic_behind_fix_status text not null default 'unavailable'
    check (logic_behind_fix_status in ('derived', 'pending_analysis', 'unverified', 'unavailable')),

  trigger_commit_sha text,
  trigger_pr_number integer,
  fix_commit_sha text,
  fix_pr_number integer,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  resolved_at timestamptz,
  recurrence_count integer not null default 1 check (recurrence_count >= 1),
  evidence_refs jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists consequence_memories_team_repo_signature_idx
  on public.consequence_memories (workspace_id, repository, error_signature);
create index if not exists consequence_memories_team_solved_seen_idx
  on public.consequence_memories (workspace_id, is_solved, last_seen_at desc);
create index if not exists consequence_memories_repo_trigger_idx
  on public.consequence_memories (repository, trigger_commit_sha);
create index if not exists consequence_memories_team_impact_idx
  on public.consequence_memories (workspace_id, impact_count desc, last_seen_at desc);

alter table public.consequence_memories enable row level security;
revoke all on public.consequence_memories from anon, authenticated;
grant select, insert, update on public.consequence_memories to service_role;

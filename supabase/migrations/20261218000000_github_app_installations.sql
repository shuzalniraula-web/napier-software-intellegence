-- GitHub App installation registry: one row per installation, bound to a
-- team workspace by the browser callback after install. Written by the
-- webhook (installation events) and the /api/github/app/callback route.
-- Service-role only, like terms_acceptances.

create table if not exists public.github_app_installations (
  id uuid primary key default gen_random_uuid(),
  installation_id text not null unique,
  account_login text not null default '',
  account_type text,
  workspace_id text,
  repositories jsonb not null default '[]'::jsonb,
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists github_app_installations_workspace_idx
  on public.github_app_installations (workspace_id, updated_at desc);

alter table public.github_app_installations enable row level security;
revoke all on public.github_app_installations from anon, authenticated;
grant all on public.github_app_installations to service_role;

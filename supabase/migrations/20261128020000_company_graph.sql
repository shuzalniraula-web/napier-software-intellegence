-- One company-level policy inherited by every workspace owned by the same account.
create table if not exists public.team_company_policies (
  owner_github_user_id text primary key,
  max_risk_score integer not null default 60 check (max_risk_score between 0 and 100),
  require_review_for_high_blast boolean not null default true,
  protected_paths jsonb not null default '[]'::jsonb,
  owner_overrides jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by_github_login text
);

alter table public.team_company_policies enable row level security;
revoke all on public.team_company_policies from anon, authenticated;
grant all on public.team_company_policies to service_role;

-- Terms acceptance record: who agreed to which version, when, and where.
-- Written server-side by POST /api/terms/accept after GitHub/Google auth.
-- One row per user per terms version (first acceptance wins; later
-- connect surfaces surface the same version without duplicating).

create table if not exists public.terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  source text not null check (source in ('landing', 'landing-return', 'team', 'team-return', 'native-claude', 'native-cursor')),
  terms_version text not null,
  accepted_at timestamptz not null default now(),
  unique (user_id, terms_version)
);

create index if not exists terms_acceptances_user_idx
  on public.terms_acceptances (user_id, accepted_at desc);

alter table public.terms_acceptances enable row level security;
revoke all on public.terms_acceptances from anon, authenticated;
grant all on public.terms_acceptances to service_role;

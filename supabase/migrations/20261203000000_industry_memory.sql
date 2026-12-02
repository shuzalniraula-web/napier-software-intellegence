-- The industry layer: anonymised, cohort-suppressed consequence benchmarks
-- aggregated across every Nykst workspace.
--
-- A bucket is (role, domain, lesson kind) — a coarse classification of where
-- in a codebase a change landed. Contributors are salted pseudonyms, so the
-- table can count distinct companies without knowing who they are. Nothing
-- company-specific — repository name, path, date or evidence — is ever stored.

create table if not exists public.nykst_industry_priors (
  bucket_key text primary key,
  role text not null,
  domain text not null,
  kind text not null,
  lessons integer not null default 0,
  reviews integer not null default 0,
  resolved integer not null default 0,
  breaks integer not null default 0,
  caught integer not null default 0,
  misses integer not null default 0,
  false_alarms integer not null default 0,
  -- salted pseudonyms; the array's length is the company count
  contributors text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create index if not exists nykst_industry_priors_size_idx
  on public.nykst_industry_priors(resolved desc);

alter table public.nykst_industry_priors enable row level security;
revoke all on public.nykst_industry_priors from anon, authenticated;
grant all on public.nykst_industry_priors to service_role;

comment on table public.nykst_industry_priors is
  'Anonymised cross-company consequence benchmarks. Rows are published only when enough distinct contributors exist (cohort >= 3), enforced at read time in src/lib/industry-memory.server.ts.';
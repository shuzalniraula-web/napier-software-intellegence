-- Paddle fulfillment mirror: customers + subscriptions synced from verified
-- Paddle webhooks by the Napier Worker (POST /api/paddle/webhook).
-- Apply with `supabase db push` or paste into the Supabase SQL editor.
-- Additive only; rows are live mirrored state — never delete to "tidy up".
-- Service-role (server) access only: RLS enabled with no client policies.

create table if not exists public.customers (
  customer_id text primary key,
  email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  subscription_id text primary key,
  customer_id text not null references public.customers(customer_id) on delete restrict,
  status text not null,
  price_id text not null,
  product_id text not null,
  scheduled_change_action text,
  scheduled_change_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customers enable row level security;
alter table public.subscriptions enable row level security;

create index if not exists customers_email_idx on public.customers(email);
create index if not exists subscriptions_customer_id_idx on public.subscriptions(customer_id);

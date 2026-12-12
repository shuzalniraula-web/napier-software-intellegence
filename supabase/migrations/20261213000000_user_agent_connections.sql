-- Per-user Buildspace coding-agent connections (Claude / Codex / Cursor).
-- A user connects THEIR OWN Claude subscription token / Anthropic API key,
-- Codex access token or ~/.codex/auth.json / OpenAI API key, or Cursor API
-- key, so Buildspace runs spend the user's plan instead of an operator key.
-- Credentials are stored encrypted (AES-256-GCM, same handling as
-- user_ai_keys) and only the server (service role) can read this table.
-- The decrypted credential is forwarded to the Fly agent runner only for
-- that user's own run, over the sandbox-key-authenticated request.

create table if not exists public.user_agent_connections (
  id uuid primary key default gen_random_uuid(),
  provider_user_id text not null,
  auth_provider text not null default 'github',
  agent text not null check (agent in ('claude', 'codex', 'cursor')),
  credential_kind text not null check (credential_kind in ('subscription', 'api_key')),
  key_ciphertext text not null,
  key_last4 text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (auth_provider, provider_user_id, agent)
);

create index if not exists user_agent_connections_provider_user_idx
  on public.user_agent_connections (auth_provider, provider_user_id);

alter table public.user_agent_connections enable row level security;
revoke all on public.user_agent_connections from anon, authenticated;
grant all on public.user_agent_connections to service_role;

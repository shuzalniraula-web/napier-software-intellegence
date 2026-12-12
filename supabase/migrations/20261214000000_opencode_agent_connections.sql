-- Allow OpenCode per-user connections in user_agent_connections.
-- OpenCode connects with a provider API key (Anthropic or OpenAI) stored as
-- credential_kind='api_key' with the provider recorded inside the encrypted
-- credential JSON. Subscription tokens cannot be used through OpenCode
-- (Anthropic disallows Claude subscription use via third-party tools).

alter table public.user_agent_connections
  drop constraint if exists user_agent_connections_agent_check;

alter table public.user_agent_connections
  add constraint user_agent_connections_agent_check
  check (agent in ('claude', 'codex', 'cursor', 'opencode'));

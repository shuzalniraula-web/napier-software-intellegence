-- Allow Gemini CLI and Qwen Code per-user connections in
-- user_agent_connections (API-key credentials, same encrypted storage).

alter table public.user_agent_connections
  drop constraint if exists user_agent_connections_agent_check;

alter table public.user_agent_connections
  add constraint user_agent_connections_agent_check
  check (agent in ('claude', 'codex', 'cursor', 'opencode', 'gemini', 'qwen'));

-- Ensure user_agent_connections accepts every connectable agent, whatever
-- the current check constraint is named: drop every CHECK constraint that
-- mentions `agent`, then add the canonical six-agent constraint.

do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.user_agent_connections'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%agent%'
  loop
    execute 'alter table public.user_agent_connections drop constraint ' || quote_ident(r.conname);
  end loop;
end $$;

alter table public.user_agent_connections
  add constraint user_agent_connections_agent_check
  check (agent in ('claude', 'codex', 'cursor', 'opencode', 'gemini', 'qwen'));

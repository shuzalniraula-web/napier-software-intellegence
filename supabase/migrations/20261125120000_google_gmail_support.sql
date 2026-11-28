-- Google/Gmail support for Nykst team workspaces.
-- Run this in the Supabase SQL editor once (idempotent).

-- 1. Allow Gmail as a connector kind (integration_connections stores tokens encrypted).
alter table public.integration_connections drop constraint if exists integration_connections_kind_check;
alter table public.integration_connections add constraint integration_connections_kind_check
  check (kind in ('slack', 'jira', 'gmail'));

-- 2. Let invite links be addressed to a Gmail identity. Members already accept
--    Google subjects namespaced as 'google:<sub>' in github_user_id, so no other
--    team tables need structural changes.
alter table public.team_workspace_invites add column if not exists invited_email text;
alter table public.team_workspace_invites add column if not exists accepted_by_identity text;

-- 3. One-request workspace Gmail context (bounded) for the company graph.
create or replace function public.team_workspace_gmail_context(p_workspace_id uuid)
returns table (github_login text, access_token text)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select m.github_login, c.secrets::jsonb->>'access_token'
  from public.team_workspace_members m
  join public.integration_connections c
    on c.provider = 'github'
   and c.provider_user_id = m.github_user_id
   and c.kind = 'gmail'
  where m.workspace_id = p_workspace_id
  limit 8;
end;
$$;

revoke all on function public.team_workspace_gmail_context(uuid) from public, anon, authenticated;
grant execute on function public.team_workspace_gmail_context(uuid) to service_role;

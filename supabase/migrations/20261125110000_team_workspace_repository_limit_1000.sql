-- Raise the workspace repository ceiling from 100 to 1000 so larger companies
-- can connect every member's repository to the one company graph.
create or replace function public.enforce_team_workspace_repository_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  repository_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text, 0));

  if tg_op = 'INSERT' then
    select count(*)::integer into repository_count
    from public.team_workspace_repositories r
    where r.workspace_id = new.workspace_id;

    if repository_count >= 1000 and not exists (
      select 1
      from public.team_workspace_repositories r
      where r.workspace_id = new.workspace_id
        and r.repository_full_name = new.repository_full_name
    ) then
      raise exception 'A workspace can contain up to 1000 repositories.'
        using errcode = '23514';
    end if;
  else
    select count(*)::integer into repository_count
    from public.team_workspace_repositories r
    where r.workspace_id = new.workspace_id
      and not (
        r.workspace_id = old.workspace_id
        and r.repository_full_name = old.repository_full_name
      );

    if repository_count >= 1000 then
      raise exception 'A workspace can contain up to 1000 repositories.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_team_workspace_repository_limit() from public, anon, authenticated;
grant execute on function public.enforce_team_workspace_repository_limit() to service_role;

drop trigger if exists team_workspace_repositories_limit on public.team_workspace_repositories;
create trigger team_workspace_repositories_limit
before insert or update of workspace_id, repository_full_name
on public.team_workspace_repositories
for each row execute function public.enforce_team_workspace_repository_limit();

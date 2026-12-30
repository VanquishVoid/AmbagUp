begin;
-- Both APIs authorize requests before accessing these tables as service_role.
-- Some installations predate password reset and poll support.
do $$
declare
  target text;
begin
  foreach target in array array['users','rooms','room_members','expenses','payments','messages','password_resets','polls']
  loop
    if target in ('password_resets','polls') and to_regclass('public.' || target) is null then
      continue;
    end if;
    execute format('revoke all on table public.%I from public, anon, authenticated', target);
    execute format('alter table public.%I enable row level security', target);
    execute format('create policy ambag_api on public.%I to service_role using (true) with check (true)', target);
    execute format('grant select, insert, update on public.%I to service_role', target);
    if target = 'password_resets' then
      grant delete on public.password_resets to service_role;
    end if;
  end loop;
end;
$$;
commit;

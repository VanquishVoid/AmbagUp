begin;
create or replace function public.set_treasurer(p_room text,p_owner text,p_member text,p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  rid public.rooms.id%type := p_room;
  actor public.users.id%type := p_owner;
  target public.users.id%type := p_member;
  next_role public.room_members.role%type := case when p_enabled then 'treasurer' else 'member' end;
begin
  perform 1 from public.rooms where id=rid and created_by=actor for share;
  if not found or actor=target or p_enabled is null then return false; end if;
  update public.room_members set role=next_role
    where room_id=rid and user_id=target and role in ('member','treasurer');
  return found;
end;
$$;
revoke execute on function public.set_treasurer(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.set_treasurer(text,text,text,boolean) to service_role;
commit;

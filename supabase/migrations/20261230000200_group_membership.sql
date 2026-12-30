begin;
-- Stop on pre-existing duplicates. Resolve them explicitly before retrying.
create unique index if not exists ambag_room_user on public.room_members(room_id,user_id);
create unique index if not exists ambag_invitation on public.rooms(invite_code);

create or replace function public.create_group(
  p_user text, p_name text, p_biome text, p_mode text, p_goal numeric
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  creator public.rooms.created_by%type := p_user;
  room public.rooms%rowtype;
begin
  if coalesce(length(btrim(p_name)),0) not between 1 and 60
    or p_biome not in ('beach','foodtrip','class','camp') or p_biome is null
    or p_mode not in ('pool','splitter') or p_mode is null
    or p_goal is null or p_goal not between 0 and 999999999 or round(p_goal,2) <> p_goal then
    raise exception 'Invalid group';
  end if;
  insert into public.rooms(name,biome,mode,target_amount,current_amount,created_by)
    values (btrim(p_name),p_biome,p_mode,p_goal,0,creator) returning * into room;
  if room.invite_code is null or room.invite_code !~ '^[A-Z0-9]{4,12}$' then
    raise exception 'Missing or invalid invitation';
  end if;
  insert into public.room_members(room_id,user_id,role) values(room.id,creator,'owner')
    on conflict (room_id,user_id) do update set role='owner';
  return jsonb_build_object('id',room.id,'name',room.name,'biome',room.biome,'mode',room.mode,
    'invite_code',room.invite_code,'target_amount',room.target_amount,'current_amount',room.current_amount);
end;
$$;

create or replace function public.join_group(p_user text, p_code text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  member_id public.room_members.user_id%type := p_user;
  room public.rooms%rowtype;
  joined boolean;
begin
  select * into room from public.rooms where invite_code = p_code for share;
  if not found then return null; end if;
  insert into public.room_members(room_id,user_id,role) values(room.id,member_id,'member')
    on conflict (room_id,user_id) do nothing;
  joined := found;
  return jsonb_build_object('success',true,'alreadyMember',not joined,'room',
    jsonb_build_object('id',room.id,'name',room.name,'biome',room.biome,
      'inviteCode',room.invite_code,'targetAmount',room.target_amount));
end;
$$;

revoke execute on function public.create_group(text,text,text,text,numeric), public.join_group(text,text) from public,anon,authenticated;
grant execute on function public.create_group(text,text,text,text,numeric), public.join_group(text,text) to service_role;
revoke insert,update,delete on public.rooms, public.room_members from public,anon,authenticated;
commit;

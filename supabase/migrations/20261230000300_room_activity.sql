begin;
alter table public.messages add column if not exists client_request_id uuid;
create unique index if not exists ambag_message_retry on public.messages(room_id,sender_id,client_request_id);

create or replace function public.room_activity(p_room text,p_user text,p_text text,p_request uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  rid public.rooms.id%type := p_room;
  uid public.users.id%type := p_user;
begin
  perform 1 from public.room_members where room_id=rid and user_id=uid for share;
  if not found then return null; end if;
  if p_text is not null then
    if p_request is null or length(btrim(p_text)) not between 1 and 1000 then
      raise exception 'Invalid message';
    end if;
    insert into public.messages(room_id,sender_id,sender_name,type,text,client_request_id)
      select rid,uid,u.name,'text',btrim(p_text),p_request from public.users u where u.id=uid
      on conflict (room_id,sender_id,client_request_id) do nothing;
  end if;
  return jsonb_build_object(
    'members',(select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'role',m.role) order by u.name,u.id)
      from public.room_members m join public.users u on u.id=m.user_id where m.room_id=rid),
    'messages',coalesce((select jsonb_agg(recent order by recent.created_at,recent.id) from (
      select id,sender_name as name,text,created_at from public.messages
      where room_id=rid and type='text' order by created_at desc,id desc limit 60
    ) recent),'[]'::jsonb)
  );
end;
$$;
revoke execute on function public.room_activity(text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.room_activity(text,text,text,uuid) to service_role;
revoke all on public.messages from public,anon,authenticated;
commit;

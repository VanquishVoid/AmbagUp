begin;
create table public.chat_reactions as
  select id as message_id, sender_id as user_id from public.messages with no data;
alter table public.chat_reactions
  add column emoji text check (emoji in ('like','heart','laugh')),
  add primary key(message_id,user_id,emoji),
  add foreign key(message_id) references public.messages(id) on delete cascade,
  add foreign key(user_id) references public.users(id) on delete cascade;
create unlogged table public.typing_status as
  select room_id,user_id from public.room_members with no data;
alter table public.typing_status
  add column expires_at timestamptz not null,
  add primary key(room_id,user_id),
  add foreign key(room_id,user_id) references public.room_members(room_id,user_id) on delete cascade;
alter table public.chat_reactions enable row level security;
alter table public.typing_status enable row level security;
revoke all on public.chat_reactions,public.typing_status from public,anon,authenticated;
grant select,insert,delete on public.chat_reactions to service_role;
grant select,insert,update,delete on public.typing_status to service_role;
create policy reaction_server on public.chat_reactions to service_role using(true) with check(true);
create policy typing_server on public.typing_status to service_role using(true) with check(true);

create function public.room_typing(p_room text,p_user text,p_active boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 rid public.rooms.id%type := p_room;
 uid public.users.id%type := p_user;
begin
 perform 1 from public.room_members where room_id=rid and user_id=uid for share;
 if not found then return null; end if;
 if p_active then
   insert into public.typing_status values(rid,uid,now()+interval '6 seconds')
     on conflict(room_id,user_id) do update set expires_at=excluded.expires_at;
 elsif p_active=false then
   delete from public.typing_status where room_id=rid and user_id=uid;
 end if;
 return jsonb_build_object('typing',coalesce((select jsonb_agg(u.name order by u.name)
   from public.typing_status s join public.users u on u.id=s.user_id
   where s.room_id=rid and s.user_id<>uid and s.expires_at>now()),'[]'::jsonb));
end;
$$;

-- The two raw arrays are server inputs. The API strips them before responding.
create function public.room_stream(p_room text,p_user text,p_action jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 rid public.rooms.id%type := p_room;
 uid public.users.id%type := p_user;
 mid public.messages.id%type;
 feed jsonb;
 bills jsonb;
 payments jsonb;
 reactions jsonb;
begin
 feed:=public.room_update(p_room,p_user,p_action);
 if feed is null or feed ? 'conflict' then return feed; end if;
 if p_action->>'kind'='reaction' then
   mid:=p_action->>'message';
   perform 1 from public.messages where id=mid and room_id=rid and type='text';
   if not found then return null; end if;
   if (p_action->>'enabled')::boolean then
     insert into public.chat_reactions values(mid,uid,p_action->>'emoji') on conflict do nothing;
   else
     delete from public.chat_reactions where message_id=mid and user_id=uid and emoji=p_action->>'emoji';
   end if;
 end if;
 select jsonb_agg(r) into reactions from (
   select message_id as message,emoji,count(*) as count,bool_or(user_id=uid) as mine
   from public.chat_reactions
   where message_id in (select id from public.messages where room_id=rid and type='text' order by created_at desc,id desc limit 60)
   group by message_id,emoji
 ) r;
 -- Use one statement snapshot for both sides of the ledger. Refuse partial plans.
 select (select jsonb_agg(e) from (
   select id,paid_by,total_amount,splits,title,created_at from public.expenses
   where room_id=rid order by created_at desc,id desc limit 2001
 ) e), (select jsonb_agg(p) from (
   select expense_id,user_id,amount,status,verified_by,created_at from public.payments
   where room_id=rid and status='verified' limit 5001
 ) p) into bills,payments;
 return feed || jsonb_build_object('reactions',coalesce(reactions,'[]'::jsonb),
   'overflow',coalesce(jsonb_array_length(bills),0)>2000 or coalesce(jsonb_array_length(payments),0)>5000,
   'bills',coalesce(bills,'[]'::jsonb),'rows',coalesce(payments,'[]'::jsonb));
end;
$$;
revoke execute on function public.room_typing(text,text,boolean),public.room_stream(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.room_typing(text,text,boolean),public.room_stream(text,text,jsonb) to service_role;
commit;

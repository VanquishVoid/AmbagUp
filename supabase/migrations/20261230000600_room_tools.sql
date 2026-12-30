begin;
-- Match the existing room and user key types without assuming UUID columns.
create table public.room_events as
  select room_id,user_id,user_id as subject_id from public.room_members with no data;
alter table public.room_events
  add column request_id uuid primary key,
  add column kind text not null check(kind in ('poll','reminder','contribution')),
  add column amount numeric(12,2) check(amount>0),
  add column question text check(length(question) between 1 and 140),
  add column created_at timestamptz not null default now(),
  alter column room_id set not null, alter column user_id set not null,
  add foreign key(room_id) references public.rooms(id) on delete cascade,
  add foreign key(user_id) references public.users(id),
  add foreign key(subject_id) references public.users(id);
create index room_events_recent on public.room_events(room_id,kind,created_at desc);
create table public.room_votes as select user_id from public.room_members with no data;
alter table public.room_votes
  add column poll uuid references public.room_events(request_id) on delete cascade,
  add column yes boolean not null, add primary key(poll,user_id),
  add foreign key(user_id) references public.users(id);
alter table public.room_events enable row level security;
alter table public.room_votes enable row level security;
revoke all on public.room_events,public.room_votes from public,anon,authenticated;
grant select,insert on public.room_events to service_role;
grant select,insert,update on public.room_votes to service_role;
create policy room_events_server on public.room_events to service_role using(true) with check(true);
create policy room_votes_server on public.room_votes to service_role using(true) with check(true);

create function public.room_update(p_room text,p_user text,p_action jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  rid public.rooms.id%type := p_room;
  uid public.users.id%type := p_user;
  subject public.users.id%type;
  role_name text;
  action text := p_action->>'kind';
  key_id uuid := (p_action->>'requestId')::uuid;
  message text;
  pot numeric;
  goal numeric;
  value numeric;
  previous public.room_events%rowtype;
begin
  -- Match set_treasurer lock order. Do not lock an unrelated room for a nonmember.
  if action in ('contribution','poll','reminder') then
    select current_amount,target_amount into pot,goal from public.rooms
      where id=rid and exists(select 1 from public.room_members where room_id=rid and user_id=uid) for update;
    if not found then return null; end if;
  end if;
  select role into role_name from public.room_members where room_id=rid and user_id=uid for share;
  if not found then return null; end if;
  if action in ('reminder','contribution') and coalesce(role_name,'') not in ('treasurer','owner') then
    return null;
  end if;
  if action in ('contribution','poll','reminder') then
    select * into previous from public.room_events where request_id=key_id;
    if found then
      if previous.room_id<>rid or previous.user_id<>uid or previous.kind<>action or
        previous.question is distinct from p_action->>'question' or
        previous.amount is distinct from (p_action->>'amount')::numeric or
        previous.subject_id::text is distinct from p_action->>'member' then
        return '{"conflict":"Request already used. Reload the group."}';
      end if;
    elsif action='contribution' then
      value := (p_action->>'amount')::numeric;
      subject := p_action->>'member';
      perform 1 from public.room_members where room_id=rid and user_id=subject for share;
      if not found then return null; end if;
      if value is null or value<=0 or value<>round(value,2) or goal is null or coalesce(pot,0)+value>goal then
        return '{"conflict":"Enter an amount within the remaining fund goal."}';
      end if;
      insert into public.room_events(room_id,user_id,request_id,kind,subject_id,amount)
        values(rid,uid,key_id,action,subject,value);
      update public.rooms set current_amount=coalesce(pot,0)+value,updated_at=now() where id=rid;
    elsif action='poll' then
      insert into public.room_events(room_id,user_id,request_id,kind,question)
        values(rid,uid,key_id,action,p_action->>'question');
    else
      if exists(select 1 from public.room_events where room_id=rid and kind='reminder'
          and created_at>now()-interval '1 hour') then
        return '{"conflict":"This group already received a reminder in the past hour."}';
      end if;
      insert into public.room_events(room_id,user_id,request_id,kind) values(rid,uid,key_id,action);
      message := 'Friendly reminder: please check your balance and settle any outstanding shares. Thank you!';
    end if;
  elsif action='vote' then
    if not exists(select 1 from public.room_events where room_id=rid and kind='poll'
      and request_id=(p_action->>'poll')::uuid) then return null; end if;
    insert into public.room_votes(poll,user_id,yes) values((p_action->>'poll')::uuid,uid,(p_action->>'yes')::boolean)
      on conflict(poll,user_id) do update set yes=excluded.yes;
  elsif action='chat' then
    message := p_action->>'text';
  end if;
  return public.room_activity(p_room,p_user,message,key_id) || jsonb_build_object(
    'pot',(select coalesce(current_amount,0) from public.rooms where id=rid),
    'contributions',coalesce((select jsonb_agg(c) from (
      select e.amount,u.name,e.request_id as id from public.room_events e join public.users u on u.id=e.subject_id
      where e.room_id=rid and e.kind='contribution' order by e.created_at desc limit 5
    ) c),'[]'::jsonb),
    'polls',coalesce((select jsonb_agg(p) from (
      select e.request_id as id,e.question,count(*) filter(where v.yes) as yes,count(*) filter(where not v.yes) as no,
        bool_or(v.yes) filter(where v.user_id=uid) as mine
      from (select request_id,question,created_at from public.room_events
        where room_id=rid and kind='poll' order by created_at desc limit 5) e
      left join public.room_votes v on v.poll=e.request_id
      group by e.request_id,e.question,e.created_at order by e.created_at desc
    ) p),'[]'::jsonb)
  );
end;
$$;
revoke execute on function public.room_update(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.room_update(text,text,jsonb) to service_role;
commit;

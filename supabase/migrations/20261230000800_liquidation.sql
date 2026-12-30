begin;
set local lock_timeout='5s';
create table public.payment_details as
  select room_id,user_id from public.room_members with no data;
alter table public.payment_details
  add column method text check(method in ('GCash','Maya','Bank')),
  add column holder text not null check(length(holder) between 1 and 80),
  add column number text not null,
  add column bank text not null check(length(bank)<=80),
  add column qr text not null check(qr='' or (length(qr)<=80000 and qr like 'data:image/png;base64,iVBORw0KGgo%')),
  add check(case when method='Bank' then length(bank)>0 and number ~ '^[0-9]{5,24}$'
                 else bank='' and number ~ '^09[0-9]{9}$' end),
  add primary key(room_id,user_id,method),
  add foreign key(room_id,user_id) references public.room_members(room_id,user_id) on delete cascade;
alter table public.payment_details enable row level security;
revoke all on public.payment_details from public,anon,authenticated;
grant select,insert,update,delete on public.payment_details to service_role;
create policy payment_server on public.payment_details to service_role using(true) with check(true);

create function public.room_payment_details(p_room text,p_user text,p_member text,p_action jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  rid public.rooms.id%type := p_room;
  uid public.users.id%type := p_user;
  target public.users.id%type := coalesce(p_member,p_user);
begin
  perform 1 from public.room_members where room_id=rid and user_id=uid for share;
  if not found then return null; end if;
  if p_action is not null then
    if target<>uid then return null; end if;
    if p_action->>'remove'='true' then
      delete from public.payment_details where room_id=rid and user_id=uid and method=p_action->>'method';
    else
      insert into public.payment_details(room_id,user_id,method,holder,number,bank,qr)
      values(rid,uid,p_action->>'method',p_action->>'holder',p_action->>'number',p_action->>'bank',p_action->>'qr')
      on conflict(room_id,user_id,method) do update set holder=excluded.holder,number=excluded.number,bank=excluded.bank,qr=excluded.qr;
    end if;
  end if;
  return (select coalesce(jsonb_agg(d),'[]'::jsonb) from
    (select method,holder,number,bank,qr from public.payment_details where room_id=rid and user_id=target order by method) d);
end;
$$;

-- One statement snapshot across all three ledgers. Extra rows signal overflow.
create function public.liquidation(p_room text,p_user text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  rid public.rooms.id%type := p_room;
  uid public.users.id%type := p_user;
begin
  perform 1 from public.room_members where room_id=rid and user_id=uid and role in ('owner','treasurer') for share;
  if not found then return null; end if;
  return jsonb_build_object(
    'asOf',statement_timestamp(),
    'members',array(select row_to_json(m) from (
      select u.id,u.name from public.room_members r join public.users u on u.id=r.user_id where r.room_id=rid order by u.id) m),
    'bills',array(select row_to_json(e) from (
      select id,title,coalesce(expense_date,(created_at at time zone 'Asia/Manila')::date) as date,paid_by,total_amount,splits
      from public.expenses where room_id=rid order by created_at,id limit 2001) e),
    'payments',array(select row_to_json(p) from (
      select id,created_at,expense_id,user_id,amount,status,verified_by,verified_at
      from public.payments where room_id=rid order by created_at,id limit 5001) p),
    'fund',array(select row_to_json(c) from (
      select request_id,created_at,user_id,subject_id,amount from public.room_events where room_id=rid and kind='contribution'
      order by created_at,request_id limit 5001) c));
end;
$$;
revoke execute on function public.room_payment_details(text,text,text,jsonb),public.liquidation(text,text) from public,anon,authenticated;
grant execute on function public.room_payment_details(text,text,text,jsonb),public.liquidation(text,text) to service_role;
commit;

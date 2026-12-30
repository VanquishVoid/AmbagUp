begin;
create or replace function public.ledger_export(p_room text,p_user text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  rid public.rooms.id%type := p_room;
  uid public.users.id%type := p_user;
begin
  perform 1 from public.room_members
    where room_id=rid and user_id=uid and role in ('owner','treasurer') for share;
  if not found then return null; end if;
  return (select coalesce(jsonb_agg(rows),'[]'::jsonb) from (
    select title, coalesce(nullif(btrim(expense_date::text),''), (created_at at time zone 'Asia/Manila')::date::text) as date,
           total_amount as amount, paid_by as payer, splits
    from public.expenses where room_id=rid order by created_at desc,id limit 2001
  ) rows);
end;
$$;
revoke execute on function public.ledger_export(text,text) from public,anon,authenticated;
grant execute on function public.ledger_export(text,text) to service_role;
create or replace function public.liquidation(p_room text,p_user text)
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
      select id,title,coalesce(nullif(btrim(expense_date::text),''),(created_at at time zone 'Asia/Manila')::date::text) as date,paid_by,total_amount,splits
      from public.expenses where room_id=rid order by created_at,id limit 2001) e),
    'payments',array(select row_to_json(p) from (
      select id,created_at,expense_id,user_id,amount,status,verified_by,verified_at
      from public.payments where room_id=rid order by created_at,id limit 5001) p),
    'fund',array(select row_to_json(c) from (
      select request_id,created_at,user_id,subject_id,amount from public.room_events where room_id=rid and kind='contribution'
      order by created_at,request_id limit 5001) c));
end;
$$;
revoke execute on function public.liquidation(text,text) from public,anon,authenticated;
grant execute on function public.liquidation(text,text) to service_role;
commit;

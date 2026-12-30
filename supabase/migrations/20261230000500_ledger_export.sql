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
    select title, coalesce(expense_date, (created_at at time zone 'Asia/Manila')::date) as date,
           total_amount as amount, paid_by as payer, splits
    from public.expenses where room_id=rid order by created_at desc,id limit 2001
  ) rows);
end;
$$;
revoke execute on function public.ledger_export(text,text) from public,anon,authenticated;
grant execute on function public.ledger_export(text,text) to service_role;
commit;

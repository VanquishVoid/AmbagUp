-- Run before releasing either backend. Only the server can supply a reviewer ID.
begin;
create or replace function public.review_repayment(
  p_payment_id text, p_reviewer_id text, p_decision text, p_reason text
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  payment_key public.payments.id%type := p_payment_id;
  reviewer public.payments.verified_by%type := p_reviewer_id;
  payment public.payments%rowtype;
  bill public.expenses%rowtype;
  creator public.rooms.created_by%type;
  member_role text;
  share jsonb;
  paid_cents numeric;
begin
  if p_decision is null or p_decision not in ('approve','reject') then
    return jsonb_build_object('error','INVALID_DECISION');
  end if;
  if p_decision = 'reject' and coalesce(btrim(p_reason),'') = '' then
    return jsonb_build_object('error','REJECTION_REASON_REQUIRED');
  end if;
  select * into payment from public.payments where id = payment_key for update;
  if not found then return jsonb_build_object('error','PAYMENT_NOT_FOUND'); end if;

  select created_by into creator from public.rooms where id = payment.room_id for share;
  if not found or reviewer is null then return jsonb_build_object('error','FORBIDDEN_ROOM_ACCESS'); end if;
  if creator is distinct from reviewer then
    select role into member_role from public.room_members
      where room_id = payment.room_id and user_id = reviewer for share;
    if not found then return jsonb_build_object('error','FORBIDDEN_ROOM_ACCESS'); end if;
    if member_role is null or member_role not in ('owner','treasurer') then
      return jsonb_build_object('error','FORBIDDEN_TREASURER_ONLY');
    end if;
  end if;
  if payment.user_id = reviewer then return jsonb_build_object('error','FORBIDDEN_SELF_APPROVAL'); end if;
  if payment.status is distinct from 'pending' then return jsonb_build_object('error','ALREADY_REVIEWED'); end if;

  if p_decision = 'approve' then
    if payment.user_id is null then return jsonb_build_object('error','INVALID_SHARE'); end if;
    if payment.user_id is distinct from creator then
      perform 1 from public.room_members
        where room_id = payment.room_id and user_id = payment.user_id for share;
      if not found then return jsonb_build_object('error','FORBIDDEN_ROOM_ACCESS'); end if;
    end if;
    -- Distinct pending rows can compete for one share. Lock the common expense,
    -- then use a fresh READ COMMITTED snapshot for the verified sum.
    if current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'Repayment review requires READ COMMITTED';
    end if;
    select * into bill from public.expenses
      where id = payment.expense_id and room_id = payment.room_id for update;
    share := to_jsonb(bill.splits) -> payment.user_id::text;
    if bill.paid_by is null or bill.paid_by = payment.user_id
       or jsonb_typeof(share) is distinct from 'number' then
      return jsonb_build_object('error','INVALID_SHARE');
    end if;
    if payment.amount is null or payment.amount <= 0
       or payment.amount::numeric <> round(payment.amount::numeric,2)
       or share::numeric <> round(share::numeric,2) then
      return jsonb_build_object('error','INVALID_SHARE');
    end if;
    select coalesce(sum(amount::numeric * 100),0) into paid_cents from public.payments
      where room_id = payment.room_id and expense_id = payment.expense_id
        and user_id = payment.user_id and status = 'verified';
    if paid_cents + payment.amount::numeric * 100 > share::numeric * 100 then
      return jsonb_build_object('error','INVALID_SHARE');
    end if;
  end if;

  payment.status := case when p_decision = 'approve' then 'verified' else 'rejected' end;
  update public.payments set
    status = payment.status,
    verified_by = reviewer, verified_at = clock_timestamp(),
    rejection_reason = case when p_decision = 'reject' then left(btrim(p_reason),300) end
  where id = payment_key returning * into payment;
  return jsonb_build_object('payment',to_jsonb(payment));
end;
$$;
revoke execute on function public.review_repayment(text,text,text,text) from public, anon, authenticated;
grant execute on function public.review_repayment(text,text,text,text) to service_role;
revoke insert, update, delete on public.payments from anon, authenticated;
commit;

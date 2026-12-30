begin;
set local lock_timeout='5s';
alter table public.expenses add column revision integer not null default 0;
revoke insert,update,delete on public.expenses from public,anon,authenticated;
revoke select on public.payments from public,anon,authenticated;

create table public.expense_revisions as
 select id as expense_id,revision,paid_by as editor,total_amount,splits,expense_date,split_mode
 from public.expenses with no data;
alter table public.expense_revisions add primary key(expense_id,revision),
 add foreign key(expense_id) references public.expenses(id),
 add foreign key(editor) references public.users(id),
 add column changed_at timestamptz not null default now();
alter table public.expense_revisions enable row level security;
revoke all on public.expense_revisions from public,anon,authenticated;
grant insert on public.expense_revisions to service_role;
create policy revision_write on public.expense_revisions for insert to service_role with check(true);

create function public.correct_expense(p_room text,p_user text,p_bill text,p_change jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 rid public.rooms.id%type := p_room;
 uid public.users.id%type := p_user;
 bill public.expenses%rowtype;
 shares jsonb := p_change->'splits';
begin
 perform 1 from public.room_members where room_id=rid and user_id=uid for share;
 if not found then return null; end if;
 select * into bill from public.expenses where room_id=rid and id::text=p_bill and paid_by=uid and created_by=uid for update;
 if not found then return null; end if;
 if bill.revision is distinct from (p_change->>'revision')::integer then return '{"error":"stale"}'; end if;
 if exists(select 1 from public.payments where expense_id=bill.id and status in ('pending','verified'))
 then return '{"error":"locked"}'; end if;
 if jsonb_typeof(shares) is distinct from 'object'
 or (select count(*) from jsonb_object_keys(shares))<>(select count(*) from public.room_members where room_id=rid)
 or exists(select 1 from public.room_members where room_id=rid and not (shares ? user_id::text))
 or exists(select 1 from jsonb_each(shares) where jsonb_typeof(value)<>'number' or value::numeric<0 or round(value::numeric,2)<>value::numeric)
 or (select sum(value::numeric) from jsonb_each(shares)) is distinct from (p_change->>'total')::numeric
 then return '{"error":"members"}'; end if;
 insert into public.expense_revisions(expense_id,revision,editor,total_amount,splits,expense_date,split_mode)
 values(bill.id,bill.revision,uid,bill.total_amount,bill.splits,bill.expense_date,bill.split_mode);
 update public.expenses set revision=revision+1,title=p_change->>'title',total_amount=(p_change->>'total')::numeric,
 expense_date=(p_change->>'date')::date,split_mode=p_change->>'mode',splits=shares,confirmed_at=now(),confirmed_by=uid where id=bill.id;
 return jsonb_build_object('success',true,'revision',bill.revision+1);
end;
$$;

-- Store the image separately. The BEFORE trigger strips the transport field even for service-role reads.
alter table public.payments add column has_proof boolean not null default false;
create table public.pending_proofs as select id as payment_id from public.payments with no data;
alter table public.pending_proofs add primary key(payment_id),
 add foreign key(payment_id) references public.payments(id) on delete cascade deferrable initially deferred,
 add column image text not null check(length(image)<=90000 and image like 'data:image/jpeg;base64,/9j/%');
alter table public.pending_proofs enable row level security;
revoke all on public.pending_proofs from public,anon,authenticated;
grant insert,select,delete on public.pending_proofs to service_role;
create policy proof_server on public.pending_proofs to service_role using(true) with check(true);

create function public.payment_evidence() returns trigger language plpgsql security invoker set search_path='' as $$
declare
 bill public.expenses%rowtype;
 image_data text;
begin
 if tg_op='INSERT' then
   -- Serialize pending submissions with corrections and recheck the amount under the same lock.
   select * into bill from public.expenses where id=new.expense_id and room_id=new.room_id for update;
   if not found or bill.paid_by=new.user_id or new.amount<=0 or new.status is distinct from 'pending'
      or coalesce((bill.splits->>new.user_id::text)::numeric,0) < new.amount+
      (select coalesce(sum(amount),0) from public.payments where expense_id=new.expense_id and user_id=new.user_id and status='verified')
      or not exists(select 1 from public.room_members where room_id=new.room_id and user_id=new.user_id)
   then raise exception 'Invalid payment share' using errcode='23514'; end if;
   image_data:=new.extracted_metadata->>'privateImage';
   new.extracted_metadata:='{}'::jsonb;
   new.has_proof:=image_data is not null;
   if new.has_proof then insert into public.pending_proofs values(new.id,image_data); end if;
 elsif new.status is distinct from 'pending' then
   delete from public.pending_proofs where payment_id=new.id;
   new.has_proof:=false;
 end if;
 return new;
end;
$$;
create trigger payment_evidence before insert or update of status on public.payments
 for each row execute function public.payment_evidence();

create function public.read_payment_proof(p_payment text,p_user text)
returns text language sql stable security invoker set search_path='' as $$
 select f.image from public.pending_proofs f join public.payments p on p.id=f.payment_id
 join public.room_members m on m.room_id=p.room_id and m.user_id::text=p_user
 where p.id::text=p_payment and p.status='pending' and (m.user_id=p.user_id or m.role in ('owner','treasurer'));
$$;
revoke execute on function public.correct_expense(text,text,text,jsonb),public.payment_evidence(),public.read_payment_proof(text,text) from public,anon,authenticated;
grant execute on function public.correct_expense(text,text,text,jsonb),public.payment_evidence(),public.read_payment_proof(text,text) to service_role;
commit;

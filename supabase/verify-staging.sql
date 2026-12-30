-- Read-only post-migration check. Expect zero rows. Reads catalog metadata only.
with tables(name, required) as (values
  ('users','SELECT,INSERT,UPDATE'), ('rooms','SELECT,INSERT,UPDATE'),
  ('room_members','SELECT,INSERT,UPDATE'), ('expenses','SELECT,INSERT,UPDATE'),
  ('messages','SELECT,INSERT'), ('payments','SELECT,INSERT,UPDATE'),
  ('password_resets','SELECT,INSERT,UPDATE,DELETE'), ('polls','SELECT,INSERT,UPDATE'),
  ('chat_reactions','SELECT,INSERT,DELETE'), ('typing_status','SELECT,INSERT,UPDATE,DELETE'),
  ('room_events','SELECT,INSERT'), ('room_votes','SELECT,INSERT,UPDATE'),
  ('expense_revisions','INSERT'), ('pending_proofs','SELECT,INSERT,DELETE'),
  ('payment_details','SELECT,INSERT,UPDATE,DELETE')
), relations as (
  select name, required, to_regclass('public.' || name) as id from tables
), routines(signature) as (values
  ('create_group(text,text,text,text,numeric)'), ('join_group(text,text)'),
  ('room_activity(text,text,text,uuid)'), ('room_update(text,text,jsonb)'),
  ('room_typing(text,text,boolean)'), ('room_stream(text,text,jsonb)'),
  ('set_treasurer(text,text,text,boolean)'), ('ledger_export(text,text)'),
  ('room_payment_details(text,text,text,jsonb)'), ('liquidation(text,text)'),
  ('correct_expense(text,text,text,jsonb)'), ('payment_evidence()'),
  ('read_payment_proof(text,text)'), ('review_repayment(text,text,text,text)')
), functions as (
  select signature, to_regprocedure('public.' || signature) as id from routines
), clients(role_name) as (values ('anon'), ('authenticated'))
select name as object_name, 'missing table or RLS disabled' as issue
from relations left join pg_class on oid=id where relrowsecurity is not true
union all
select name, role_name || ' has table or column privileges'
from relations cross join clients
where has_table_privilege(role_name,id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_any_column_privilege(role_name,id,'SELECT,INSERT,UPDATE,REFERENCES')
union all
select name, 'service_role missing ' || permission
from relations cross join lateral unnest(string_to_array(required,',')) as p(permission)
where not has_table_privilege('service_role',id,permission)
union all
select signature, 'missing function or service_role execute'
from functions where has_function_privilege('service_role',id,'EXECUTE') is not true
union all
select signature, role_name || ' can execute'
from functions cross join clients where has_function_privilege(role_name,id,'EXECUTE')
union all
select 'payment_evidence', 'missing, disabled or incorrect payment trigger'
where not exists (
  select 1 from pg_trigger where tgrelid=to_regclass('public.payments')
    and tgname='payment_evidence' and tgenabled in ('O','A')
    -- ROW (1), BEFORE (2), INSERT (4), UPDATE (16). Status changes must fire cleanup.
    and tgtype = 23 and tgqual is null
    and exists (select 1 from pg_attribute where attrelid=tgrelid
                and attname='status' and attnum=any(tgattr))
    and tgfoid=to_regprocedure('public.payment_evidence()')
)
order by 1,2;

begin;
set local lock_timeout='5s';
-- Enforce that the transport field cannot survive an insert, even if the trigger is disabled.
alter table public.payments add constraint proof_transport_cleared
 check (not (coalesce(extracted_metadata::jsonb,'{}'::jsonb) ? 'privateImage')) not valid;
-- Keep distinct partial payments possible. A retry of the same pending image on the same bill must not create a second copy.
create unique index pending_proof_once on public.payments(expense_id,user_id,proof_hash) where has_proof;
commit;

-- Allow staff (authenticated non-worker) to delete applications and workers,
-- mirroring the existing "staff delete bookings" policy. Needed so test data
-- (and future spam/duplicate applications or departed workers) can be removed
-- from the Operations app. anon still has no delete policy, so public deletes
-- remain denied.

-- applications
alter table applications enable row level security;
alter table applications force row level security;
drop policy if exists "staff delete applications" on applications;
create policy "staff delete applications" on applications for delete to authenticated
  using ( not public.is_worker() );

-- workers
alter table workers enable row level security;
alter table workers force row level security;
drop policy if exists "staff delete workers" on workers;
create policy "staff delete workers" on workers for delete to authenticated
  using ( not public.is_worker() );

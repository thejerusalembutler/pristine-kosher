-- A worker may read (not change) the revisions logged on their own jobs, so the worker page can
-- show which items were removed/added/repriced after a reload. Staff keep full read/update access.
drop policy if exists "worker reads own revisions" on job_revisions;
create policy "worker reads own revisions" on job_revisions for select to authenticated
  using (booking_id in (
    select b.id from bookings b
    where b.assigned_worker_id in (select w.id from workers w where w.user_id = auth.uid())
  ));

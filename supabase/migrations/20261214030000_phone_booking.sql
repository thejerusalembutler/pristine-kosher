-- Support staff-created phone bookings.
-- 1) A source tag on bookings (website bookings have none; phone ones = 'phone').
alter table bookings add column if not exists source text;

-- 2) Let office staff (authenticated non-workers) INSERT bookings directly.
-- Staff already can read/update/delete; this lets them create a phone booking.
drop policy if exists "staff insert bookings" on bookings;
create policy "staff insert bookings" on bookings for insert to authenticated
  with check ( not public.is_worker() );
grant insert on bookings to authenticated;

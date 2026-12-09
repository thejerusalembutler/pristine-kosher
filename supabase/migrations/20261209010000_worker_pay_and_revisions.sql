-- Worker filing, pay and on-site revisions.
-- Additive columns + job_revisions table + protection so workers can't edit money/pay fields directly.

-- 1) Pay rates (kitchen rate already exists as workers.hourly_rate; default 30 for new rows)
alter table workers add column if not exists drive_rate integer not null default 25;
alter table workers alter column hourly_rate set default 30;

-- 2) Filing + pay snapshot on each job
alter table bookings
  add column if not exists gas numeric(8,2) not null default 0,
  add column if not exists tolls numeric(8,2) not null default 0,
  add column if not exists filed_at timestamptz,
  add column if not exists pay_kitchen numeric(10,2),
  add column if not exists pay_drive numeric(10,2),
  add column if not exists pay_total numeric(10,2),
  add column if not exists rate_kitchen_used numeric(8,2),
  add column if not exists rate_drive_used numeric(8,2),
  add column if not exists adjustment numeric(10,2) not null default 0;

-- 3) Log of every on-site change (removed / added / repriced)
create table if not exists job_revisions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  worker_id uuid references workers(id),
  kind text check (kind in ('removed','added','repriced')),
  item_key text,
  item_label text,
  standard_price numeric,
  charged_price numeric,
  price_effect numeric,
  note text not null check (length(trim(note)) > 0),
  flagged boolean not null default false,
  workiz_sync text not null default 'pending' check (workiz_sync in ('pending','ok','error')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text
);
create index if not exists job_revisions_booking_idx on job_revisions(booking_id);
create index if not exists job_revisions_unreviewed_idx on job_revisions(created_at) where reviewed_at is null;

alter table job_revisions enable row level security;
revoke all on job_revisions from anon;
drop policy if exists "staff read revisions" on job_revisions;
create policy "staff read revisions" on job_revisions for select to authenticated using (not is_worker());
drop policy if exists "staff update revisions" on job_revisions;
create policy "staff update revisions" on job_revisions for update to authenticated
  using (not is_worker()) with check (not is_worker());

-- 4) Workers may not edit worker rows (their own pay rates!) -- staff only.
drop policy if exists "staff write workers i" on workers;
create policy "staff write workers i" on workers for insert to authenticated with check (not is_worker());
drop policy if exists "staff write workers u" on workers;
create policy "staff write workers u" on workers for update to authenticated
  using (not is_worker()) with check (not is_worker());

-- 5) A logged-in worker may only change arrival_status / arrival_status_at on a booking.
--    Everything else (money, pay, filing, status, assignment...) goes through edge functions
--    that use the service role (auth.uid() is null there, so is_worker() is false).
create or replace function bookings_protect_worker_columns() returns trigger
language plpgsql as $$
begin
  if is_worker() then
    if (new.estimate, new.deposit_paid, new.deposit_status, new.balance_charged, new.offline_paid,
        new.offline_method, new.discount_type, new.discount_value, new.adjustment, new.gas, new.tolls,
        new.filed_at, new.pay_kitchen, new.pay_drive, new.pay_total, new.rate_kitchen_used,
        new.rate_drive_used, new.paid_in_full, new.completed, new.completed_at, new.status,
        new.work_minutes, new.drive_minutes, new.cash_collected, new.payment_method, new.items_done,
        new.worker_notes, new.assigned_worker_id, new.workiz_job_id, new.workiz_sync_status)
       is distinct from
       (old.estimate, old.deposit_paid, old.deposit_status, old.balance_charged, old.offline_paid,
        old.offline_method, old.discount_type, old.discount_value, old.adjustment, old.gas, old.tolls,
        old.filed_at, old.pay_kitchen, old.pay_drive, old.pay_total, old.rate_kitchen_used,
        old.rate_drive_used, old.paid_in_full, old.completed, old.completed_at, old.status,
        old.work_minutes, old.drive_minutes, old.cash_collected, old.payment_method, old.items_done,
        old.worker_notes, old.assigned_worker_id, old.workiz_job_id, old.workiz_sync_status)
    then
      raise exception 'Workers can only update arrival status directly. Use the file/revise actions.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists bookings_protect_worker_columns on bookings;
create trigger bookings_protect_worker_columns before update on bookings
  for each row execute function bookings_protect_worker_columns();

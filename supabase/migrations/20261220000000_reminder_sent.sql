-- 48-hour reminder support: a per-booking flag so the scheduled reminder job
-- texts each customer at most once. Null = not reminded yet.
alter table bookings add column if not exists reminder_sent_at timestamptz;

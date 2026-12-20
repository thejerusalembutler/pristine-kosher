-- Review-request support: a per-booking flag so the scheduled review job texts
-- each customer at most once. Null = not sent yet.
alter table bookings add column if not exists review_sent_at timestamptz;

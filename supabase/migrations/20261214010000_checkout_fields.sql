-- Hosted Stripe Checkout link (deposit + save card) for phone bookings.
alter table bookings add column if not exists checkout_url text;
alter table bookings add column if not exists checkout_session_id text;

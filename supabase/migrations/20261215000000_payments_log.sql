-- Payments log: one row per money event (payment or refund), so receipts can
-- fire per event and the customer page can show real history. Booking total
-- columns (deposit_paid / balance_charged / offline_paid / cash_collected) stay
-- the source of truth for "owed"; this table is additive.
--
-- A refund is a row with kind='refund' and a NEGATIVE amount.
-- is_stripe=true marks a real Stripe charge we can reverse through Stripe.

create table if not exists payments (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid references bookings(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  kind        text not null default 'payment',          -- 'payment' | 'refund'
  amount      numeric not null check (amount <> 0),       -- + for payment, - for refund
  method      text not null,                              -- card|zelle|cash|check|deposit|card_elsewhere
  is_stripe   boolean not null default false,             -- true only for a real Stripe charge
  stripe_payment_intent text,                             -- the PI this payment came from (for refunds)
  stripe_refund_id text,                                  -- set when a card refund went through Stripe
  note        text,
  created_at  timestamptz default now(),
  receipt_sent_at timestamptz
);

-- Exactly one deposit row per booking — the DB backstop against a Stripe retry
-- double-logging the deposit (and thus sending two receipts).
create unique index if not exists payments_one_deposit
  on payments (booking_id) where method = 'deposit';

create index if not exists payments_booking_idx  on payments (booking_id);
create index if not exists payments_customer_idx on payments (customer_id);

alter table payments enable row level security;
-- Staff only; workers never touch money records.
drop policy if exists "staff read payments"   on payments;
drop policy if exists "staff insert payments" on payments;
drop policy if exists "staff update payments" on payments;
create policy "staff read payments"   on payments for select to authenticated using      ( not public.is_worker() );
create policy "staff insert payments" on payments for insert to authenticated with check  ( not public.is_worker() );
create policy "staff update payments" on payments for update to authenticated using       ( not public.is_worker() );

-- New columns ------------------------------------------------------------
-- Link live bookings to the customer directory (no link existed before).
alter table bookings  add column if not exists customer_id uuid references customers(id) on delete set null;
-- Target for Stripe card refunds (the deposit's PaymentIntent was not stored).
alter table bookings  add column if not exists deposit_payment_intent text;
-- Secondary email: receipts/invoices CC it. On booking (jobs not yet linked) + customer.
alter table bookings  add column if not exists secondary_email text;
alter table customers add column if not exists secondary_email text;

create index if not exists bookings_customer_idx on bookings (customer_id);

-- Backfill bookings.customer_id -----------------------------------------
-- Mirror of scratchpad/test_backfill_match.py: match on last-10-digits phone
-- first; only set when EXACTLY ONE customer matches; otherwise leave null
-- (ambiguous or no match — never guess). Idempotent: only fills nulls.
-- Helper: last 10 digits of a phone string.
create or replace function public._last10(p text) returns text
  language sql immutable as $$
    select right(regexp_replace(coalesce(p,''), '\D', '', 'g'), 10)
  $$;

update bookings b
set customer_id = sub.cid
from (
  select b2.id as bid, c.id as cid
  from bookings b2
  join customers c
    on public._last10(b2.phone) <> ''
   and public._last10(c.phone) = public._last10(b2.phone)
  where b2.customer_id is null
  -- only when this booking's phone matches exactly one customer
  and ( select count(*) from customers c2
        where public._last10(c2.phone) = public._last10(b2.phone) ) = 1
) sub
where b.id = sub.bid and b.customer_id is null;

-- Email fallback for bookings still unmatched and with no usable phone.
update bookings b
set customer_id = sub.cid
from (
  select b2.id as bid, c.id as cid
  from bookings b2
  join customers c
    on public._last10(b2.phone) = ''
   and lower(trim(b2.email)) <> ''
   and lower(trim(c.email)) = lower(trim(b2.email))
  where b2.customer_id is null
  and ( select count(*) from customers c2
        where lower(trim(c2.email)) = lower(trim(b2.email)) ) = 1
) sub
where b.id = sub.bid and b.customer_id is null;

-- Referral program.
-- Customers create their own code to share. New customers who enter it get $20 off
-- (PENDING manual approval). The referrer earns $20 credit toward their next booking
-- (also pending approval). On approval the $20 is applied automatically.

-- 1. The codes customers create and share.
create table if not exists referral_codes (
  code          text primary key,              -- the code the customer typed, UPPER-cased
  owner_name    text,
  owner_email   text,
  owner_phone   text,
  created_at    timestamptz not null default now()
);

-- 2. Each time a new customer uses a code. One row per referred booking.
create table if not exists referral_uses (
  id              uuid primary key default gen_random_uuid(),
  code            text not null references referral_codes(code),
  booking_id      text,                          -- the NEW customer's booking (friend)
  friend_name     text,
  friend_email    text,
  status          text not null default 'pending', -- pending | approved | rejected
  friend_discount numeric not null default 20,     -- $ the friend saves
  referrer_credit numeric not null default 20,     -- $ the referrer earns
  referrer_credited_booking text,                  -- booking the referrer's credit was applied to (later)
  created_at      timestamptz not null default now(),
  approved_at     timestamptz
);

create index if not exists idx_referral_uses_status on referral_uses(status);
create index if not exists idx_referral_uses_code on referral_uses(code);

-- Abandoned-booking recovery: capture people who entered contact info on the
-- booking form but didn't finish paying, so staff can follow up by phone/text.
-- Staff-only, like payments/service_areas; workers and the public never touch it.
-- Written server-side by the capture-lead edge function (service role), because
-- the anonymous booking page cannot write customer data under RLS.

create table if not exists booking_leads (
  id             uuid primary key default gen_random_uuid(),
  lead_id        text not null unique,          -- per-session id from the booking page (upsert key)
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  name           text,
  phone          text,
  email          text,
  address        text,
  market         text,
  size           text,
  requested_date text,
  notes          text,
  last_step      text,
  status         text not null default 'open',  -- open | converted | dismissed
  booking_id     text
);

create index if not exists booking_leads_status_idx  on booking_leads (status, created_at desc);

-- RLS: staff read/write, workers no access (mirror the service_areas/payments style).
alter table booking_leads enable row level security;

drop policy if exists "staff read leads"    on booking_leads;
drop policy if exists "staff write leads i"  on booking_leads;
drop policy if exists "staff write leads u"  on booking_leads;
drop policy if exists "staff write leads d"  on booking_leads;
create policy "staff read leads"   on booking_leads for select to authenticated using      ( not public.is_worker() );
create policy "staff write leads i" on booking_leads for insert to authenticated with check  ( not public.is_worker() );
create policy "staff write leads u" on booking_leads for update to authenticated using       ( not public.is_worker() );
create policy "staff write leads d" on booking_leads for delete to authenticated using       ( not public.is_worker() );

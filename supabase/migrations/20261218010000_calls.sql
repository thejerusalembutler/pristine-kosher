-- Call log for the calls/messaging dashboard. One row per call; recording fields
-- filled in by the voice-status callback when a recording completes.
create table if not exists calls (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  direction      text,                 -- 'in' | 'out'
  from_number    text,
  to_number      text,
  customer_name  text,
  staff_email    text,
  call_sid       text,
  status         text,                 -- Twilio call status
  duration_sec   int,
  recording_sid  text,
  recording_url  text,                 -- Twilio-hosted .mp3/.wav (auth required to fetch)
  recording_duration_sec int
);
create index if not exists calls_created_idx on calls(created_at desc);
create index if not exists calls_from_idx on calls(from_number);

alter table calls enable row level security;
-- Staff read; the service role (edge functions) writes.
create policy "staff read calls" on calls for select to authenticated using ( not public.is_worker() );

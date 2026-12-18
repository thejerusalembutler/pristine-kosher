-- SMS opt-out ledger. A customer who texts STOP (or similar) is recorded here,
-- keyed by their normalized phone (E.164-ish digits with leading +). The send
-- paths refuse to text an opted-out number (server backstop), and the admin
-- Message Center reads this to disable the reply box. START/UNSTOP removes them.
create table if not exists sms_opt_outs (
  phone      text primary key,          -- normalized destination, e.g. +14436168562
  created_at timestamptz not null default now(),
  source     text                        -- 'inbound_stop' | 'manual' | etc.
);

alter table sms_opt_outs enable row level security;

-- Staff (non-worker authenticated users) can read + manage opt-outs from the UI.
create policy "staff read opt_outs"   on sms_opt_outs for select to authenticated using ( not public.is_worker() );
create policy "staff manage opt_outs" on sms_opt_outs for all    to authenticated using ( not public.is_worker() ) with check ( not public.is_worker() );
-- The service role (edge functions) bypasses RLS and manages rows directly.

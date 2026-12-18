-- Per-staff phone settings for inbound call routing. Each office staff member can
-- set their cell and toggle their phone on/off; inbound calls ring the browser
-- client AND the cell of every staff member whose ring_on = true.
create table if not exists staff_phones (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  cell       text,                           -- E.164-ish; blank = browser-only
  ring_on    boolean not null default false, -- is this person taking calls right now
  updated_at timestamptz not null default now()
);

alter table staff_phones enable row level security;

-- Staff can see the whole roster (to know who's on), but a staff member may only
-- INSERT/UPDATE/DELETE their OWN row (user_id = auth.uid()).
create policy "staff read phones"   on staff_phones for select to authenticated using ( not public.is_worker() );
create policy "staff upsert own"    on staff_phones for insert to authenticated with check ( not public.is_worker() and user_id = auth.uid() );
create policy "staff update own"    on staff_phones for update to authenticated using ( not public.is_worker() and user_id = auth.uid() ) with check ( user_id = auth.uid() );
create policy "staff delete own"    on staff_phones for delete to authenticated using ( not public.is_worker() and user_id = auth.uid() );
-- The service role (voice-inbound) reads the roster to route calls.

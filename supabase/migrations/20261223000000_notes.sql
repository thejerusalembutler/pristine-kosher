-- Running log of free-text notes on customers and/or jobs. Staff-authored.
-- A note may be flagged worker_visible to show in the assigned worker's portal.
create table if not exists notes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  author_email text,
  body text not null,
  customer_id uuid references customers(id) on delete cascade,
  booking_id uuid references bookings(id) on delete cascade,
  worker_visible boolean default false
);
create index if not exists notes_customer_idx on notes (customer_id);
create index if not exists notes_booking_idx  on notes (booking_id);

alter table notes enable row level security;
alter table notes force row level security;

-- Staff (authenticated, NOT linked to a worker) can read/add/delete all notes.
create policy "staff read notes"   on notes for select to authenticated using ( not public.is_worker() );
create policy "staff insert notes" on notes for insert to authenticated with check ( not public.is_worker() );
create policy "staff delete notes" on notes for delete to authenticated using ( not public.is_worker() );

-- A worker can read ONLY worker_visible notes on a job assigned to them.
-- Mirrors the existing "worker reads own jobs" policy pattern on bookings.
create policy "worker reads shared job notes" on notes for select to authenticated
  using (
    worker_visible = true
    and booking_id in (
      select id from bookings
      where assigned_worker_id in (select id from workers where user_id = auth.uid())
    )
  );

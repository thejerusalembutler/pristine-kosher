-- Shared (team-wide) inbox state for the admin Messages board.
-- Keyed by the inbox's normalized phone key (digits only, leading US "1" dropped —
-- the output of msgDigits() in admin.html), so lookups join cleanly to grouped
-- conversations. NOT per-user: opening a conversation marks it read for everyone,
-- and pins are shared across all staff. Workers never see the inbox, so no worker
-- policies (mirrors the `messages` table).

-- When a conversation was last read. Absence of a row = never read = unread.
create table if not exists conversation_reads (
  phone text primary key,                 -- normalized msgDigits() key
  last_read_at timestamptz not null default now()
);

-- Pinned conversations. Presence of a row = pinned.
create table if not exists conversation_pins (
  phone text primary key,                 -- normalized msgDigits() key
  pinned_at timestamptz not null default now()
);

alter table conversation_reads enable row level security;
alter table conversation_reads force row level security;
alter table conversation_pins  enable row level security;
alter table conversation_pins  force row level security;

-- Staff (authenticated, NOT linked to a worker) can read/add/update/delete all rows.
-- Same gate as the `messages` and `notes` tables.
create policy "staff read conv reads"   on conversation_reads for select to authenticated using ( not public.is_worker() );
create policy "staff insert conv reads" on conversation_reads for insert to authenticated with check ( not public.is_worker() );
create policy "staff update conv reads" on conversation_reads for update to authenticated using ( not public.is_worker() ) with check ( not public.is_worker() );
create policy "staff delete conv reads" on conversation_reads for delete to authenticated using ( not public.is_worker() );

create policy "staff read conv pins"   on conversation_pins for select to authenticated using ( not public.is_worker() );
create policy "staff insert conv pins" on conversation_pins for insert to authenticated with check ( not public.is_worker() );
create policy "staff update conv pins" on conversation_pins for update to authenticated using ( not public.is_worker() ) with check ( not public.is_worker() );
create policy "staff delete conv pins" on conversation_pins for delete to authenticated using ( not public.is_worker() );

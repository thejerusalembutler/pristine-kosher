-- "Follow up" marker for the admin Messages inbox, with an optional note/tag.
-- Shared across staff (team-wide), like conversation_pins/reads. Keyed by the
-- normalized msgDigits() phone key. Presence of a row = flagged for follow-up;
-- note holds an optional reminder ("wants Pesach quote, call Tuesday").
create table if not exists conversation_followups (
  phone text primary key,                 -- normalized msgDigits() key
  note text,                              -- optional free-text note / tag
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table conversation_followups enable row level security;
alter table conversation_followups force row level security;

-- Same staff-only gate as messages / conversation_pins (workers never see the inbox).
create policy "staff read conv followups"   on conversation_followups for select to authenticated using ( not public.is_worker() );
create policy "staff insert conv followups" on conversation_followups for insert to authenticated with check ( not public.is_worker() );
create policy "staff update conv followups" on conversation_followups for update to authenticated using ( not public.is_worker() ) with check ( not public.is_worker() );
create policy "staff delete conv followups" on conversation_followups for delete to authenticated using ( not public.is_worker() );

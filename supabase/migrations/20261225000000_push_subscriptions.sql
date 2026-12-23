-- Web Push subscriptions: one row per device a staff member enabled for
-- incoming-text alerts. A staff member may have several (phone, laptop). The
-- push-notify function (service role) reads all of them; each staff member can
-- only see/add/remove their OWN via the app.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,                 -- auth.users.id of the staff member
  endpoint text not null unique,         -- the browser's push endpoint URL (unique per device)
  p256dh text not null,                  -- client public key (for payload encryption)
  auth text not null,                    -- client auth secret (for payload encryption)
  created_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on push_subscriptions(user_id);

alter table push_subscriptions enable row level security;
alter table push_subscriptions force row level security;

-- Staff (authenticated, NOT a worker) manage only their OWN device rows.
create policy "staff read own push subs"   on push_subscriptions for select to authenticated using ( not public.is_worker() and user_id = auth.uid() );
create policy "staff insert own push subs" on push_subscriptions for insert to authenticated with check ( not public.is_worker() and user_id = auth.uid() );
create policy "staff delete own push subs" on push_subscriptions for delete to authenticated using ( not public.is_worker() and user_id = auth.uid() );
-- The enable button upserts (on_conflict=endpoint, merge-duplicates); an upsert
-- that lands on an existing row needs UPDATE too, or it 403s on repeat enables.
create policy "staff update own push subs" on push_subscriptions for update to authenticated using ( not public.is_worker() and user_id = auth.uid() ) with check ( not public.is_worker() and user_id = auth.uid() );

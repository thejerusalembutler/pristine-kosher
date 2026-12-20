-- Admin control over the staff phone roster.
-- An admin (is_admin = true) may turn ANY staff member's phone on/off. Everyone
-- else keeps editing only their own row. Admin status itself can only be changed
-- by an existing admin (enforced by a trigger, so a non-admin can't self-promote).

-- 1) The flag.
alter table staff_phones add column if not exists is_admin boolean not null default false;

-- 2) Helper: is the CURRENT caller an admin? SECURITY DEFINER so the policy can
--    read the caller's own is_admin without recursing through RLS.
create or replace function public.is_phone_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce(
    (select sp.is_admin from staff_phones sp where sp.user_id = auth.uid()),
    false
  );
$$;

-- 3) Replace the "update own" policy so admins can update ANY row, others only
--    their own. (Column-level protection of is_admin is handled by the trigger
--    below, not by the policy.)
drop policy if exists "staff update own" on staff_phones;
create policy "staff update own or admin" on staff_phones
  for update to authenticated
  using ( not public.is_worker() and ( user_id = auth.uid() or public.is_phone_admin() ) )
  with check ( not public.is_worker() and ( user_id = auth.uid() or public.is_phone_admin() ) );

-- 4) Guard: only an admin may set/clear is_admin. A non-admin editing their own
--    row may change cell/ring_on but NOT is_admin (prevents self-promotion).
create or replace function public.staff_phones_guard_admin() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  -- service role (auth.uid() is null) bypasses — edge functions are trusted.
  if auth.uid() is null then return new; end if;
  if new.is_admin is distinct from old.is_admin and not public.is_phone_admin() then
    raise exception 'only an admin may change admin status';
  end if;
  return new;
end;
$$;

drop trigger if exists staff_phones_guard_admin_trg on staff_phones;
create trigger staff_phones_guard_admin_trg
  before update on staff_phones
  for each row execute function public.staff_phones_guard_admin();

-- 5) On INSERT, a non-admin cannot create a row pre-marked admin. The existing
--    "staff upsert own" policy already limits inserts to user_id = auth.uid();
--    add a check that is_admin is false unless the caller is already an admin.
drop policy if exists "staff upsert own" on staff_phones;
create policy "staff upsert own" on staff_phones
  for insert to authenticated
  with check (
    not public.is_worker()
    and user_id = auth.uid()
    and ( is_admin = false or public.is_phone_admin() )
  );

-- 6) Seed the first admin: info@pristinekosher.com. Match by the auth user's
--    email. If their staff_phones row doesn't exist yet, create a minimal one.
do $$
declare uid uuid;
begin
  select id into uid from auth.users where lower(email) = 'info@pristinekosher.com' limit 1;
  if uid is not null then
    insert into staff_phones (user_id, email, is_admin)
      values (uid, 'info@pristinekosher.com', true)
    on conflict (user_id) do update set is_admin = true;
  end if;
end $$;

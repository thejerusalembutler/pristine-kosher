-- SECURITY FIX: referral_codes and referral_uses were created without RLS, so
-- the public/anon key could read every customer's referral name/email/booking.
-- The booking page only WRITES these via the referral edge function (service
-- role, which bypasses RLS), so locking reads down breaks nothing public.
-- Staff (admin) read them; workers and anon get nothing.

alter table referral_codes enable row level security;
alter table referral_uses  enable row level security;

-- referral_codes: staff read; writes happen via service role (bypasses RLS).
drop policy if exists "staff read ref codes" on referral_codes;
create policy "staff read ref codes" on referral_codes for select to authenticated using ( not public.is_worker() );

-- referral_uses: staff read + update (for approve/reject done by service role;
-- this also lets admin read the list). Inserts come from the service role.
drop policy if exists "staff read ref uses"   on referral_uses;
drop policy if exists "staff update ref uses" on referral_uses;
create policy "staff read ref uses"   on referral_uses for select to authenticated using ( not public.is_worker() );
create policy "staff update ref uses" on referral_uses for update to authenticated using ( not public.is_worker() );

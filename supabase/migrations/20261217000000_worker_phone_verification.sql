-- Worker phone-control verification + a durable outbox for pay-notification SMS.
--
-- WHY: a phone number stored on the workers row (typed by an admin) is NOT proof
-- that the worker controls that number. EVERY outbound carrying customer details
-- — the assignment SMS (customer name + address), the inbound "JOBS/TODAY" reply,
-- and the pay-notification SMS (pay amount) — must only ever target a number the
-- worker has PROVEN they hold. These columns record that proof, and the outbox
-- makes the pay SMS send exactly-once under retries.
--
-- Additive only. Nothing applied by this change reads these yet unless the
-- feature code is also deployed; existing rows get NULLs (treated as unverified
-- and un-notified, i.e. fail-closed).

-- 1) Phone-control verification on the worker.
alter table workers
  add column if not exists phone_verified_at    timestamptz,   -- when control was proven
  add column if not exists phone_verified_e164  text,          -- the EXACT number proven (E.164)
  -- transient challenge state (worker-controlled flow; code is a KEYED HMAC
  -- digest bound to worker+number, never the plain code, never a bare hash)
  add column if not exists phone_verify_hash    text,          -- HMAC-SHA256 digest of the current code
  add column if not exists phone_verify_expires timestamptz,   -- challenge expiry
  add column if not exists phone_verify_tries    int default 0;-- wrong-attempt counter (lockout)

-- A number counts as verified for sending ONLY when phone_verified_e164 still
-- equals the current workers.phone. The equality check in code is secondary;
-- the AUTHORITY is the trigger below, which clears proof on ANY phone change.

-- 1b) Invalidate verification atomically whenever workers.phone changes, on
--     EVERY write path (edge function, PostgREST PATCH, raw SQL). A trigger is
--     used precisely because application code can be bypassed and cannot cover
--     "all write paths". This also closes the changed-away-then-back revival:
--     changing the number AT ALL clears the proof, so restoring the old number
--     does NOT revive it — the worker must prove control again.
--     FAIL CLOSED on ANY raw change: `new.phone IS DISTINCT FROM old.phone`.
--     We deliberately do NOT normalize/strip-digits to decide equivalence —
--     "same digits" is not a reliable equivalence (country code, extensions,
--     dialing differences), so a purely cosmetic edit also forces re-verify.
--     That is the safe trade: re-verifying after a cosmetic edit is a minor
--     annoyance; reviving proof for a possibly-different dialable number is a
--     security hole. Clears the proof AND any pending challenge.
create or replace function public.invalidate_phone_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.phone is distinct from old.phone then
    new.phone_verified_at   := null;
    new.phone_verified_e164 := null;
    new.phone_verify_hash    := null;   -- pending challenge invalidated too
    new.phone_verify_expires := null;
    new.phone_verify_tries   := 0;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_invalidate_phone_verification on public.workers;
create trigger trg_invalidate_phone_verification
  before update of phone on public.workers
  for each row execute function public.invalidate_phone_verification();

-- 1c) Protect proof/challenge columns from forgery. Found hole: staff
--     (authenticated non-workers) have a blanket UPDATE on workers, so without
--     this they could set phone_verified_at directly and FORGE proof with no
--     code challenge. Verification must be worker-controlled via the trusted
--     server path (service_role) only.
--
--     FAIL-CLOSED PRIVILEGE BOUNDARY: ANY change to a proof/challenge column —
--     set OR clear, including resetting phone_verify_tries/expires — is allowed
--     ONLY for role 'service_role'. We check the ROLE, NOT auth.uid(): auth.uid()
--     is null for BOTH service-role AND anonymous requests, so "uid is null"
--     would wrongly admit anon. The ONE non-service exception is the COORDINATED
--     invalidation on an authorized phone change: phone actually changed AND all
--     proof/challenge columns are cleared together (full clear). Arbitrary null
--     clears of individual fields are NOT allowed — otherwise a client could
--     reset the attempt counter / expiry to bypass lockout. Staff phone edits
--     still work because the invalidation trigger produces exactly that full
--     coordinated clear.
--
--     Role source: auth.role() (Supabase) maps to the Postgres role on the JWT.
--     The service role authenticates as 'service_role'; anon as 'anon'; logged-
--     in users as 'authenticated'. ⚠ This predicate MUST be verified on real
--     PostgreSQL against anon / authenticated-staff / worker / service paths
--     before rollout — auth.role()'s exact value in each path is not provable
--     locally here.
create or replace function public.guard_phone_proof_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(auth.role(), current_setting('request.jwt.role', true), '');
  v_touches_proof boolean;
  v_phone_changed boolean := new.phone is distinct from old.phone;
  v_is_full_clear boolean;
begin
  -- Did this update change ANY proof/challenge column at all (set OR clear,
  -- including resetting phone_verify_tries)? We gate ALL mutation of these
  -- columns, not just setting them — otherwise a client could bypass the attempt
  -- lockout by nulling phone_verify_tries / phone_verify_expires directly.
  v_touches_proof :=
      new.phone_verified_at    is distinct from old.phone_verified_at
   or new.phone_verified_e164  is distinct from old.phone_verified_e164
   or new.phone_verify_hash    is distinct from old.phone_verify_hash
   or new.phone_verify_expires is distinct from old.phone_verify_expires
   or new.phone_verify_tries   is distinct from old.phone_verify_tries;

  if not v_touches_proof then
    return new;  -- nothing to guard
  end if;

  -- The service_role verification path may do anything to these columns.
  if v_role = 'service_role' then
    return new;
  end if;

  -- The ONLY non-service mutation allowed is the COORDINATED invalidation that
  -- accompanies an authorized phone change: phone actually changed AND every
  -- proof/challenge column is being cleared to its empty value (all-or-nothing).
  -- This is exactly what the invalidate_phone_verification() trigger produces.
  -- Any other client touch (reset tries to 0 without a phone change, clear just
  -- the expiry, set proof, etc.) is rejected -> no lockout bypass, no forgery.
  v_is_full_clear :=
      new.phone_verified_at    is null
  and new.phone_verified_e164  is null
  and new.phone_verify_hash    is null
  and new.phone_verify_expires is null
  and coalesce(new.phone_verify_tries,0) = 0;

  if v_phone_changed and v_is_full_clear then
    return new;  -- coordinated invalidation on an authorized phone edit
  end if;

  raise exception 'Phone verification state may only be changed by the verification service, or cleared by an authorized phone change.'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_guard_phone_proof on public.workers;
create trigger trg_guard_phone_proof
  before update on public.workers
  for each row execute function public.guard_phone_proof_columns();

-- 2) Durable scope-checklist snapshot on the booking. Frozen at file time so
--    later work_scope edits or duplicate lines cannot misassociate completed
--    items. Separate from items_done (which stays catalog-keyed for pricing).
--    Shape: { "lines":[{"text":"2 ovens","done":true}, ...],
--             "scope_hash":"<sha256 of the submitted work_scope>",
--             "submitted_at":"<iso>" }
alter table bookings
  add column if not exists scope_snapshot jsonb;

-- 3) Append-only filing events. One immutable row per successful filing. An
--    undo does NOT delete it; a refile appends a new event. History is retained,
--    and the pay notice is keyed to the event id, not to the mutable booking row.
create table if not exists filing_events (
  id                 uuid primary key default gen_random_uuid(),
  booking_id         uuid not null references bookings(id) on delete cascade,
  worker_id          uuid not null references workers(id),
  filed_at           timestamptz not null,       -- the file time this event records
  pay_total          numeric(10,2) not null,     -- locked pay for this filing
  to_e164_at_filing  text,                        -- worker's VERIFIED number at filing, or null
  created_at         timestamptz not null default now()
);
create index if not exists filing_events_booking_idx on filing_events(booking_id);
alter table filing_events enable row level security;  -- service-role only

-- 4) Outbox for pay-notification SMS: ONE claim per filing_event (not per
--    booking), so an undo+refile makes a genuinely new notice and an immutable
--    event anchors it.
--    NOTE ON ATOMICITY (current reality): the atomic filing+event+enqueue was
--    DESIGNED in file_job_tx, but that function is PARKED/BLOCKED (not in the
--    migration chain) until its serialization is proven. As things stand, the
--    LIVE filing path is job-file's existing single-UPDATE, which does NOT write
--    filing_events or pay_sms_outbox at all. So today these tables are created
--    but not populated by the live path; the pay-notice feature is NOT active.
--    "Same-transaction enqueue" is a goal of the blocked RPC, not a present fact.
create table if not exists pay_sms_outbox (
  filing_event_id uuid primary key references filing_events(id) on delete cascade,
  booking_id   uuid not null references bookings(id) on delete cascade,
  worker_id    uuid not null references workers(id),
  to_e164      text,                          -- the VERIFIED number at enqueue; NULL only for 'suppressed'
  amount       numeric(10,2) not null,        -- the locked pay_total for that filing event
  status       text not null default 'claimed'
               check (status in ('suppressed','claimed','sending','sent','failed','uncertain')),
  -- exclusive lease + FENCE token so only the current holder can mark sending/POST/outcome
  lease_owner  text,                          -- id of the sender currently holding the lease
  lease_fence  bigint not null default 0,     -- monotonic; bumped each time the lease is taken
  lease_expires timestamptz,                  -- a 'sending' row past this is a STALE lease -> uncertain
  twilio_sid   text,                          -- set on a confirmed send
  attempts     int not null default 0,
  last_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- a sendable row MUST carry a verified number; only 'suppressed' may have none
  constraint pay_sms_outbox_to_required
    check (status = 'suppressed' or to_e164 is not null)
);
-- status meanings:
--   suppressed= the pay notice was REQUESTED at filing but the worker's number
--               was not verified then, so nothing can be sent yet. Durable +
--               filing-keyed so it is NOT silently lost: when the worker later
--               verifies their current number, a reconciliation step may promote
--               this to 'claimed' (capturing the verified number + the locked
--               pay_total from this filing event) — never sending stale pay for a
--               superseded/undone filing, and never duplicating.
--   claimed   = enqueued for sending (by the blocked RPC, once restored); no SMS
--               sent yet. A crash before the
--               Twilio POST leaves this durable; safe to attempt since no send happened.
--   sent      = Twilio confirmed acceptance (twilio_sid set); terminal
--   failed    = Twilio definitively rejected (e.g. 4xx), OR verification no longer
--               holds at send time; terminal, safe, NO send went out
--   uncertain = the send attempt's outcome is unknown (timeout / crash after POST);
--               terminal until a HUMAN reconciles against Twilio's logs. NEVER
--               auto-retried — a blind retry could duplicate a message that did go out.
-- DESIGN GOAL (not an active guarantee): exactly-once ENQUEUE per filing event.
-- This holds ONLY once the blocked file_job_tx RPC is restored and wired, since
-- that RPC is what would do the single-transaction enqueue. Today the RPC is
-- parked and unwired, so nothing enqueues and this guarantee is not in effect.
-- Even when active, it would be exactly-once ENQUEUE, NOT exactly-once DELIVERY:
-- an 'uncertain' outcome is resolved by reconciliation, never a blind retry.

alter table pay_sms_outbox enable row level security;
-- Only service-role (edge functions) touches these tables; no authenticated
-- policy, so RLS denies all client access by default. Staff visibility later.

comment on table pay_sms_outbox is
  'Designed outbox for worker pay-notification SMS. GOAL (not active): exactly-once ENQUEUE per filing event, never exactly-once delivery. Keyed by filing_events.id so undo+refile makes a new notice. INACTIVE: the filing/outbox RPC (file_job_tx) is blocked and unwired, so the live filing path does NOT populate this table and nothing is enqueued yet. status=uncertain is held for manual reconciliation, never auto-retried.';

-- 5) The verification challenge uses a KEYED digest (HMAC-SHA-256) whose key is
--    a server-side secret read from an edge-function env var (e.g. PHONE_VERIFY_SECRET).
--    A bare SHA-256 of a 6-digit code is brute-forceable from a DB leak (10^6
--    preimages); the keyed digest, bound to worker id + exact E.164 + code, is
--    useless without the secret. Per instruction the secret is NOT provisioned
--    yet — this migration adds no secret; code reads it but nothing is configured.

-- 5b) DURABLE abuse quotas that survive phone edits AND challenge reissues.
--     The per-challenge counter (phone_verify_tries) is transient and is cleared
--     on a phone change / reissue — so on its own it would let an attacker reset
--     the limit by changing the number or re-requesting a code. This append-only
--     log is the real quota source: limits are computed by COUNTING rows in a
--     time window, which no column-null can reset. Covers BOTH:
--       * per-worker   (issuances/checks by a worker over a window), and
--       * per-destination (challenges/sends to a given E.164 over a window),
--     so a phone change does not reset either, and a destination number abused
--     across workers is still capped.
create table if not exists verify_attempts (
  id          bigint generated always as identity primary key,
  worker_id   uuid references workers(id) on delete set null,
  e164        text,                 -- the destination number involved (nullable if unknown)
  kind        text not null check (kind in ('issue','check','send')),
  created_at  timestamptz not null default now()
);
create index if not exists verify_attempts_worker_idx on verify_attempts(worker_id, created_at);
create index if not exists verify_attempts_e164_idx   on verify_attempts(e164, created_at);
alter table verify_attempts enable row level security;  -- service-role only; append-only log
-- Never deleted on phone change or reissue: that is the whole point. Old rows
-- age out only by an explicit retention job (not part of this migration).

-- 5c) ATOMIC quota reservation. The count-then-insert pattern RACES: two
--     concurrent requests both see count < limit and both insert, overshooting
--     the cap. This function closes that window by serializing per key with a
--     TRANSACTION-SCOPED advisory lock, then re-counting INSIDE the lock, then
--     inserting — so the count cannot change between check and insert. It guards
--     BOTH caps at once (per-worker AND per-destination); the two advisory locks
--     are taken in a fixed (sorted) order to prevent deadlock between callers
--     that share one key but differ on the other. Fail-closed: if either cap is
--     already met, it inserts nothing and returns false.
--
--     ⚠ ROLLOUT-BLOCKED with the rest of this migration: verified on local
--     PostgreSQL with concurrent sessions (scratch DB), but the whole feature
--     stays quarantined until the full role/concurrency suite passes in the
--     environment it will actually run in. Advisory locks are DB-wide by key, so
--     the key derivation (worker+kind, dest+kind) must stay collision-resistant.
create or replace function public.quota_reserve_atomic(
  p_worker uuid, p_e164 text, p_kind text,
  p_worker_limit int, p_dest_limit int, p_window interval
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  wc int; dc int;
  k_worker bigint := hashtextextended(p_worker::text || '|' || p_kind, 0);
  k_dest   bigint := hashtextextended('dest|' || coalesce(p_e164,'') || '|' || p_kind, 0);
  lo bigint; hi bigint;
begin
  if k_worker <= k_dest then lo := k_worker; hi := k_dest;
  else lo := k_dest; hi := k_worker; end if;
  perform pg_advisory_xact_lock(lo);
  if hi <> lo then perform pg_advisory_xact_lock(hi); end if;

  select count(*) into wc from public.verify_attempts
    where worker_id = p_worker and kind = p_kind and created_at > now() - p_window;
  select count(*) into dc from public.verify_attempts
    where e164 = p_e164 and kind = p_kind and created_at > now() - p_window;

  if wc >= p_worker_limit or dc >= p_dest_limit then
    return false;  -- fail-closed on either cap
  end if;
  insert into public.verify_attempts (worker_id, e164, kind) values (p_worker, p_e164, p_kind);
  return true;
end $$;

revoke all on function public.quota_reserve_atomic(uuid,text,text,int,int,interval) from public;
revoke all on function public.quota_reserve_atomic(uuid,text,text,int,int,interval) from anon;
revoke all on function public.quota_reserve_atomic(uuid,text,text,int,int,interval) from authenticated;
-- The verification edge function calls this AS service_role; it must have execute.
grant execute on function public.quota_reserve_atomic(uuid,text,text,int,int,interval) to service_role;

-- 6) file_job_tx (atomic filing + outbox enqueue) is NOT defined here on
--    purpose. It is parked, BLOCKED, at migrations/_blocked/20261217000000_
--    file_job_tx.sql.blocked because its transaction is not proven
--    serializable against phantom job_revisions inserts / concurrent rate
--    updates under READ COMMITTED. Restore it only after the serialization
--    protocol is implemented and tested against real PostgreSQL. See
--    docs/superpowers/specs/2026-12-16-job-file-trace.md.

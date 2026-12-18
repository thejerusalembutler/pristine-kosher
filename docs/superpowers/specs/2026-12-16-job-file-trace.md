# job-file — authoritative behavior trace (before file_job_tx)

Traced from `supabase/functions/job-file/index.ts` + `_shared/{auth,pay,money,revisions,finalize}.ts`
on 2026-12-16. `file_job_tx` MUST preserve every item below. Nothing here is changed yet.

## 1. Authentication (genuine — not client-trusted)
- `authWorker(req)` (`_shared/auth.ts`): reads the Bearer token, calls
  `sb.auth.getUser(token)` — real Supabase JWT validation. No user → 401.
- Maps the authenticated `user.id` → a `workers` row via
  `workers.user_id = u.user.id`. No worker row → 403.
- Returns `workerId` = the DB worker id. **The worker identity comes from the
  validated token, NEVER from the request body.** This is the invariant the RPC
  must keep: the SQL function must be given the SERVER-derived workerId, and must
  not accept a client-supplied worker id.

## 2. Request shape & authorization
- Body: `{ booking_id, action: "file"|"undo", form }`. Missing booking_id → 400;
  bad action → 400.
- Load booking by id (service role). Not found → 404.
- **Authorization:** `b.assigned_worker_id !== workerId` → 403. A worker can only
  file/undo their OWN assigned job.

## 3. undo path (unchanged, not part of file_job_tx)
- Sets `filed_at=null, completed=false, completed_at=null`, nulls
  `pay_kitchen/pay_drive/pay_total/rate_kitchen_used/rate_drive_used`.
- Returns `earnedTotal`.
- NOTE for history retention: undo must NOT delete `filing_events` (append-only).

## 4. file path — validations (all must stay)
- If `b.filed_at` already set → idempotent success: returns existing pay +
  `alreadyFiled:true` (no re-file).
- `revs` = job_revisions for the booking, ordered created_at,id.
- `need` = keys of `currentItems(b, revs)` (booked items ± revisions).
- `done` = `form.items_done` as string[]; **reject (missing 'items_done') unless
  every `need` key is in `done`.** (Empty need → passes, e.g. imported jobs.)
- `kitchen_min`: Number; must be finite and **> 0** else missing.
- `drive_min`: blank/null/"" → NaN → missing; else Number ≥ 0.
- `pay_method`: must be in `["zelle","cash","check","unpaid"]` else missing.
- `cash_received`: `amount()` → blank→0, else finite ≥0, else missing.
- Money rule: if method is a real method AND method !== "unpaid":
  `cash + paidSoFar({...b, cash_collected:0}) < jobTotal(b)` → missing cash_received.
- Any missing → 400 `{ missing: [...] }`.

## 5. pay calculation (locked, never recomputed)
- Load worker rates: `hourly_rate ?? 30`, `drive_rate ?? 25`.
- `computePay`: payKitchen = round2(kitchenMin/60 * kitchenRate);
  payDrive = round2(driveMin/60 * driveRate); payTotal = round2(sum). Time only.

## 6. the filing UPDATE (the atomic heart)
`update bookings set completed=true, completed_at=now, filed_at=now,
 payment_method=method, work_minutes=round(kitchenMin), drive_minutes=round(driveMin),
 gas=0, tolls=0, cash_collected=cash, items_done=done,
 worker_notes=slice(form.worker_notes,2000) or null,
 pay_kitchen, pay_drive, pay_total, rate_kitchen_used, rate_drive_used,
 paid_in_full = (total>0 && paidSoFar({...b,cash_collected:cash})>=total)
 WHERE id=booking_id AND filed_at IS NULL`.
- **The `filed_at IS NULL` guard is the race winner:** a double-click's second
  request matches zero rows → treated as alreadyFiled. This must remain.

## 7. side effects (best-effort, background — must NOT block/undo filing)
- If `b.workiz_job_id`:
  - if `cash > 0` → POST workiz-push-payment {event:"offline", amount:cash, method}
  - else → `finalizeIfPaid(booking_id, workiz_job_id)`
- Returns `{ ok, pay, earnedTotal }`.

## TOCTOU: inputs can change between the Edge read and the commit
The edge function reads booking + revisions + worker rates + payments, then
computes pay. Any of those can change before the tx commits. Locking the row
only freezes it AFTER the read, which would lock in a STALE computation. So the
tx must revalidate every mutable input atomically and REJECT when stale; the edge
then re-reads, recomputes (preserving computePay as the only pay-math source),
and retries. We do NOT reimplement pay math in SQL.

Mutable inputs that feed the filing decision, and how each is revalidated inside
the locked tx (reject with reason='stale' on any mismatch):
- `assigned_worker_id` — must equal p_worker_id (authorization).
- `work_scope` — md5 must equal p_scope_hash (scope guard).
- pricing feeding jobTotal: a fingerprint of
  `estimate,discount_type,discount_value,adjustment` must equal p_pricing_fp.
- revisions feeding `need` items AND adjustment: p_revisions_count must equal the
  current count of job_revisions for the booking (a change in revisions ⇒ items
  or pricing changed ⇒ the edge's `need`/total are stale).
- payments feeding paidSoFar/paid_in_full: a fingerprint of
  `deposit_paid,balance_charged,offline_paid` must equal p_payments_fp.
- worker pay rate feeding computePay: a fingerprint of the worker's
  `hourly_rate,drive_rate` must equal p_rate_fp.
If ALL match, the edge's computation was over inputs still current at commit, so
locking is sound. If ANY differ → reason='stale'; the edge re-reads + recomputes
+ retries (bounded retries). This is a reliable version/snapshot predicate, not a
lock over a stale result.

## What file_job_tx ADDS (without changing the above)
- Same single UPDATE, PLUS in the SAME transaction:
  - the scope-hash condition in the WHERE clause (md5(work_scope)=submitted), so
    an office edit between load and file aborts the whole tx (scope_changed).
  - insert an append-only `filing_events` row (immutable; undo keeps it).
  - if the worker's number is verified, insert the `pay_sms_outbox` claim
    (status='claimed') keyed to the new filing_event id.
- All-or-nothing under the booking row lock. Verification re-checked inside tx.

## ⚠ CARRIED-FORWARD GAP: serialization is NOT yet proven — RPC stays UNWIRED
A fingerprint/version predicate checked inside the tx closes the race for
EXISTING rows that the predicate reads, but under PostgreSQL's default
READ COMMITTED isolation it does NOT prevent a PHANTOM: a concurrent writer can
INSERT a new `job_revisions` row (changing `need`/adjustment) or UPDATE a
worker's rate AFTER our checks but BEFORE our COMMIT. `SELECT ... FOR UPDATE` on
the booking row locks only that row — it does not block inserts into other
tables or lock the workers row. So the current design is NOT transactionally
sound against all writers and phantoms.

To make it sound, ONE of these must be established and enforced for EVERY writer
(not just file_job_tx):
  (a) run file_job_tx at SERIALIZABLE isolation and have the edge function retry
      on serialization_failure (40001) — Postgres then detects the phantom/
      write-skew and aborts one tx; OR
  (b) a coordinating lock / version bump that EVERY writer of job_revisions,
      worker rates, and payments for that booking takes under the booking row
      lock (e.g. bump bookings.lock_version in the same tx as any such write),
      so file_job_tx's version predicate truly serializes against them.

Neither can be verified without a live PostgreSQL instance; there is none
locally (verified: no node/deno/psql/docker usable here). Per instruction, until
this is established and tested against real PostgreSQL interleavings, the filing
RPC integration stays DISABLED (file_job_tx exists in the migration but is NOT
called by job-file; job-file keeps its current single-UPDATE behavior). This is
the honest state: the atomic-filing+outbox slice is designed and schema'd but
not wired, because its correctness can't be proven here.

## RPC safety requirements
- The function is called ONLY by the edge function with the service role; it
  takes the server-derived `p_worker_id` and re-asserts `assigned_worker_id =
  p_worker_id` inside the function (defense in depth), never trusting a client id.
- If SECURITY DEFINER is used, set `search_path = ''` (or pg_catalog) and
  schema-qualify every object, to prevent search_path hijacking.
- RLS already denies anon/worker direct access to these tables; the function is
  the only writer and runs server-side.

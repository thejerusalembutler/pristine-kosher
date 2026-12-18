# Worker SMS + Work-Scope Checklist — Design

**Date:** 2026-12-16
**Status:** draft for approval
**Author:** Claude (Opus 4.8), with Noam

## Intent / why

Pristine Kosher is moving operations off Workiz onto its own app. Workers in
the field need to (a) know exactly what a job involves, (b) pull their day's
schedule even with no data connection, (c) learn their pay the moment a job is
filed, and (d) mark off every item — including free-text scope on imported
jobs that carry no structured items. Everything must be safe to run on real
customer phone numbers and real worker pay, so correctness and not-leaking
customer data matter more than speed.

This doc covers four interlocking pieces that share one new primitive —
**proven phone control** — plus a durable outbox for the pay notice.

## The shared primitive: proven phone control

A phone number stored on the `workers` row is typed by an admin. It is **not**
proof the worker controls that handset. An authenticated portal login proves
*who the worker is*; a signed Twilio webhook proves *the text came from Twilio*
— neither proves *the admin-entered number belongs to the worker*. Both SMS
features must target only a number the worker has proven they hold.

> **STATUS: verification is ROLLOUT-BLOCKED.** The flow is designed and the pure
> policy pieces are built+tested locally, but it must NOT be enabled until ALL of
> these are implemented and tested against REAL PostgreSQL (concurrency) and the
> real roles (anon / authenticated-staff / worker / service):
>   1. atomic quota CHECK+RESERVE across per-worker AND per-destination keys
>      (count-then-insert races; see verify-quota.ts);
>   2. the role/grant guard that only `service_role` may set proof, and clients
>      cannot reset the attempt counter / expiry (guard_phone_proof_columns);
>   3. the phone-change invalidation trigger (fail-closed on any raw change);
>   4. challenge completion atomic with the current phone/version so an old code
>      cannot verify after a concurrent edit or change-away-and-back;
>   5. abuse quotas that survive phone edits and reissues (durable verify_attempts
>      log, not the transient per-challenge counter).
> And proving phone CONTROL still needs one real code delivered to the handset — a
> real SMS send held until A2P is live. Until all the above, no customer-detail or
> pay SMS is sent.

**Verification flow (worker-controlled):**
1. Logged-in worker (real identity via `authWorker`) taps "Verify my phone".
2. Server generates a 6-digit code with a **cryptographically secure RNG**
   (`crypto.getRandomValues`, not `Math.random`), and stores a **keyed/protected
   digest** of it — `HMAC-SHA-256(serverSecret, workerId + ":" + e164 + ":" +
   code)` — NOT a bare SHA-256. A bare hash of a 6-digit code has only 10^6
   preimages and is trivially brute-forced from a DB leak; the keyed digest
   binds the code to this worker + this exact number and is useless without the
   server secret. The code is sent to `workers.phone` and never stored in plain.
   Stored alongside: `phone_verify_expires` (short, e.g. 10 min), `phone_verify_tries = 0`.
3. The worker reads it on that physical phone and types it back in the portal.
4. Verify: recompute the keyed digest over (worker, current number, entered
   code) and compare in constant time. All of these are checked **atomically**
   (a single conditional UPDATE, see below):
   - not expired, `phone_verify_tries < MAX` (e.g. 5), digest matches.
   - On a wrong code: atomically increment `phone_verify_tries`; at MAX the
     challenge is locked and must be re-requested (rate-limits brute force).
   - On match: set `phone_verified_at = now()`, `phone_verified_e164 =` the exact
     E.164 proven, and **consume the challenge one-time** by clearing
     `phone_verify_hash/expires/tries` in the SAME update. A replay of the same
     code then matches nothing.
   The atomic UPDATE: `update workers set phone_verified_at=now(), ... where
   id=$worker and phone_verify_hash=$digest and phone_verify_expires>now() and
   phone_verify_tries<MAX returning id` — one row updated = success; zero = fail,
   so attempt-count and consumption cannot race.

**Secret:** the HMAC key is a server-side secret (an edge-function env var). Per
instruction it is NOT created or configured yet; its absence is part of the
blocker below. Code is written to read it but nothing is provisioned.

**Verified-for-sending test (used by ALL customer-detail SMS):**
`phone_verified_at IS NOT NULL AND phone_verified_e164 = e164(workers.phone)`.
If an admin later edits the phone, the two diverge → not verified → fail closed.
This gate applies to every outbound that contains customer details — the
**assignment SMS** (customer name + address), the inbound **JOBS/TODAY** reply,
and (for pay amount) the **pay notice** — not just the schedule reply.

**Honest blocker:** step 2 must deliver a real code to the real handset, which
is a real SMS send. Until we send that (and the A2P 10DLC campaign is live),
the flow cannot be exercised end-to-end, and BOTH SMS features stay off. This
is by design, not a bug.

## Goals
- Workers see work_scope on the linked job and can check each scope line done/not-done.
- Workers can text JOBS/TODAY and get today's schedule (NY time) with details.
- Workers get an SMS of their locked pay once a filing succeeds. We guarantee
  exactly-once *enqueue* (one send is ever attempted per filing event); we do NOT
  promise exactly-once *delivery* — an uncertain provider outcome is reconciled
  by a human, never blindly retried.
- Every send targets only a proven number; otherwise nothing customer/pay-related goes out.

## Non-goals
- Text-to-FILE a job (separate, riskier; analyzed, not built).
- Verifying customer phones.
- Marketing texts.

## Anti-goals (would make this a failure even if it "works")
- Returning one worker's jobs/customers to another number.
- Sending a pay SMS twice, or sending to an unproven number.
- Corrupting the catalog/pricing checklist or legacy filings.
- Treating an unchecked scope item as done, or inventing missing items.

## Constraints
- Deno edge functions; no node/deno/bun locally → tests run in macOS `jsc`
  (JavaScriptCore) on pure helpers, plus Python mirrors; full runtime only verified at deploy.
- Twilio A2P 10DLC campaign in review; no real texts until live.
- `service_date` is a plain YYYY-MM-DD, no tz → "today" computed in America/New_York.
- Keep existing inbound logging (every inbound still logged to `messages`).

## Approaches considered (checklist representation — the one real fork)
- **A. Separate durable `scope_snapshot` (CHOSEN).** New `bookings.scope_snapshot`
  jsonb, frozen at file time, independent of `items_done`. Pricing/catalog logic
  and legacy filings untouched; unchecked = not done; nothing invented.
- **B. Reuse `items_done` with `scope:` prefixes.** Fewer columns but mixes
  free text into the priced catalog keys, risks pricing/filing regressions and
  pollutes legacy rows. Rejected.

For the pay notice, the fork was **check-then-timestamp vs. atomic claim/outbox**.
A timestamp check races and can duplicate on a crash after send. Chosen: an
**atomic claim** on `pay_sms_outbox` (insert keyed by booking_id wins the claim;
a loser's duplicate insert is rejected by the primary key), with an `uncertain`
state that is **never auto-retried** — it waits for human reconciliation against
Twilio's logs, since a blind retry could double-send.

## Data model (migration 20261217000000, additive, NOT applied)
- `workers`: `phone_verified_at`, `phone_verified_e164`, `phone_verify_hash`,
  `phone_verify_expires`, `phone_verify_tries`.
- `bookings`: `scope_snapshot jsonb` (to be added) — a DURABLE record of the
  scope checklist the worker actually submitted: the exact lines shown and which
  were checked, captured at file time. Separate from `items_done`. Later edits
  to `work_scope`, or duplicate lines, cannot misassociate completed items,
  because completion is tied to the snapshot, not to the current `work_scope`.
  Shape: `{ "lines": [{ "text": "...", "done": true }, ...], "scope_hash": "...",
  "submitted_at": "..." }`. Pre-file (live editing in the portal) ticks are held
  per-line in page state and only frozen into the snapshot on file.
- `pay_sms_outbox`: `booking_id` PK, `worker_id`, `to_e164`, `amount`,
  `filed_at` (ties the notice to one filing), `status`
  (claimed/sent/failed/uncertain), `twilio_sid`, `attempts`, `last_error`.

## The four features

### F1 — Inbound JOBS/TODAY (fail-closed)
In `sms-incoming`:
1. Verify the Twilio signature over the exact URL + POSTed params; **missing or
   invalid → 403, no body** (fail closed). Preserve existing behavior for all
   other messages (log + empty TwiML).
2. Still log every inbound to `messages` (unchanged).
3. If body is exactly JOBS/TODAY: normalize `From`, look up `workers` by phone.
   - unknown number, or >1 match (ambiguous) → **no job data**; neutral reply.
   - number not *verified* (per the test above) → **no customer/job details**;
     reply telling them to verify in the portal.
   - verified → return today's (NY-time) jobs for that worker only: time,
     customer, address, booked items + work_scope. XML-escaped, chunked.
4. Rate-limit: if this phone already got N schedule replies in the last minute
   (counted from `messages`), reply "one moment" and don't re-query. Idempotent
   under Twilio retries (same inbound SID → don't double-handle).

### F2 — Pay SMS on filing (exactly-once ENQUEUE, verified-only)

> **STATUS: BLOCKED / NOT ACTIVE.** Everything in F2 describes the DESIGN. The
> `file_job_tx` RPC it relies on is parked at
> `supabase/migrations/_blocked/20261217000000_file_job_tx.sql.blocked` and is
> NOT in the migration chain, because its transaction is not proven serializable
> against phantom `job_revisions` inserts / concurrent rate updates under READ
> COMMITTED (see the job-file trace's CARRIED-FORWARD GAP). Until that is fixed
> and tested on real PostgreSQL, the LIVE filing path is job-file's existing
> single-UPDATE, which does NOT write `filing_events` or `pay_sms_outbox` and
> sends NO pay SMS. Phrases below like "in one transaction" are the GOAL, not a
> present fact.

**Immutable filing event.** Each successful file writes a row to a new
`filing_events` table (append-only): `id uuid pk`, `booking_id`, `worker_id`,
`filed_at`, `pay_total`, `to_e164_at_filing`, `created_at`. An undo does NOT
delete it; a refile appends a NEW event. History is retained; the outbox and the
notice are keyed to `filing_events.id`, not to the mutable booking row.

**Atomic filing + enqueue in ONE transaction.** The booking update that flips
`filed_at` and the insert of the filing_event + the outbox claim happen in a
single DB transaction (a Postgres function `file_job_tx(...)` called by the edge
function, so it is one round-trip and one commit). Either all three land or none
do. This removes the window where a job is filed but no outbox row exists.
- Verification is re-checked **inside** the transaction as of now; if not
  verified, the filing still commits but **no outbox row** is enqueued (filing
  must never depend on notification).
- The outbox PK is `filing_events.id` (one claim per filing event). A concurrent
  `job-file` retry re-runs the tx; the booking's `filed_at is null` guard already
  makes only the first retry win the file, so only one event + claim is created.

**State machine (the key correctness point).** A `claimed` row is the ONLY state
that proves no send has happened — it was written in the filing tx and nothing
has touched it since. Everything else must assume a POST may have reached Twilio.
States: `claimed → sending → (sent | failed | uncertain)`.

**Atomic exclusive lease + FENCING + durable pre-POST marker.** Before ANY Twilio
POST, a sender wins an atomic lease AND takes a monotonic fence token, and
durably records that an attempt is starting:
```
update pay_sms_outbox
   set status='sending', attempts=attempts+1, lease_owner=$id,
       lease_fence=lease_fence+1, lease_expires=now()+interval '2 min',
       updated_at=now()
 where filing_event_id=$fe
   and (status='claimed' or (status='sending' and lease_expires<now()))
 returning lease_fence;   -- the fence THIS sender now holds
```
- One row updated → this sender owns the lease at the returned `lease_fence`,
  and the row is durably `sending` BEFORE the POST. Zero rows → a live lease is
  held elsewhere; skip.
- **Fencing (and its hard limit)**: every later write by this sender is
  conditioned on `lease_owner=$id AND lease_fence=$myFence`. A sender whose lease
  expired and was taken over (fence bumped) can revive and try to write `sent`,
  but its `lease_fence` is stale → its UPDATE matches zero rows and is a no-op.
  Fencing thus prevents a stale sender from corrupting the row's STATE.
  **It does NOT, and cannot, physically stop a paused process from issuing the
  Twilio POST** after its last lease check: a process frozen between the
  lease-check and the HTTP call can resume minutes later and still hit Twilio.
  Fencing fences *writes to our database*, not *outbound HTTP already in flight*.
  We therefore never rely on fencing to prevent a duplicate SEND — only to keep
  our state consistent.
- Only AFTER the lease commits does the sender POST. So a crash after the POST
  but before saving the response still leaves the row in `sending`, never
  `claimed` — we never mistake "maybe sent" for "definitely not sent".

**Recovery rules (automatic recovery is pre-send ONLY).** Automatic takeover for
another POST happens for `claimed` and NOTHING else.
- `status='claimed'`: definitely pre-send (no lease was ever taken, no POST was
  reached). Safe to attempt automatically — take the lease, then POST.
- `status='sending'` with a LIVE lease: a sender holds it. Leave it alone — and
  note the original sender may still be paused mid-POST regardless.
- `status='sending'` with an EXPIRED (stale) lease: a sender reached at or past
  the POST and did not finish. We do NOT know if Twilio accepted it, AND the
  original process could still be paused and resume the POST. **Transition it to
  `uncertain`. NEVER auto-take it over for another POST.**
- `status='uncertain'`: **never auto-resent.** Human reconciliation only.
- `sent` / `failed`: terminal, done.

**Send step (downstream, never blocks or undoes filing).**
1. Win the lease (above). **Re-check verification now**: number still verified
   and still equals `to_e164`; if not → `status='failed'`, no POST.
2. POST to Twilio. Confirmed accept → `status='sent'`, store `twilio_sid`.
   Definitive 4xx reject (we have a response saying it did NOT send) →
   `status='failed'`. Timeout / connection error / any unknown outcome →
   `status='uncertain'`.
3. **`uncertain` is terminal until a HUMAN reconciles** against Twilio's message
   logs, and is NEVER auto-retried (the send may have gone out).

**Reconciliation caveat (do not over-promise).** Reconciliation means a person
(or a tool) looks at Twilio's own message log for that worker/number/time and
decides sent-vs-resend. We must NOT assume Twilio supports a *client-set*
idempotency key that we can later query by — that is unverified. Lookup is by
Twilio's own fields (To, From, body, timestamp, and any `twilio_sid` we did
manage to save). Crucially, **a manual resend must account for the original
sender possibly still resuming** its POST (fencing cannot stop in-flight HTTP):
reconciliation is risk-managed judgment, not a guarantee of no duplicate. The
safest manual action is often to CONFIRM delivery in Twilio's log and NOT resend
unless the log clearly shows nothing went out and enough time has passed that a
paused sender is implausible. If a safe client idempotency mechanism is later
confirmed with Twilio, this can tighten; until then it stays human judgment.

**We do not promise exactly-once delivery** — only exactly-once *enqueue* per
filing event, and no blind resend past an uncertain outcome.

### F3 — Portal shows + checks work_scope (durable snapshot)

> **STATUS: build locally, ROLLOUT BLOCKED.** The portal UI (showing work_scope
> + checkable scope lines) can be WRITTEN now, but it must NOT be rolled out
> until the race-safe stale-scope check exists and is tested. That check (the
> atomic scope-hash guard at file time, point 4) lives in the blocked
> `file_job_tx`. Without it, the live single-UPDATE path can persist a
> `scope_snapshot` that records completion against a scope the office edited
> concurrently — i.e. it can mislabel which items were done. So: implement the
> UI + durable snapshot locally, keep it behind the same block as F2, and ship
> only after the PostgreSQL serialization work lands and is tested. Do not call
> the scope checklist ready to ship before then.

In `worker.html`:
1. Load `work_scope` and `scope_snapshot` (add to the `select=*` — already `*`,
   so they arrive once columns exist).
2. Parse `work_scope` into lines (one item per line); render a second checklist
   "Job scope" below the catalog checklist, each line a checkbox. While filling,
   ticks live in page state keyed by line index + text.
3. Filing: FREEZE the exact lines shown + their checked state into
   `scope_snapshot` (durable). Completion is defined by the snapshot, not by the
   current `work_scope`, so a later office edit or duplicate lines cannot move or
   mislabel a completed item. Scope ticks do NOT enter `items_done` and do NOT
   affect pricing. Unchecked scope line = not done (never auto-done).
4. Concurrent office edit — checked ATOMICALLY in the filing tx. The worker
   submits the exact scope version they saw (`scope_hash` = hash of that
   `work_scope` text). The check is NOT a separate read-then-write — it is a
   CONDITION on the same `file_job_tx` update that locks/flips the booking row:
   `... where id=$booking and filed_at is null and
   md5(coalesce(work_scope,'')) = $submitted_scope_hash`. If the office edited
   `work_scope` after the worker loaded it, the hash no longer matches, the
   conditional update touches zero rows, and the whole transaction files nothing
   and returns a `scope_changed` result. An office edit therefore cannot slip
   between the check and the commit — they are one statement under the row lock.
   On `scope_changed` the portal re-reads the current scope, shows "the office
   changed this job's scope — please re-check", and the worker confirms the new
   lines before retrying. Old ticks are never auto-carried onto changed lines.
5. For scope-only/imported jobs the catalog checklist is empty (as today); the
   scope checklist carries the work. Legacy filings (no work_scope / no snapshot)
   render exactly as now — a job with neither shows no scope checklist.

### F4 — Daily-jobs outbound reuse
Factor the schedule-building query/format used by `dispatch` and F1 into one
shared helper so outbound (office) and inbound (worker) can't drift.

## What's left to the builder
- Exact reply copy for unverified / unknown / rate-limited cases.
- The `scope_snapshot` line-matching scheme (index + text, validated against the
  scope the worker actually saw) implementation detail.
- `job-file` background send wiring (reuse existing `background()` + `waitUntil`).

## Testing (no real texts)
- `jsc` + Python mirrors for all pure helpers (done for sms-util; to do for
  scope parsing, verified-test, outbox claim logic modeled as a pure function).
- Concurrency: model two simultaneous claims → exactly one proceeds.
- Ambiguous/unknown/unverified inbound → no customer data (asserted on output).
- DST/timezone boundary for "today" (done).
- Regression: legacy job (no work_scope) still files; pricing unchanged.
- Full Deno runtime, real signature with a real token, and real delivery remain
  verifiable only at deploy — stated as a limitation.

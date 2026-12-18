# Phone-control verification + tryable test-worker SMS — design

**Status:** design approved in conversation 2026-12-16. Implementation pending.

## Intent / why
A phone number stored on a worker row (typed by an admin) is NOT proof the worker
controls it. Before the app sends any SMS containing customer details or pay
(assignment, JOBS/TODAY reply, pay notice), the worker must prove control of the
*exact* number stored. This slice builds that proof flow end-to-end and, as a
first tryable milestone, lets ONE test worker (Noam's personal number) verify and
receive a real assignment text for a synthetic job — while every other worker's
assignment SMS stays off.

## Goals
- A logged-in worker can verify their own number: request a 6-digit code (Twilio
  SMS), enter it, and have `phone_verified_at` + `phone_verified_e164` set.
- The assignment SMS actually sends to that verified, allowlisted test worker.
- Reach a tryable loop: verify my number → assign myself a synthetic job → get
  the job-details text.

## Non-goals (this slice)
- JOBS/TODAY inbound replies (stays off), pay SMS (stays off), scope checklist.
- Verifying real workers / production rollout to the whole team.
- The atomic filing RPC (remains quarantined).

## Anti-goals (failure even if it "works")
- Any automated text sent during the build. Nothing sends until I explicitly act
  as the test worker, by hand, after deploy.
- An assignment text reaching any worker other than the allowlisted test worker.
- Storing the raw code anywhere; a brute-forceable digest; a code that survives a
  phone change; a reset path that clears the lockout counter.

## Constraints
- Reuse the EXISTING tested DB layer (quarantined migration): keyed HMAC digest,
  expiry, attempt lockout, atomic one-time consumption, durable quotas
  (`quota_reserve_atomic`), fail-closed role guard, phone-change invalidation.
- Twilio already configured (same number used for send-sms).
- A new secret `PHONE_VERIFY_SECRET` (HMAC key) must be provisioned — Noam approves
  before it is set; the build does not fabricate or commit it.
- House rules: small steps, nothing deployed/sent without asking.

## Approaches considered
1. **Verify via Twilio SMS code, enforced server-side in a new edge function,
   gated additionally by an allowlist.** (CHOSEN.) Matches the original ask
   (self-service), reuses the tested DB layer, and the allowlist guarantees only
   the test worker can receive an assignment text regardless of who else verifies.
2. Admin-reads-code-to-worker. Rejected for this slice: Noam chose the real
   Twilio self-service flow; also doesn't exercise the real delivery path.
3. Verify by having the worker TEXT a code IN to the Twilio number (inbound).
   Rejected: depends on the inbound handler (parked) + its own signature/verify
   work; more moving parts than needed to reach the tryable milestone.

## How it works (the decided design)

### DB (un-quarantine + apply, with review)
Move `_blocked/20261217000000_worker_phone_verification.sql.blocked` back into the
active chain as a dated migration. It adds the proof/challenge columns, the
invalidation trigger, the fail-closed guard trigger, `verify_attempts` +
`quota_reserve_atomic`, and the (still-unused-by-live-path) `filing_events` /
`pay_sms_outbox` tables. The `file_job_tx` migration STAYS quarantined (pay/filing
RPC not part of this slice). Reviewed SQL + dry-run before push.

### New edge function `verify-phone` (service role; two actions)
- `action:"issue"` — authenticated worker requests a code for THEIR OWN number.
  - Derive worker from the JWT (never client-supplied id), same as job-file.
  - `quota_reserve_atomic(worker, e164, 'issue', PER_WORKER, PER_DEST, window)` —
    fail closed if over either cap.
  - Generate 6 random digits (crypto RNG). Compute
    `HMAC_SHA256(PHONE_VERIFY_SECRET, worker_id || '|' || e164 || '|' || code)`.
  - Store digest + expiry (e.g. 10 min) + reset tries, via service role.
  - Twilio-send the code to that number ONLY. (This is the one real SMS; it goes
    to the number being proven, which is the point.)
- `action:"check"` — worker submits a code.
  - `quota_reserve_atomic(..., 'check', ...)` fail closed.
  - Recompute the digest from the submitted code; constant-time compare to stored.
  - Enforce expiry and the tries/lockout counter atomically (one-time consumption:
    on success clear the challenge and set `phone_verified_at` +
    `phone_verified_e164 = current e164`; on failure bump tries).
  - Never reveal whether the number or the code was the mismatch beyond
    "incorrect or expired".

### Worker portal UI (worker.html)
A "Verify your phone" card: shows the stored number, **Send code** button → calls
issue; a code input + **Verify** → calls check; success state shows "Verified ✓".
Reads current verified state from the worker row (select=* already returns it).
No customer data involved; purely the worker's own number.

### Assignment SMS allowlist (send-sms)
Add `ASSIGN_SMS_ALLOWLIST` = a small set of worker IDs (just the test worker).
The `assigned` action sends ONLY if the worker is BOTH verified (existing gate) AND
in the allowlist. Everyone else: no send (fail closed), same shape as today. This
is the "off for everyone else" guarantee, independent of who verifies.

### Secret
`PHONE_VERIFY_SECRET` set as a Supabase edge-function secret. Noam approves the
value/þprovisioning step explicitly; until then `verify-phone` fails closed
(issue returns an error, no digest stored, no SMS).

## Build / deploy order (each step gated; nothing auto-sends)
1. Un-quarantine migration → review SQL + dry-run → push to prod DB.
2. Write `verify-phone` function + the allowlist change to send-sms; local
   type/transpile checks; keep `verify-phone` undeployed.
3. Worker-portal UI (read-only until function deployed).
4. Provision `PHONE_VERIFY_SECRET` (Noam).
5. Deploy `verify-phone` + send-sms. Deploy worker.html via main/Vercel.
6. Add Noam's test worker id to the allowlist.
7. Noam verifies his number (first real SMS, by his own action), assigns a
   synthetic job to the test worker, receives the job text.

## Rollback
- Allowlist empty → no assignment texts to anyone.
- `verify-phone` can be un-deployed; the gate then just never sees a verified
  number and sends nothing.
- Migration is additive; proof columns unused by any other path.

## Left to the builder
- Exact quota limits/window and code TTL (sensible defaults; Noam can tune).
- Where the verify card sits in worker.html layout.
- The allowlist's storage (inline const for one test worker now).

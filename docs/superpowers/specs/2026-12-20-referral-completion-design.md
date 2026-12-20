# Referral Program Completion — Design

**Date:** 2026-12-20
**Status:** Approved by owner (Noam)

## The problem (from systematic diagnosis)

The referral feature was built front-end-first and never finished server-side:

- ✅ Works: customer creates a code (thank-you screen), new customer enters a
  code at checkout (validated), the use is recorded as 'pending'.
- ❌ Broken: the booking page SHOWS "−$10 if approved" but `total()` never
  subtracts it — the discount is never actually applied to the charge.
- ❌ Missing: there is NO admin approval UI. Pending referral_uses sit in the DB
  forever with no way to approve/reject.
- ❌ Missing: the referrer's $20 credit is never tracked or applied anywhere.

Root cause: the back half (apply discount + admin approval) was never built.

## Goals

1. Approving a referral ACTUALLY reduces the friend's balance by $10 — using the
   booking's EXISTING discount machinery (`discount_type='amount'`,
   `discount_value=10`), which `jobTotal()`/`owedOf()` already honor.
2. An admin "Referrals" view lists pending referral_uses with Approve / Reject.
   - Approve → set friend's booking discount, mark the use 'approved' (approved_at).
   - Reject → mark 'rejected'; no discount.
3. Track the referrer's $20 credit (recorded on approval) so Noam can see who's
   owed credit. Applying that credit to a future booking is surfaced, but the
   actual application stays manual for now (don't auto-touch a future booking).
4. Keep the customer-facing promise honest: the booking page already says
   "pending verification / if approved" — which becomes TRUE once approval works.

## Non-goals / anti-goals

- No automatic discount at checkout without approval (owner chose approval-gated;
  prevents abuse of "new customers only").
- Don't auto-apply the referrer's $20 to a random future booking — surface it;
  Noam applies it when they next book.
- Don't change deposit handling ($100 stays). Discount hits the BALANCE.
- Don't rebuild the discount system — reuse discount_type/discount_value.
- Don't touch the money/payments flow beyond setting the discount field.
- The orphan referral-preview.html stays out of scope (not linked; leave it).

## Constraints

- referral_uses + referral_codes tables already exist (migration
  20261129000000). referral_uses has status, friend_discount, referrer_credit,
  approved_at, referrer_credited_booking.
- Jobs: `jobTotal()` applies discount_type/discount_value; `owedOf()` derives
  balance. Setting discount on the friend's booking id is all that's needed.
- Referral server logic lives in the `referral` edge function (service role).
  Admin writes go through functions, like the leads feature.
- The booking referenced by referral_uses.booking_id is the FRIEND's booking.

## Approach (chosen)

1. **Edge function `referral`:** add `approve` and `reject` actions.
   - approve: load the use (must be pending); set the friend booking's
     discount_type='amount', discount_value = friend_discount (bounded, only if
     it doesn't already have a bigger manual discount — don't stomp); set
     use.status='approved', approved_at=now(). Return ok.
   - reject: set status='rejected'. Return ok.
   - Guard: only act on pending uses; idempotent.
2. **Admin "Referrals" view:** load pending (and recent) referral_uses; show
   code, friend name/booking, $10 friend / $20 referrer, Approve/Reject buttons;
   a section listing referrers owed credit (approved uses, credit not yet applied).
3. **(Optional, small) Booking page copy:** leave as-is — it already says
   "pending"/"if approved", which is now accurate. No change needed.

Rejected: applying the discount instantly at checkout (owner said approval-gated).
Rejected: a brand-new discount column (the existing one already works).

## What's left to the builder

- Where exactly the Referrals view lives in admin (own tab vs under an existing
  one) — match current admin patterns; a tab is fine.
- Exactly how "referrer owed $20" is displayed (a simple list is enough).
- Whether to show approved/rejected history or only pending (default: pending +
  a small recent list).

## Review focus

- Approve must actually set the friend booking's discount so owedOf() drops $10.
- Approve must be idempotent (double-click doesn't double-discount).
- Approve must not overwrite a larger existing manual discount on that booking.
- Reject applies no discount.
- A use with a missing/invalid booking_id must fail gracefully, not crash.
- Only staff can approve (function uses service role; admin calls it with staff
  token; no anon path to approve).

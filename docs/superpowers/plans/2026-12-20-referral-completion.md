# Referral Completion Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans (inline/native).

**Goal:** Make the referral $10 discount actually apply (on admin approval) and add an admin Referrals view with Approve/Reject + referrer $20-credit tracking.

**Architecture:** Add `approve`/`reject` actions to the existing `referral` edge function (service-role). Approve sets the friend booking's existing discount fields. Admin gets a Referrals tab reading referral_uses and calling the function.

**Spec:** docs/superpowers/specs/2026-12-20-referral-completion-design.md

## Global Constraints

- Reuse the booking discount machinery: discount_type='amount', discount_value — jobTotal()/owedOf() already honor it. Do NOT add a new discount column.
- Deposit ($100) unchanged; discount reduces the BALANCE.
- Approve idempotent; never double-discount; never overwrite a LARGER existing discount.
- Only staff approve (function = service role; admin calls with staff token; no anon approve path).
- Touch nothing in the payment/charge flow beyond setting the discount field.

## Review Focus

- Approve sets friend booking discount so owedOf() drops by $10.
- Double approve = one discount (status gate + idempotency).
- Existing larger manual discount on that booking is preserved, not stomped.
- Reject applies no discount, status becomes 'rejected'.
- Missing/invalid booking_id → graceful error, no crash.

---

### Task 1: approve/reject actions in the referral function

**Files:**
- Modify: `supabase/functions/referral/index.ts`

**Interfaces:**
- Consumes: POST { action:'approve'|'reject', use_id }.
- Produces: { ok:true } / { ok:false, error }.

**Steps:**
- [ ] Add `approve`: load referral_uses by id; if not found → 404; if status!=='pending' → return ok:true (idempotent, already handled). Load the friend booking by booking_id; if missing → ok:false 'booking not found'. Compute existing discount amount (if discount_type==='amount' ? discount_value : 0). Only set discount_type='amount', discount_value=friend_discount when friend_discount > existing amount (don't shrink a bigger manual discount). Update booking. Set use status='approved', approved_at=now(). Return ok.
- [ ] Add `reject`: set use status='rejected'. Return ok.
- [ ] Deploy: `supabase functions deploy referral --no-verify-jwt` (match current deploy flags — verify current flags first; the booking page already calls create/validate/record from anon, so it's no-verify-jwt).
- [ ] Verify (curl): approve a seeded pending use → ok + booking discount set; approve again → ok, still one discount; reject another → status rejected, no discount; approve with bad booking_id → graceful ok:false.
- [ ] Commit.

### Task 2: admin Referrals tab

**Files:**
- Modify: `admin.html`

**Interfaces:**
- Consumes: referral_uses + referral_codes via staff REST; referral function for approve/reject. Reuse $, H, esc, money/d0.

**Steps:**
- [ ] Add a "Referrals" tab button + badge (count of pending) to #tabs, like the Leads tab.
- [ ] Load referral_uses (pending + recent approved) and referral_codes in loadAll (or a lazy loader on tab open). Store globals.
- [ ] renderReferrals(): a "Pending approval" list — each row: code, friend name + booking (link/number if resolvable), "$10 friend / $20 referrer", Approve + Reject buttons. A "Referrers owed credit" list — approved uses grouped by code/owner showing total $20s earned and not yet applied (referrer_credited_booking is null). Buttons call the function then reload.
- [ ] Badge = count of pending uses.
- [ ] Verify: tab shows pending; Approve moves it out + the friend's job balance drops $10 (check in Jobs/Collect view); Reject removes it; badge updates.
- [ ] Commit.

### Task 3: Review

- [ ] Confirm money math: a referred booking's owed balance is exactly $10 lower after approval; deposit unchanged.
- [ ] Confirm idempotency + no-stomp + reject-no-discount + bad-booking handling.
- [ ] Report to owner with how-to-test; await push approval (real money — owner confirms before live).

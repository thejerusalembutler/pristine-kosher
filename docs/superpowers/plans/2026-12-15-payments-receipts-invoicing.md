# Payments log, auto-receipts, invoicing & refunds — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Log every payment/refund as its own event, auto-send branded receipts on every payment and refund, email a branded invoice on request, support a secondary customer email, link bookings to customers, and show payment history on the customer page.

**Architecture:** Additive. A new private `payments` table records each money event; booking total columns stay the source of truth for "owed". One send-email action (`payment_recorded`) is the single receipt sender, called from every write path (Stripe setup, Stripe webhook, in-app balance charge, manual record). A new `stripe-refund` edge function reverses only real Stripe charges. The static `admin.html` gains record/refund/invoice/resend controls and a payment-history block. Verified with Python mirror tests of pure logic (no JS/Deno runtime on the machine) plus `deno check` for type-safety of edge functions.

**Tech Stack:** Supabase Postgres + RLS, Supabase Deno edge functions, Stripe REST, Resend, static HTML/JS admin.

**Spec:** docs/superpowers/specs/2026-12-15-payments-receipts-invoicing-design.md

## Global Constraints

- Money is never invented client-side for a receipt; the receipt amount is the amount actually recorded, and balance is computed server-side from booking totals.
- The `payments` table is staff-only (RLS: `not public.is_worker()`); workers never read or write it.
- A refund that reverses real money happens ONLY when the source payment is a genuine Stripe charge (`is_stripe = true` with a stored `stripe_payment_intent`). "Card charged elsewhere", Zelle, cash, check are logged-only refunds — Stripe is never called for them.
- A refund is logged ONLY after Stripe confirms success; a failed Stripe refund logs nothing.
- Exactly one deposit `payments` row per booking, enforced by a DB partial unique index — Stripe retries must never double-log or double-receipt.
- No new Stripe invoice object is created; the invoice email links back to the existing deposit/pay flow (`deposit_link`). This preserves the "no new charge mechanism" non-goal.
- No new secrets. Reuse `RESEND_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`.
- Business footer on receipts/invoices: Pristine Kosher + logo, 845-756-7437, info@pristinekosher.com, 907 Plainview Ave, Far Rockaway, NY 11691.
- Deploy per existing workflow: functions via `supabase functions deploy <name> --project-ref qkgdobpazyoxesyiznus`; admin via PR → merge → Vercel. Never commit/push/merge without Noam's OK.

## Review Focus

Input classes/failure modes the spec implies that need deliberate test attention:

1. **Stripe webhook retry** fires `checkout.session.completed` twice for one deposit → the unique index must make the 2nd insert a no-op and NOT send a 2nd receipt. (Task 2 tests the index; Task 5 tests the webhook handles a duplicate gracefully.)
2. **Refund larger than refundable** (amount already partly refunded, or amount > paid) → both UI and `stripe-refund` must reject before calling Stripe. (Task 6 tests the guard.)
3. **Refund attempted on a non-Stripe payment** (`is_stripe=false`, e.g. "card charged elsewhere") → `stripe-refund` must refuse to call Stripe and the UI must not offer "refund to card". (Task 6 + Task 8.)
4. **Receipt/invoice to a booking with no email** → must return a clear error, not silently "succeed". (Task 3 tests the no-email branch.)
5. **Backfill ambiguous match** (two customers share a phone, or none match) → `customer_id` left null, counted as ambiguous/unmatched, never guessed. (Task 1 tests the matcher.)

---

## File Structure

- `supabase/migrations/20261215000000_payments_log.sql` — NEW: `payments` table, indexes, RLS, new booking/customer columns, backfill of `bookings.customer_id`.
- `supabase/functions/send-email/index.ts` — MODIFY: add `payment_recorded` action (payment + refund receipt) and `invoice` action; add business address to `shell()` footer.
- `supabase/functions/stripe-webhook/index.ts` — MODIFY: store `deposit_payment_intent`, insert deposit `payments` row (idempotent), call `payment_recorded`.
- `supabase/functions/stripe-pay/index.ts` — MODIFY: in `setup` store `deposit_payment_intent` + insert deposit payments row + receipt; in `charge_balance` insert balance payments row (`is_stripe=true`) + receipt.
- `supabase/functions/stripe-refund/index.ts` — NEW: staff-only; reverses a real Stripe charge, logs refund row, sends refund receipt.
- `admin.html` — MODIFY: `recordPayment` helper (logs row + receipt), refund control, "Email invoice" button, resend button, customer-page payment-history block, secondary-email fields.
- `scratchpad` Python tests — logic mirrors for refundable math, backfill match rule, totals math.

---

### Task 1: Database migration — payments table, columns, backfill

**Files:**
- Create: `supabase/migrations/20261215000000_payments_log.sql`
- Test: `scratchpad/test_backfill_match.py` (mirror of the phone/email match rule)

**Interfaces:**
- Produces: table `payments(id, booking_id, customer_id, kind, amount, method, is_stripe, stripe_payment_intent, stripe_refund_id, note, created_at, receipt_sent_at)`; partial unique index `payments_one_deposit on payments(booking_id) where method='deposit'`; columns `bookings.customer_id`, `bookings.deposit_payment_intent`, `bookings.secondary_email`, `customers.secondary_email`.

- [ ] **Step 1: Write the failing test** for the backfill match rule (pure logic, reused by the SQL's intent).

```python
# normalize(phone) -> last 10 digits; match_customer(booking, customers) ->
#   returns a single customer id, or None when zero or >1 candidates match.
def test_single_phone_match_returns_id():
    cs=[{"id":"c1","phone":"(845) 756-7437","email":"a@x.com"}]
    assert match_customer({"phone":"18457567437","email":""}, cs)=="c1"
def test_ambiguous_phone_returns_none():
    cs=[{"id":"c1","phone":"8457567437"},{"id":"c2","phone":"845-756-7437"}]
    assert match_customer({"phone":"8457567437","email":""}, cs) is None
def test_email_fallback_when_no_phone():
    cs=[{"id":"c1","phone":"","email":"A@X.com"}]
    assert match_customer({"phone":"","email":"a@x.com"}, cs)=="c1"
def test_no_match_returns_none():
    assert match_customer({"phone":"5550000","email":"z@z.com"}, []) is None
```

- [ ] **Step 2: Run the test to verify it fails** — `python3 scratchpad/test_backfill_match.py` → FAIL (match_customer undefined).

- [ ] **Step 3: Implement `match_customer` + `normalize`** in the test file (last-10-digits phone, case-insensitive email, phone first then email, single candidate only), so the SQL backfill can mirror this exact rule.

- [ ] **Step 4: Run the test to verify it passes** — `python3 scratchpad/test_backfill_match.py` → all pass.

- [ ] **Step 5: Write the migration SQL** `20261215000000_payments_log.sql`:
  - `create table if not exists payments (...)` exactly per spec §1, with `check (amount <> 0)`.
  - `create unique index if not exists payments_one_deposit on payments(booking_id) where method='deposit';`
  - index `payments_booking_idx on payments(booking_id)`, `payments_customer_idx on payments(customer_id)`.
  - `alter table payments enable row level security;` + staff select/insert/update policies (`not public.is_worker()`).
  - `alter table bookings add column if not exists customer_id uuid references customers(id) on delete set null;`
  - `alter table bookings add column if not exists deposit_payment_intent text;`
  - `alter table bookings add column if not exists secondary_email text;`
  - `alter table customers add column if not exists secondary_email text;`
  - Backfill `bookings.customer_id`: an idempotent `update bookings b set customer_id = c.id` where exactly one `customers c` matches on last-10-digits phone (fall back to lower(email)); skip ambiguous (use a correlated subquery that only sets when the candidate count = 1). Wrap so re-running is safe (only updates rows where `customer_id is null`).

- [ ] **Step 6: Verify the SQL parses** — `supabase db lint` if available, else a careful read; confirm no syntax error and the `where count=1` guard is present.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261215000000_payments_log.sql scratchpad/test_backfill_match.py
git commit -m "feat(payments): add payments log table, booking↔customer link, backfill"
```

---

### Task 2: Apply migration & confirm the deposit-uniqueness guard

**Files:**
- Modify: (none — runs the Task 1 migration against the project)
- Test: `scratchpad/test_deposit_idempotent.py` (mirror: 2nd deposit insert for same booking is rejected)

**Interfaces:**
- Consumes: the `payments` table + `payments_one_deposit` index from Task 1.
- Produces: the live schema; a confirmed "second deposit insert fails" behavior that Task 5 relies on.

- [ ] **Step 1: Write the mirror test** asserting the rule the DB enforces:

```python
# simulate: inserting two rows with method='deposit' and the same booking_id.
# The unique index means the set of deposit rows per booking has size <= 1.
def test_second_deposit_is_rejected():
    inserted=[]
    def insert(row):
        if row["method"]=="deposit" and any(r["booking_id"]==row["booking_id"] and r["method"]=="deposit" for r in inserted):
            return {"ok":False,"error":"duplicate"}
        inserted.append(row); return {"ok":True}
    assert insert({"booking_id":"b1","method":"deposit"})["ok"] is True
    assert insert({"booking_id":"b1","method":"deposit"})["ok"] is False
```

- [ ] **Step 2: Run to verify it fails** — `python3 scratchpad/test_deposit_idempotent.py` → FAIL.

- [ ] **Step 3: Implement the `insert` mirror** in the test file so it models the index behavior.

- [ ] **Step 4: Run to verify it passes.**

- [ ] **Step 5: Apply the migration** — `supabase db push --project-ref qkgdobpazyoxesyiznus` (or the project's apply command). Expected: applies cleanly; `payments` table and new columns exist.

- [ ] **Step 6: Report backfill coverage** — run a one-off `select count(*) filter (where customer_id is not null) as matched, count(*) filter (where customer_id is null) as unmatched from bookings;` and record the numbers in the ledger / for Noam.

- [ ] **Step 7: Commit** (test file only; migration already committed in Task 1)

```bash
git add scratchpad/test_deposit_idempotent.py
git commit -m "test(payments): mirror deposit-uniqueness guard"
```

---

### Task 3: send-email — `payment_recorded` action (payment + refund receipt) and footer address

**Files:**
- Modify: `supabase/functions/send-email/index.ts` (`shell()` footer ~line 19; add new action after the `receipt` block ~line 103)
- Test: `scratchpad/test_receipt_logic.py` (mirror of the balance + heading logic)

**Interfaces:**
- Consumes: existing `shell(title, body, footerNote)`, `row(k,v)`, `send(to,subject,html)`, `discounted(bk)`, `json(...)`, `sb`.
- Produces: POST `send-email` with `{action:'payment_recorded', booking_id, amount, method, kind:'payment'|'refund'}` → `{ok, error}`; sends to primary email, CC secondary_email when present.

- [ ] **Step 1: Write the failing test** for the pure receipt logic:

```python
# receipt_fields(total, paid_before, amount, kind) ->
#   {"heading","line_amount","balance"}; refund uses negative effect on paid.
def test_payment_heading_and_balance():
    f=receipt_fields(total=300, paid_before=100, amount=200, kind="payment")
    assert f["heading"]=="Payment received"
    assert f["balance"]==0
def test_refund_heading_and_balance():
    f=receipt_fields(total=300, paid_before=300, amount=100, kind="refund")
    assert f["heading"]=="Refund issued"
    assert f["balance"]==100   # owed goes back up by the refund
```

- [ ] **Step 2: Run to verify it fails.**

- [ ] **Step 3: Implement `receipt_fields`** in the test file: payment → `paid_before+amount`; refund → `paid_before-amount`; `balance=max(0,total-paid_after)`; heading by kind.

- [ ] **Step 4: Run to verify it passes.**

- [ ] **Step 5: Add the business address to `shell()` footer** — insert the address line (907 Plainview Ave, Far Rockaway, NY 11691) into the existing footer block, below the phone/email line.

- [ ] **Step 6: Add the `payment_recorded` action** to `send-email/index.ts`: load booking; if `!bk.email` return `json({error:"no email on booking"},400)`; compute `total=discounted(bk)` and `paid_before` from the four total columns (mirroring the existing `receipt` action); apply `receipt_fields` logic; compose branded body with `row()` lines (Service, this payment/refund amount by method, Total, Paid, Balance); `to=bk.email`, and when `bk.secondary_email` is set send with `to=[bk.email, bk.secondary_email]`; subject "Your Pristine Kosher receipt" (payment) or "Your Pristine Kosher refund receipt" (refund); return `{ok,error}`.

- [ ] **Step 7: Type-check** — `deno check supabase/functions/send-email/index.ts`. Expected: no errors.

- [ ] **Step 8: Deploy & smoke test** — `supabase functions deploy send-email --project-ref qkgdobpazyoxesyiznus`; curl `payment_recorded` against a real test booking id with an email; Expected: HTTP 200 `{"ok":true,"error":null}` and an email arrives. (Noam confirms receipt.)

- [ ] **Step 9: Commit**

```bash
git add supabase/functions/send-email/index.ts scratchpad/test_receipt_logic.py
git commit -m "feat(email): payment_recorded receipt action + business address in footer"
```

---

### Task 4: send-email — `invoice` action (branded invoice + pay link)

**Files:**
- Modify: `supabase/functions/send-email/index.ts` (add `invoice` action)

**Interfaces:**
- Consumes: `shell`, `row`, `send`, `discounted`, `sb`; calls `stripe-pay` `deposit_link` internally OR reuses `bk.checkout_url` to get a pay link.
- Produces: POST `send-email` `{action:'invoice', booking_id}` → `{ok, error, pay_url}`.

- [ ] **Step 1: Add the `invoice` action**: load booking; `!bk.email` → 400; build line-item summary from the booking's service fields (kitchen/size/addons → human lines) + `discounted(bk)` total + paid + balance; obtain a pay link by calling the existing `stripe-pay` `deposit_link` (server-to-server with service-role auth, same pattern already in stripe-pay's staff_alert call) and use the returned `checkout_url`; compose branded invoice body including the pay link button and the business footer; CC `secondary_email` when present; subject "Your Pristine Kosher invoice"; return `{ok, error}`.

- [ ] **Step 2: Type-check** — `deno check supabase/functions/send-email/index.ts` → no errors.

- [ ] **Step 3: Deploy & smoke test** — redeploy send-email; curl `invoice` for a test booking; Expected: HTTP 200, email arrives with a working pay link. (Noam confirms.)

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/send-email/index.ts
git commit -m "feat(email): branded invoice action with pay link"
```

---

### Task 5: Deposit receipt from BOTH Stripe routes

**Files:**
- Modify: `supabase/functions/stripe-webhook/index.ts` (the `checkout.session.completed` block ~line 57)
- Modify: `supabase/functions/stripe-pay/index.ts` (`setup` block: both the `b.booking` insert ~line 78 and legacy update ~line 104)

**Interfaces:**
- Consumes: `payment_recorded` action (Task 3), `payments` table + `payments_one_deposit` index (Task 1/2), `deposit_payment_intent` column.
- Produces: a deposit `payments` row + receipt from either Stripe route, exactly once.

- [ ] **Step 1: Webhook** — in the update, also set `deposit_payment_intent: piId`. After the update, `insert` a `payments` row `{booking_id, customer_id: null, kind:'payment', amount:100, method:'deposit', is_stripe:true, stripe_payment_intent:piId}`; if the insert errors on the unique index (duplicate), treat as already-handled and SKIP the receipt; otherwise call `send-email` `payment_recorded` (service-role auth). Keep the always-200 response.

- [ ] **Step 2: stripe-pay `setup`** — in the `b.booking` insert branch, add `deposit_payment_intent: pi.data.id` to `rec`; after a successful insert, insert the deposit `payments` row (same shape, `stripe_payment_intent: pi.data.id`) and call `payment_recorded`; guard the same way against the unique-index duplicate. Do the equivalent in the legacy `booking_id` update branch when `depositOk`.

- [ ] **Step 2b: Guard against double-send across routes** — because the hosted-link path triggers the webhook and `deposit_link` does not create a booking via `setup`, the two routes are mutually exclusive per booking; the unique index is the backstop. Add a code comment making this explicit.

- [ ] **Step 3: Type-check** — `deno check` both files → no errors.

- [ ] **Step 4: Deploy** — `supabase functions deploy stripe-webhook` and `stripe-pay` (`--project-ref ...`). Smoke: a test deposit (Noam runs a real booking) → exactly one receipt + one `payments` deposit row; re-sending the same Stripe event does not duplicate.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/stripe-webhook/index.ts supabase/functions/stripe-pay/index.ts
git commit -m "feat(payments): log + receipt deposits from both Stripe routes, store PI"
```

---

### Task 6: stripe-refund edge function (real Stripe reversals only)

**Files:**
- Create: `supabase/functions/stripe-refund/index.ts`
- Test: `scratchpad/test_refundable.py` (mirror of the refundable-amount + eligibility guard)

**Interfaces:**
- Consumes: `payments` table, booking total columns, `payment_recorded` action, Stripe `POST /v1/refunds`, the shared staff auth (`_shared/auth.ts` `authStaff`).
- Produces: POST `stripe-refund` `{payment_id, amount}` → `{ok, error, refund_id}`.

- [ ] **Step 1: Write the failing test** for eligibility + cap:

```python
# refund_check(payment, already_refunded, amount) ->
#   ("ok", mode) where mode in {"stripe","manual"}, or ("error", reason)
def test_stripe_refund_within_cap():
    p={"is_stripe":True,"stripe_payment_intent":"pi_1","amount":100}
    assert refund_check(p, already_refunded=0, amount=100)==("ok","stripe")
def test_over_cap_rejected():
    p={"is_stripe":True,"stripe_payment_intent":"pi_1","amount":100}
    assert refund_check(p, already_refunded=60, amount=50)[0]=="error"
def test_non_stripe_is_manual_not_stripe():
    p={"is_stripe":False,"stripe_payment_intent":None,"amount":200}
    assert refund_check(p, already_refunded=0, amount=50)==("ok","manual")
def test_stripe_flag_but_no_pi_is_error():
    p={"is_stripe":True,"stripe_payment_intent":None,"amount":100}
    assert refund_check(p, already_refunded=0, amount=100)[0]=="error"
```

- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement `refund_check`** in the test file: amount>0 and amount ≤ (payment.amount − already_refunded) else error; `is_stripe && pi` → stripe; `is_stripe && !pi` → error; `!is_stripe` → manual.
- [ ] **Step 4: Run to verify it passes.**

- [ ] **Step 5: Implement `stripe-refund/index.ts`** (mirror auth + Stripe-REST style of `stripe-pay`): `authStaff`; load the `payments` row + its booking; compute `already_refunded` = sum of existing refund rows against this payment; apply `refund_check`. If error → `json({error},400)`. If `stripe` mode → call Stripe `refunds` with `payment_intent` + `amount` (cents); on success insert a refund `payments` row `{kind:'refund', amount: -amount, method:'card', is_stripe:true, stripe_refund_id, stripe_payment_intent, booking_id, customer_id}`, decrement the matching booking total column (`deposit_paid` for a deposit source, else `balance_charged`), then call `payment_recorded` with `kind:'refund'`. The `manual` mode is handled client-side (Task 8) — this function only handles real Stripe reversals and returns an error if called for a non-stripe payment. Return `{ok,error,refund_id}`.

- [ ] **Step 6: Type-check** — `deno check supabase/functions/stripe-refund/index.ts` → no errors.

- [ ] **Step 7: Deploy** — `supabase functions deploy stripe-refund --project-ref ...`. (Live money — a real test refund is run only with Noam present, as a controlled step.)

- [ ] **Step 8: Commit**

```bash
git add supabase/functions/stripe-refund/index.ts scratchpad/test_refundable.py
git commit -m "feat(payments): stripe-refund function for real Stripe reversals"
```

---

### Task 7: admin.html — recordPayment helper, resend, history on customer page

**Files:**
- Modify: `admin.html` (`recordCollect` ~line 572; `loadAll` cols ~line 291; customer page `drawCustList`/`toggleCustomerOrders` ~line 1020–1042; job editor drawer ~line 1270+)

**Interfaces:**
- Consumes: `send-email payment_recorded`, `payments` table via REST, `H()`, `SUPABASE_URL`, `owedOf`, `jobTotal`.
- Produces: client helper `recordPayment({bookingId, amount, method, isStripe})`; a Payments history block on the customer drawer; a Resend button.

- [ ] **Step 1: Add `recordPayment` helper** that: PATCHes `offline_paid` (manual methods) exactly as `recordCollect` does today, inserts a `payments` row via REST `POST /rest/v1/payments` `{booking_id, customer_id: j.customer_id||null, kind:'payment', amount, method, is_stripe:false}`, then POSTs `send-email payment_recorded`, surfaces "Receipt sent ✓" / failure. Refactor `recordCollect` to call it. (Keep the existing workiz-push-payment mirror.)

- [ ] **Step 2: Extend `loadAll` select** to include `customer_id,secondary_email,deposit_payment_intent` on the bookings query (line 291 `cols`).

- [ ] **Step 3: Customer-page Payments block** — in the customer drawer, fetch `payments?or=(customer_id.eq.<id>)&order=created_at.desc` plus payments for this customer's bookings; render rows (date · $amount · method · job# · Resend · Refund), refunds shown as negative; for bookings with no payments rows, show one derived "Paid $X (before logging)" line from totals. Add an editable `secondary_email` field that PATCHes `customers`.

- [ ] **Step 4: Resend button** → re-POST `payment_recorded` for that payment's booking/amount/method/kind; update a small status line.

- [ ] **Step 5: Verify** — `python3` mirror already covers logic; for the DOM, Noam logs a Zelle payment in To-Review and confirms (a) receipt arrives, (b) it appears in the customer's history with method + date. Record the curl/marker check for the payments insert.

- [ ] **Step 6: Commit**

```bash
git add admin.html
git commit -m "feat(admin): recordPayment helper, payment history on customer page, resend, secondary email"
```

---

### Task 8: admin.html — Email invoice button + Refund control

**Files:**
- Modify: `admin.html` (job editor drawer)

**Interfaces:**
- Consumes: `send-email invoice`, `stripe-refund`, `recordPayment`/a `recordRefund` sibling, `payments` table.
- Produces: "Email invoice" button and a per-payment "Refund" control in the job editor + customer history.

- [ ] **Step 1: "Email invoice" button** in the job editor → POST `send-email invoice {booking_id}`; inline success/failure.

- [ ] **Step 2: Refund control** next to each logged payment: amount (default = that payment's amount, capped) + reason note. On submit, branch on the payment's `is_stripe`: `true` → POST `stripe-refund {payment_id, amount}`; `false` → a client `recordRefund` that inserts a `payments` row `{kind:'refund', amount:-amount, method:<same>, is_stripe:false}`, decrements `offline_paid`, then POSTs `payment_recorded {kind:'refund'}`. Only show "Refund to card" wording when `is_stripe` is true; otherwise "Record refund given". Enforce the cap client-side too.

- [ ] **Step 3: Verify** — Noam (controlled, with real money awareness): partial refund of a Zelle payment logs a −$ line + receipt; a card/deposit refund is offered only where `is_stripe` is true. Record checks.

- [ ] **Step 4: Commit**

```bash
git add admin.html
git commit -m "feat(admin): email invoice button and full/partial refund control"
```

---

## Self-Review notes

- **Spec coverage:** goals 1–7 map to Tasks 1–8 (log→T1/7; auto-receipt→T3/5/7; resend→T7; invoice→T4/8; secondary email→T1/3/7; history→T7; refunds→T6/8). ✔
- **Type consistency:** action name `payment_recorded` used identically in T3, T5, T6, T7; `stripe-refund` payload `{payment_id, amount}` consistent T6/T8; column `deposit_payment_intent` written T5, read T6. ✔
- **Review Focus:** retry→T2/T5; over-cap→T6; non-stripe refund→T6/T8; no-email→T3; ambiguous backfill→T1. ✔
- **Proportion:** plan is anchors + signatures + test assertions; bodies left to the builder where the signature/tests determine them. ✔
- **Live-money caution:** real Stripe refund test (T6 S7, T8 S3) is a controlled step done with Noam, never unattended.

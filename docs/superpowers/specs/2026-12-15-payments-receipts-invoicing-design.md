# Phase 1 — Payments log, auto-receipts, invoices & secondary email

**Date:** 2026-12-15
**Owner:** Noam (Pristine Kosher)
**Status:** Awaiting approval

## Intent & the why

Noam is replacing Workiz. The first piece — chosen because it needs no Twilio
and delivers value immediately — is money handling that today lives partly in
Workiz and partly as opaque running totals on each booking:

- Customers should get a **receipt email automatically on every payment**
  (deposit, balance, partial — card, Zelle, cash or check), so Noam stops
  sending them by hand.
- Noam wants a **"Receipt" button** to re-send a receipt whenever asked.
- Noam wants an **"Email invoice" button** on a job that sends a formal,
  branded invoice (line items + a pay link) when a customer requests one.
- Noam wants **every payment logged on the customer's page** — a real history,
  not just a single number.
- A customer can have a **secondary email**; receipts and invoices go to both.
- Noam wants to issue **refunds (full or partial)**, and the customer should get
  a **refund receipt automatically** — the mirror image of a payment.

The why behind the why: Noam is the only person who currently knows what was
paid and when, because it is scattered. Making the app the single, legible
record of money is step one toward dropping Workiz entirely.

## Goals

1. Record each payment as its own event (date, amount, method, which job).
2. Send a branded receipt email automatically the moment a payment is recorded,
   through every path money can arrive (Stripe deposit webhook; the admin
   "Record payment" buttons for Zelle/cash/check/card).
3. A "Resend receipt" button per logged payment.
4. An "Email invoice" button on the job editor → branded invoice email (line
   items, totals, business details, pay link).
5. A secondary email on a customer; receipts and invoices CC it.
6. Show the full payment history on the customer page.
7. Issue a refund (full or partial) that reverses money on a card payment
   through Stripe, logs it as its own event, and sends a refund receipt
   automatically.

## Non-goals

- No change to *how much* is charged or to pricing logic.
- No new payment-collection mechanism (no new "charge the card" flow here; the
  existing deposit checkout and `charge_balance` are untouched).
- No PDF attachment — invoices and receipts are branded HTML emails (Noam's
  choice). PDF can be a later phase if ever needed.
- No calls/texts/inbox — that is Phase 2, after Twilio, in its own design.

## Anti-goals (would make this a failure even if it "works")

- **Double-charging or implying a charge.** A receipt is a record of money
  already received. Nothing in this phase may initiate a charge as a side
  effect of logging or receipting.
- **A receipt that fires twice for one payment**, or a receipt the customer
  gets for $0 or for a payment that didn't actually clear.
- **Losing the existing totals.** The booking's `deposit_paid`,
  `balance_charged`, `offline_paid`, `cash_collected` columns stay the source
  of truth for "how much is owed"; the new log is additive.
- **A refund that logs but never actually reverses the card** (customer thinks
  they were refunded, money never moved), or the reverse — money refunded on
  Stripe but not reflected in the app's totals.
- **Refunding more than was paid**, or refunding a non-card payment through
  Stripe (Zelle/cash/check refunds are recorded as given back manually, not
  sent through Stripe).
- **A receipt sent to a blank/invalid email** silently failing and looking
  like it sent.

## Constraints

- Static HTML admin + Supabase (Postgres, RLS, Deno edge functions) + Stripe +
  Resend. No build step; admin is one `admin.html` file.
- RLS: the payments log is private — staff read/write only, workers never.
- Money is never invented client-side for the receipt total; the receipt shows
  the amount actually recorded.
- The Stripe webhook is PUBLIC (no staff auth) and must stay idempotent — Stripe
  retries events.
- Secrets already set: `RESEND_API_KEY`, `STRIPE_SECRET_KEY`,
  `STRIPE_WEBHOOK_SECRET`. No new secrets.
- Deploy per existing workflow (functions via `supabase functions deploy`,
  admin via PR → merge → Vercel).

## Approaches considered

**A — New `payments` table, one row per payment (CHOSEN).**
A new private table `payments {id, booking_id, customer_id, amount, method,
note, created_at, receipt_sent_at}`. Every path that takes money writes a row;
the same code sends the receipt. Booking totals are unchanged. Customer page
queries this table. Additive, nothing existing breaks; receipts fall out of the
one write path. Cost: one migration + one new table. Old jobs (paid before this
ships) have no rows, so the customer page shows a single "Paid $X" summary line
derived from their existing totals (Noam's choice — no back-fill).

**B — No table; reconstruct history from the four total columns.** Rejected:
the columns are *sums*, so two Zelle payments collapse into one number and carry
no date or method — it literally cannot show the history Noam asked for, and
there is nothing per-payment to attach a receipt to.

**C — Log payments as text notes in the existing `messages` table.** Rejected:
mixing money into a messages table makes it un-queryable for totals and makes
receipts fragile. Money deserves its own typed table.

## Decisions from review (read before the sections below)

A builder-check surfaced that the live schema is thinner than the first draft
assumed. These four decisions (Noam's) and three fixes govern everything below:

1. **Refunds auto-reverse only *real Stripe* charges** — the website deposit and
   any in-app balance charge. Zelle, cash, check, and "card charged elsewhere"
   (your reader / Workiz) are logged as *money returned manually* with a refund
   receipt; Stripe is not called, because it can't reverse a charge it never
   made.
2. **A real booking→customer link is built first.** Add `bookings.customer_id`
   (FK) and backfill existing bookings by matching phone, then email. Matches
   that are ambiguous or missing are left null and reported, never guessed.
   Payment history keys off `customer_id` where set, else off `booking_id`.
3. **The invoice is a branded email from us** (line items + total + a link back
   to the existing deposit/pay flow), not a Stripe hosted invoice. This keeps
   the "no new charge mechanism" non-goal intact.
4. **Business address** on receipts/invoices:
   **907 Plainview Ave, Far Rockaway, NY 11691.**

Fixes the review required:

- **Store the deposit's Stripe PaymentIntent id** on the booking
  (`deposit_payment_intent`), and the charge/PI id on any in-app balance charge,
  so a card refund has a real target. Today nothing stores it.
- **One deposit receipt, guaranteed** by a partial unique index on
  `payments (booking_id) where method='deposit'` — a DB rule, not a
  read-then-insert race.
- **The website "setup" deposit path also logs + receipts**, not only the
  webhook `checkout.session.completed` path, so no deposit route is silent.

### 1. Database (`payments` table + secondary email + customer link)

New migration adds. A refund is stored in the same table as a row with a
**negative** `amount` and `kind='refund'`, so the history and the totals math
treat it as the natural opposite of a payment:

```sql
create table if not exists payments (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid references bookings(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  kind        text not null default 'payment',  -- 'payment' | 'refund'
  amount      numeric not null check (amount <> 0),  -- positive for payment, negative for refund
  method      text not null,          -- 'card' | 'zelle' | 'cash' | 'check' | 'deposit' | 'card_elsewhere'
  is_stripe   boolean not null default false,  -- true only for a real Stripe charge we can refund
  stripe_payment_intent text,         -- the PI this payment came from (card/deposit), for refunds
  stripe_refund_id text,              -- set when a card refund went through Stripe
  note        text,
  created_at  timestamptz default now(),
  receipt_sent_at timestamptz
);
-- exactly one deposit receipt per booking, enforced by the database
create unique index if not exists payments_one_deposit
  on payments (booking_id) where method = 'deposit';
alter table payments enable row level security;
create policy "staff read payments"  on payments for select to authenticated using ( not public.is_worker() );
create policy "staff write payments" on payments for insert to authenticated with check ( not public.is_worker() );
create policy "staff update payments" on payments for update to authenticated using ( not public.is_worker() );
```

Plus the booking→customer link, a stored deposit PaymentIntent, and secondary
emails:

```sql
-- link live bookings to the customer directory (none exists today)
alter table bookings add column if not exists customer_id uuid references customers(id) on delete set null;
-- target for Stripe card refunds (not stored today)
alter table bookings add column if not exists deposit_payment_intent text;
-- secondary email on both (booking carries one for jobs not yet linked)
alter table customers add column if not exists secondary_email text;
alter table bookings  add column if not exists secondary_email text;
```

**Backfill** (one-time, in the migration or a small staff function): for each
booking with no `customer_id`, match a `customers` row by normalized phone,
then by email; set `customer_id` on a single confident match, leave null
otherwise. Produce a count of matched / unmatched / ambiguous so Noam can see
coverage. No guessing on ambiguous matches.

The job editor edits the booking's `secondary_email`; the customer page edits
the customer's. The payment history keys off `customer_id` when present, else
off `booking_id`.

### 2. The receipt — one place that sends it

A single edge-function action is the only thing that sends a receipt, so the
"log a payment" and "send the receipt" steps can never drift apart. Add action
`payment_recorded` to **send-email** (reuse the existing branded `shell()` and
the existing `receipt` HTML; the `receipt` action already composes the receipt
body — `payment_recorded` wraps it so callers pass only `booking_id`, the
amount/method just recorded, and a `kind` of `payment` or `refund`). It:

1. Loads the booking (customer name, email, `secondary_email`, job details).
2. Composes the branded receipt: "Payment received — $AMOUNT by METHOD",
   the job (date + line items), amount received, and **balance remaining**
   (computed from booking totals, read server-side — never trusted from the
   client).
3. Sends to the primary email, CC secondary email when present.
4. Returns `{ok, error}`.

Business details in the footer (Noam's picks): **Pristine Kosher + logo, phone
`845-756-7437` + email, 907 Plainview Ave, Far Rockaway, NY 11691.**

### 3. The write paths (each logs + receipts)

**a) Deposit — BOTH Stripe routes.** A deposit reaches a booking two ways:
the hosted-link path fires the `checkout.session.completed` **webhook**, and the
website "setup" path writes the deposit directly inside `stripe-pay`. Both must
log + receipt, or one route stays silent. Each: writes `deposit_paid` (as today)
**and** `deposit_payment_intent` (the PI id, for later refunds), inserts a
`payments` row (`method:'deposit', amount:100, is_stripe:true,
stripe_payment_intent:<pi>`), then calls `payment_recorded`. The partial unique
index makes the insert safe under Stripe retries — a second insert is rejected
by the DB, so no double receipt. These are the server-to-server receipt paths.

**b) Admin "Record payment" button** (the existing `recbox` on the To-Review
collect rows). Today every manual method is PATCHed into the single
`offline_paid` column with an `offline_method` label — including "card charged",
which means a card charged *outside* this app (reader/Workiz), **not** a Stripe
charge. Unchanged. After the PATCH it additionally inserts a `payments` row with
the chosen method (`zelle`/`cash`/`check`/`card_elsewhere`), `is_stripe:false`,
then calls `payment_recorded`. A result line reports "Receipt sent ✓" or the
failure (no silent swallow).

**c) Job editor.** Same "record a payment" control available from the open job,
using the same helper as (b).

A shared client helper `recordPayment({booking, amount, method})` does: PATCH
`offline_paid` → insert payments row → call `payment_recorded` → refresh. Both
(b) and (c) call it, so there is exactly one manual path too. (Real Stripe card
payments only arrive via path (a) and the existing `charge_balance` flow, which
is extended to log its own `payments` row with `is_stripe:true` + its PI id.)

### 4. Resend receipt

Each logged payment row on the customer page (and in the job editor's payment
list) has a "Resend" button → calls `payment_recorded` again for that payment,
updates `receipt_sent_at`. Idempotent to the customer (just another copy of the
same receipt).

### 5. Email invoice (on request)

Correction from review: there is **no** working invoice path today — `stripe-pay`
has no `email_invoice` action, and nothing ever writes `stripe_invoice_id` /
`hosted_invoice_url`. So this is a build, not a wire-up. Per Noam's choice it is a
**branded email from us**, not a Stripe hosted invoice:

"Email invoice" button in the **job editor** → calls a new `invoice` action in
**send-email** that composes a branded invoice (business name/logo, phone+email,
the 907 Plainview Ave address), the **line items + total** for that job, the
amount already paid and balance due, and a **pay link back to the existing
deposit/pay flow** (the same checkout URL the website uses, keyed to the
booking). CC's the secondary email. Reports success/failure inline. No Stripe
invoice object is created — this keeps the "no new charge mechanism" non-goal
intact; the customer pays through the flow that already exists.

### 6. Refunds (full or partial) with automatic refund receipt

A **"Refund" button** sits next to a logged payment (in the job editor's payment
list and on the customer page). It opens a small control: amount (defaults to
the full amount of that payment, editable down for a partial refund) + a reason
note. The payment's `is_stripe` flag — not its method label — decides the case:

- **Real Stripe charge (`is_stripe = true`: deposit, or in-app balance charge).**
  Real money moves. A new **staff-only edge function `stripe-refund`** (mirrors
  the auth + Stripe-REST pattern of `stripe-pay`) calls Stripe `POST /v1/refunds`
  against that payment's stored `stripe_payment_intent`, refunds the requested
  amount, and on success inserts a `payments` row with `kind:'refund'`, negative
  `amount`, `method:'card'`, the returned `stripe_refund_id`, then calls the
  receipt action in **refund mode**. The booking's totals are reduced to match
  (subtract from the column that payment landed in — `deposit_paid` or
  `balance_charged` — so `owed` goes back up correctly). If Stripe fails, nothing
  is logged and the error is shown — never log a refund that didn't happen.
- **Everything else (`is_stripe = false`: Zelle, cash, check, "card charged
  elsewhere").** No Stripe call — the money is returned outside the app. The
  button logs a `kind:'refund'` negative row with the same method and reduces
  `offline_paid`, then sends the refund receipt. The wording makes clear it's a
  record of a refund issued, not a card reversal. **"Card charged elsewhere" is
  explicitly in this bucket** — Stripe never made that charge, so it can't
  reverse it (Noam's decision).

Guardrails: the refund amount cannot exceed what's refundable on that payment
(amount paid minus refunds already logged against it); the UI and the function
both enforce it. The "refund to card" path is only offered when `is_stripe` is
true and a `stripe_payment_intent` is present.

The receipt action from §2 takes a `kind` so it composes either "Payment
received" or "Refund issued — $AMOUNT returned by METHOD", with the updated
balance. One code path, two headings.

### 7. Customer page — payment history

On the customer drawer/section (`toggleCustomerOrders` area), add a **Payments**
block beneath orders. Because a payment is reliably tied to its booking, the
block gathers payments for this customer by their linked bookings
(`bookings.customer_id = <id>`) plus any `payments.customer_id = <id>`, ordered
newest first, and renders each row (date · $amount · method · job # · Resend ·
Refund). For bookings paid before this ships (no `payments` rows), show a single
derived line per such booking: "Paid $X (before logging)" from the booking
totals, clearly marked, per Noam's choice. Refunds show as negative lines.
Also surface the secondary-email field here to edit.

## What's left to the builder

- Exact wording/subject of the receipt, refund-receipt and invoice emails —
  builder writes clear, plain copy in the existing branded style; Noam can tweak
  after seeing one. Footer carries: Pristine Kosher + logo, 845-756-7437 + email,
  907 Plainview Ave, Far Rockaway, NY 11691.
- Where in the job editor the "Record payment" / "Email invoice" / "Refund"
  controls sit visually — builder places them sensibly in the existing drawer.
- Whether to show `method:'deposit'` as "Deposit" vs "Card (deposit)" and
  `card_elsewhere` as "Card (reader)" in the history — builder picks the clearer
  labels.
- Phone-number normalization used for the backfill match (strip non-digits,
  compare last 10) — builder implements a sensible rule and reports coverage.

## How Noam sees it work (acceptance)

1. A customer pays a deposit on the website → Noam (and the customer) get a
   receipt email automatically; the payment shows on the customer's page.
2. Noam records a Zelle payment in To-Review → customer gets a receipt; it
   appears in the customer's payment history with method "Zelle" and today's
   date.
3. Noam opens a job, taps "Email invoice" → the customer gets a branded invoice
   (line items, total, balance due) with a link to pay through the existing flow.
4. A customer asks for their receipt again → Noam taps "Resend" on that payment.
5. Noam adds a second email to a customer → the next receipt/invoice goes to
   both addresses.
6. Noam refunds a $100 card deposit → the money is returned on the card via
   Stripe, a refund line appears in the history, the amount owed goes back up,
   and the customer gets a refund receipt automatically.
7. Noam partially refunds (e.g. $50 of a $200 Zelle payment) → a −$50 refund
   line is logged, totals adjust, and a refund receipt is sent.

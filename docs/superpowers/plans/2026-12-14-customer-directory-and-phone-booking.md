# Customer Directory + Book-by-Phone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import every Workiz customer (and last-12-months orders) into the app, and add an admin screen to book a customer by phone that creates the Workiz job and emails them a pay-online Stripe invoice.

**Architecture:** Three independent deliverables. (1) An `import-customers` edge function + schema that upserts Workiz `GET /v2/clients` into the existing `customers` table and last-year `GET /v2/jobs` line items into a new `customer_orders` table, both keyed on stable Workiz ids so re-runs don't duplicate. (2) A new `email_invoice` action on the existing `stripe-pay` function that creates a Stripe Invoice for a booking's amount and lets Stripe email it. (3) A book-by-phone panel in `admin.html` that searches `customers`, prices with the website's season logic, saves a card-less booking, calls the existing `workiz-push-job`, then calls `email_invoice`.

**Tech Stack:** Supabase Postgres + Deno edge functions, Workiz v2 API (Bearer `WORKIZ_API_TOKEN`), Stripe REST (Bearer `STRIPE_SECRET_KEY`), Resend (existing `send-email`), vanilla JS in `admin.html`.

**Spec:** `docs/customer-directory-and-phone-booking-plan.md`

## Global Constraints

- All new edge functions are **staff-only**: call `authStaff(req)` from `_shared/auth.ts` and return its error on `!ok`. (Import and invoice must never be callable by a worker or the public.)
- Never charge a card at phone-booking creation. The invoice is a pay-online link the customer actions themselves. (Spec anti-goal.)
- Every Workiz list call pages until `hasMore === false` and honors a `429` by sleeping `Retry-After`/`retryAfterSeconds` seconds then retrying.
- Imports are **idempotent**: upsert on a stable Workiz id with a unique index; a re-run updates, never duplicates. (Spec anti-goal: no duplicate customers/orders.)
- Real customer PII: no table added here gets any `anon`/public RLS policy. Staff-read only, mirroring the existing `customers` policies (`not public.is_worker()`).
- Workiz base `https://api.workiz.com/crm/api/v2`; auth header `Authorization: Bearer <WORKIZ_API_TOKEN>`. Stripe base `https://api.stripe.com/v1`, form-encoded, `Authorization: Bearer <STRIPE_SECRET_KEY>`.
- Pricing is the website's: reuse `CATALOG` / `lineTotalFor` / `itemsForBooking` from `_shared/catalog.ts`; season rule is Pesach per-item when month is 03 or 04, else flat `{small:275,medium:300,large:350}`. Do not re-derive prices by hand.
- Money math in cents where charged; `Math.round(dollars*100)`.

## Review Focus

- **A customer exists in Workiz with no email** — the import must still store them (phone-only), and the phone-booking screen must refuse to *email an invoice* for a customer with no email (clear message), not send to an empty address. (Task 1 stores null email; Task 5 blocks the email step.)
- **Re-running the import after new Workiz jobs** — second run must update totals/line-items and add only genuinely new rows, leaving counts stable for unchanged records. (Task 2 upsert test with a repeated row.)
- **A Workiz client id already present as a `customers` row from the old `past_jobs`/manual data** — upsert must match on `workiz_client_id`, not create a twin. (Task 1 unique index + upsert.)
- **The pay-online invoice is paid, then the same booking is deleted** — deleting a booking with a finalized Stripe invoice should not crash `delete-job`; the invoice is a Stripe object and is left as-is (documented). (Task 4 note + Task 6 regression check.)
- **A phone booking for a Pesach-season date vs an off-season date** — the amount on the Stripe invoice must equal what the same items/date produce on the website. (Task 5 pricing parity test against `itemsForBooking`.)

---

### Task 1: Schema — Workiz client id + customer_orders table

**Files:**
- Create: `supabase/migrations/20261214000000_customer_directory.sql`

**Interfaces:**
- Produces: `customers.workiz_client_id text` with a unique index `customers_workiz_client_id_key` (partial, where not null); table `customer_orders (id uuid pk, customer_id uuid references customers, workiz_job_id text unique, scheduled timestamptz, total numeric, line_items jsonb, season text, created_at timestamptz default now())`, RLS on, staff-read policy only.

- [ ] **Step 1: Write the migration**

```sql
alter table customers add column if not exists workiz_client_id text;
create unique index if not exists customers_workiz_client_id_key
  on customers (workiz_client_id) where workiz_client_id is not null;

-- Invoice tracking on bookings (used by email_invoice, Task 3).
alter table bookings add column if not exists stripe_invoice_id text;
alter table bookings add column if not exists hosted_invoice_url text;

create table if not exists customer_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id) on delete set null,
  workiz_job_id text unique,
  scheduled timestamptz,
  total numeric,
  line_items jsonb,         -- [{name, quantity, price}]
  season text,
  created_at timestamptz default now()
);
alter table customer_orders enable row level security;
create policy "staff read customer_orders" on customer_orders
  for select to authenticated using ( not public.is_worker() );
```

- [ ] **Step 2: Apply and verify**

Run: `supabase db push --linked`
Expected: applies without error; `customer_orders` listed. Verify no `anon` policy exists: `supabase db push` output clean, and a quick check that the table is in the migration.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20261214000000_customer_directory.sql
git commit -m "feat: schema for Workiz customer directory + last-year orders"
```

---

### Task 2: `import-customers` edge function

**Files:**
- Create: `supabase/functions/import-customers/index.ts`

**Interfaces:**
- Consumes: `authStaff` from `_shared/auth.ts`; Workiz `GET /v2/clients` and `GET /v2/jobs`; `customers` + `customer_orders` from Task 1.
- Produces: `POST /functions/v1/import-customers` → `{ ok, clients_imported, clients_updated, orders_imported, pages, errors }`.

- [ ] **Step 1: Write a failing local reasoning test for the month-walk + 429 backoff helpers**

Pull the pure helpers into testable form: `monthWindows(fromISO, toISO): [start,end][]` (each ≤1 year, here 1-month chunks) and `retryAfter(resHeaders, body): number|null`. Test (Deno-style, run in deploy-less check via `deno test` if available, else a Python mirror of the date math as we have done before):
```
monthWindows('2024-01-15','2026-12-14') -> contiguous month ranges, none > 1 year, covering the span
retryAfter({'retry-after':'37'}, {}) -> 37 ; retryAfter({}, {retryAfterSeconds:12}) -> 12 ; retryAfter({},{}) -> null
```

- [ ] **Step 2: Run the helper test, verify it fails**

Run: `deno test supabase/functions/import-customers/` (or the Python mirror)
Expected: FAIL (functions not defined).

- [ ] **Step 3: Implement the function**

- `authStaff` gate.
- `importClients()`: for each window from `monthWindows` (oldest→newest, stepping to avoid the `page*pageSize<10000` cap), `GET /v2/clients?dateProperty=created&dateOperator=between&date=A_B&page=N&pageSize=100` until `!hasMore`. For each client, `upsert` into `customers` on `workiz_client_id` with `{workiz_client_id:id, first_name, last_name, full_name:fullName, phone:primaryPhone, email, address, city, state, source:'workiz_import'}`. Count new vs updated via the upsert result.
- `importOrders()`: `GET /v2/jobs?dateProperty=created&dateOperator=between&date=<today-12mo>_<today>&page=N&pageSize=100` until `!hasMore`. For each job, resolve `customer_id` by `clientInfo.clientId` → `customers.workiz_client_id`, else by phone match; `upsert` into `customer_orders` on `workiz_job_id` with `{scheduled:date, total:totalPrice, line_items: lineItems.map(li=>({name:li.name,quantity:li.quantity,price:li.price})), season}`.
- On any `429`, sleep `retryAfter()` seconds (`await new Promise(r=>setTimeout(r, s*1000))`) and retry the same page.
- Return the summary object.

- [ ] **Step 4: Run the helper test, verify it passes**

Run: `deno test supabase/functions/import-customers/` (or Python mirror)
Expected: PASS.

- [ ] **Step 5: Deploy and smoke-test against live Workiz**

Run: `supabase functions deploy import-customers --project-ref qkgdobpazyoxesyiznus`
Then a staff-authed curl (token from the admin session) and read the summary.
Expected: `{ok:true, clients_imported>0, ...}`. Re-run once; expected: second run `clients_imported≈0, clients_updated>0` (idempotency confirmed live).

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/import-customers/
git commit -m "feat: import-customers edge function (Workiz clients + last-year orders)"
```

---

### Task 3: `deposit_link` action — Stripe Checkout that charges the deposit AND saves the card

**Revised (2026-12-14):** Noam wants the emailed link to behave like a self-booking:
charge the **$100 deposit** AND **save the card on file** (so the balance can be
charged later with the existing `charge_balance` action), and the link is both
emailed to the customer AND shown to staff to send by text/WhatsApp. A plain
invoice can't save a card, so this uses **Stripe Checkout in `mode:"payment"`
with `payment_intent_data[setup_future_usage]="off_session"`** (charges now,
saves the card for later off-session charges) — a hosted page, shareable URL.

Because the customer pays later on Stripe's page, the deposit + saved-card
details come back via a **Stripe webhook**, not the booking form. So this task
has two parts: (3a) create the Checkout link; (3b) a webhook that writes the
deposit + card onto the booking exactly as the website flow does.

**Files:**
- Modify: `supabase/functions/stripe-pay/index.ts` (add `if (b.action === "deposit_link")`; do NOT touch `setup`/`charge_balance`)
- Create: `supabase/functions/stripe-webhook/index.ts` (new, PUBLIC — Stripe calls it; verify signature)
- Modify: `supabase/migrations/20261214000000_customer_directory.sql` already adds no checkout column — add `bookings.checkout_url text` + `bookings.checkout_session_id text` here in a NEW migration `20261214010000_checkout_fields.sql`.

**Interfaces:**
- Consumes: existing `stripe()` helper, `sb`, booking row (`email`, `customer_name`, `estimate`, `adjustment`, `id`).
- Produces: action `deposit_link` body `{ booking_id }` → `{ ok, checkout_url, error }`; and the webhook that, on `checkout.session.completed`, sets `stripe_customer_id`, `stripe_payment_method`, `card_last4`, `deposit_paid`, `deposit_status:'paid'` on the booking (same columns the website sets, so `charge_balance` works unchanged).

- [ ] **Step 1: Migration for checkout fields**

`20261214010000_checkout_fields.sql`: `alter table bookings add column if not exists checkout_url text; alter table bookings add column if not exists checkout_session_id text;`
Run: `supabase db push --linked`. Expected: applies clean.

- [ ] **Step 2: Write the failing parity assertion (pure)**

The deposit is always $100 (matches website `DEPOSIT_CENTS`), independent of total. Add `depositCents()` returning `10000` and assert; and `jobTotalCents(booking)` = `Math.round((estimate+adjustment)*100)` for display on the Checkout line item.
```
depositCents() -> 10000
jobTotalCents({estimate:300}) -> 30000 ; jobTotalCents({estimate:275,adjustment:25}) -> 30000
```

- [ ] **Step 3: Run, verify it fails** (Python mirror). Expected: FAIL.

- [ ] **Step 4: Implement `deposit_link`**

- Load booking; require `email` (else `{ok:false,error:"Add an email to this customer first — the deposit link is emailed to them."}`).
- Ensure a Stripe customer (reuse `stripe_customer_id` if set, else create with name/email; store it).
- Create a Checkout Session (form-encoded via the existing `stripe()` helper):
  `mode=payment`, `customer=<id>`, `success_url`/`cancel_url` back to a simple thank-you page on pristinekosher.com,
  `line_items[0][price_data][currency]=usd`, `line_items[0][price_data][product_data][name]=Pristine Kosher — deposit`,
  `line_items[0][price_data][unit_amount]=10000`, `line_items[0][quantity]=1`,
  `payment_intent_data[setup_future_usage]=off_session` (THIS saves the card),
  `metadata[booking_id]=<id>`.
- Store `checkout_url` (session.url) + `checkout_session_id` on the booking. Return `{ok, checkout_url}`.
- Email the link via `send-email` (new `deposit_link` email action, or reuse `send()` directly) — branded "Pay your deposit" button. Best-effort; the URL is also returned so staff can copy it.

- [ ] **Step 5: Run parity test, verify pass** (Python mirror). Expected: PASS.

- [ ] **Step 6: Implement `stripe-webhook`**

- PUBLIC function (no staff auth — Stripe calls it). Verify the Stripe signature using `STRIPE_WEBHOOK_SECRET` (set as a secret). Reject if invalid.
- On `checkout.session.completed`: read `metadata.booking_id`, the `customer`, and the `payment_intent`. Fetch the PaymentIntent to get the `payment_method`; fetch the PaymentMethod for `card.last4`. Update the booking: `stripe_customer_id`, `stripe_payment_method`, `card_last4`, `deposit_paid: 100, deposit_status:'paid'`. (Mirror the website's `setup` writes.)
- Fire the existing confirmation/receipt email best-effort.

- [ ] **Step 7: Deploy both + set webhook**

Run: `supabase functions deploy stripe-pay stripe-webhook --project-ref qkgdobpazyoxesyiznus`.
Set `STRIPE_WEBHOOK_SECRET` secret (from the Stripe dashboard webhook config — Noam adds the endpoint `.../functions/v1/stripe-webhook` in Stripe, or I provide the URL and he pastes the signing secret).
Live test: `deposit_link` on a scratch booking to the office email; open the link, pay with a real card for $100 (refundable in Stripe) or Stripe test mode if available; confirm the webhook writes the card + deposit onto the booking and `charge_balance` can then see a saved card.

- [ ] **Step 8: Commit**

```bash
git add supabase/functions/stripe-pay/index.ts supabase/functions/stripe-webhook/ supabase/migrations/20261214010000_checkout_fields.sql
git commit -m "feat: deposit_link Checkout (charges deposit + saves card) and stripe-webhook"
```

---

### Task 4: Note delete-job behavior with invoices (defensive)

**Files:**
- Modify: `supabase/functions/delete-job/index.ts` (comment only + confirm no crash path)

**Interfaces:**
- Consumes: existing delete-job.
- Produces: nothing new; a documented guarantee that deleting a booking that has a `stripe_invoice_id` leaves the Stripe invoice untouched and does not error.

- [ ] **Step 1: Read delete-job and confirm it selects only columns it uses**

Expected: it does not read/need invoice columns; deleting the row cannot throw on their presence. Add a one-line comment documenting that a finalized Stripe invoice is intentionally left in Stripe (refund/void is manual).

- [ ] **Step 2: Commit**

```bash
git add supabase/functions/delete-job/index.ts
git commit -m "docs: delete-job leaves any Stripe invoice intact (manual void)"
```

---

### Task 5: Book-by-phone panel in admin.html — customer search + pricing + save

**Files:**
- Modify: `admin.html` (new "New booking (phone)" panel: customer search against `customers`, item picker reusing catalog, season pricing, save a card-less `bookings` row)

**Interfaces:**
- Consumes: `customers` (Task 1), `SUPABASE_URL`, `H()` auth header, the catalog prices (mirror of `_shared/catalog.ts`).
- Produces: a booking row (status `new`, no card fields) and a client-side `phonePrice(items, dateStr)` function parity-tested against the website.

- [ ] **Step 1: Write a failing parity check for `phonePrice`**

Mirror the website's season logic. Assert against known values:
```
phonePrice({base:'counters',size:'medium',addons:[]}, '2027-05-10') -> 300   // flat off-season
phonePrice({base:'counters',size:'medium',island:'small',island_count:2, addons:['stovetop','stovetop']}, '2027-04-10')
   -> counters 265 + island 30*2 + stovetop (50+25) ... = per-item Pesach total
```
(Exact expected numbers computed from `CATALOG` + `lineTotalFor` in the test.)

- [ ] **Step 2: Run, verify it fails**

Run: load the parity test (Python mirror of the JS, as established) 
Expected: FAIL.

- [ ] **Step 3: Implement the panel**

- Search box → `GET customers?select=...&or=(full_name.ilike.*q*,phone.ilike.*q*)` via REST with `H()`. Show matches; clicking one fills contact fields and (Task 7) pre-fills items.
- "New customer" → blank contact fields.
- Date picker drives `phonePrice`; item pickers mirror the website (counters/size, sinks, island+count, add-on quantities).
- Save → insert a `bookings` row with `status:'new'`, contact + item fields, `estimate: phonePrice(...)`, **no card fields**. Use the service via `H()` (staff token).

- [ ] **Step 4: Run parity test, verify pass**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add admin.html
git commit -m "feat: book-by-phone panel — customer search + website pricing + save"
```

---

### Task 6: Wire phone booking → Workiz + emailed invoice

**Files:**
- Modify: `admin.html` (after save: call `workiz-push-job`, then `email_invoice`; show result)

**Interfaces:**
- Consumes: the saved booking id from Task 5; existing `workiz-push-job`; `email_invoice` from Task 3.
- Produces: end-to-end phone booking that appears in Workiz and sends the customer a pay-online invoice.

- [ ] **Step 1: Implement the chaining**

On successful save: `POST workiz-push-job {booking_id}` → on ok, `POST stripe-pay {action:'email_invoice', booking_id}`. Surface three states to the office: booking saved, Workiz created (or warn), invoice emailed (or warn "no email / failed"). If the customer has no email, skip the invoice with a clear message rather than erroring.

- [ ] **Step 2: Live end-to-end test**

Create a phone booking for a test customer addressed to the office email. Expected: booking appears on Operations page, a job appears in Workiz, and an invoice email arrives with a working pay link. Then delete it via the Delete button; expected: no crash (Task 4 guarantee).

- [ ] **Step 3: Commit**

```bash
git add admin.html
git commit -m "feat: phone booking creates Workiz job and emails pay-online invoice"
```

---

### Task 7: Pre-fill a returning customer's last order

**Files:**
- Modify: `admin.html` (on picking a customer with history, load latest `customer_orders` and pre-fill the item pickers)

**Interfaces:**
- Consumes: `customer_orders` (Task 1); the panel's item pickers (Task 5).
- Produces: pre-filled, editable item selections for returning customers.

- [ ] **Step 1: Implement**

On customer pick: `GET customer_orders?customer_id=eq.<id>&order=scheduled.desc&limit=1`. If found, map `line_items` back onto the panel's pickers (best-effort: match by item name/key; unknowns listed as a note). Leave everything editable; the date still drives current pricing (old prices are not reused).

- [ ] **Step 2: Live check**

Pick a customer who has history; confirm items pre-fill and the total reprices to today's date rule.

- [ ] **Step 3: Commit**

```bash
git add admin.html
git commit -m "feat: pre-fill returning customer's last order in phone booking"
```

---

## Notes carried from research

- Workiz `GET /v2/jobs` list may or may not populate full `lineItems` per job; if the list omits them, Task 2 falls back to `GET /v2/jobs/{id}` per job (costs more calls — gate behind a flag).
- Stripe here uses the LIVE secret key; Task 3/6 live tests use the office email and can be voided in the Stripe dashboard.
- `phonePrice` (admin.html) and `lineTotalFor` (catalog.ts) and `index-onepage.html` addon pricing must stay in lockstep — any price change touches all three.

# Customer Directory + Book-by-Phone (with emailed invoice) — Design

**Date:** 2026-12-14
**For:** Noam (plain-English summary below; technical detail follows)

## In plain English — what we're building

Two connected things:

1. **A customer directory.** Pull **every** customer out of Workiz into your
   own database. For customers who had a job in the **last 12 months**, also
   bring in what they ordered (their line items). You get a searchable list
   in admin: type a name/phone, find the customer.

2. **Book-by-phone + emailed invoice.** A new screen in admin where you take
   a booking for someone who called. Pick an existing customer (or type a new
   one), pick their items, and the app:
   - prices it with the **same automatic pricing as your website** (Pesach
     per-item in Mar–Apr, flat off-season),
   - creates the **job in Workiz** (same pipeline as website bookings),
   - **emails the customer a pay-online invoice** — a link to pay by card.
     No card is read over the phone.
   For a **returning** customer, their **last order pre-fills** the item
   list, which you then adjust.

## Why / intent

- You book many customers by phone; today that means re-typing everything and
  no clean way to send them a card-payment link.
- A directory lets you rebook repeat customers in seconds and (later) do
  email/SMS outreach — the `customers` table already has a `marketing_ok`
  consent flag for that.

## Goals

- Import all Workiz clients into `customers` (idempotent — safe to re-run;
  no duplicates).
- Import last-12-months jobs **with line items** so rebooking can pre-fill.
- A phone-booking admin screen that reuses existing pricing + `workiz-push-job`.
- Email the customer a Stripe-hosted pay-online link for the full amount.

## Non-goals

- Not reading a card over the phone (pay-link only — safer, no PCI exposure).
- Not charging the customer at creation time (website flow charges a deposit;
  phone flow sends a link they pay themselves).
- Not a marketing-blast tool yet (just storing consent for later).
- Not touching the website booking flow.

## Anti-goals (would make this a failure)

- Creating duplicate customers/jobs on a re-run or a double-click.
- Any path that could charge a card without the customer's action.
- Splitting records: a phone booking must land in Workiz AND the app, like a
  website booking — never app-only.

## What already exists (we build on it, not around it)

- `customers` table (migration `20260802174534`): id, names, phone, email,
  address, city, state, `source`, `marketing_ok`. Staff-only RLS already set.
- `past_jobs` table (migration `20260802123645`): a 2026-season historical
  import, but **no line items** and keyed loosely by `client` text.
- `workiz-push-job` edge function: app booking → Workiz job (reused as-is).
- `workiz-pull-jobs` edge function: Workiz → app (pattern to copy for the
  dated 12-month pull).
- `stripe-pay` edge function: deposit charge + `charge_balance`. We ADD a new
  action for the emailed pay-link; we do not change the existing ones.
- Workiz API (confirmed from the OpenAPI spec):
  - `GET /v2/clients` — paginated, `created` date filter, `page*pageSize<10000`
    cap (so walk month-by-month for the full list).
  - `GET /v2/jobs?dateProperty=created&dateOperator=between&date=A_B` — max
    1-year window, returns `clientInfo` (contact+address) and `lineItems`.
  - 429s return `Retry-After` seconds — back off and resume.

## Approaches considered

**A. (chosen) Reuse the existing pipeline; add only what's missing.**
Import fills the existing `customers` table; a new `customer_orders` table (or
a JSON column) holds last-year line items. Phone booking reuses pricing +
`workiz-push-job`; a new `stripe-pay` action emails a payment link.
*Trade-off:* a little schema glue, but one source of truth and no parallel
booking system to keep in sync.

**B. A standalone phone-booking system that writes app-only, synced later.**
Rejected — you explicitly want Workiz created immediately, and app-only
records are exactly the "split records" anti-goal.

**C. Live Workiz lookups instead of a stored directory.**
Rejected — you asked for every customer stored in your back end; live lookups
are slower, rate-limited, and can't power future outreach.

## The pieces (technical)

### Part 1 — Import (edge function `import-customers`, staff-only, admin-triggered)

- **Clients:** page `GET /v2/clients`, walking `created` month-by-month back
  as far as data goes, to dodge the 10k deep-page cap. Upsert into `customers`
  keyed on a stable Workiz client id (new column `workiz_client_id` + unique
  index) so re-runs don't duplicate. Map `fullName`→`full_name`,
  `primaryPhone`→`phone`, `email`, address fields.
- **Last-year orders:** `GET /v2/jobs` with a 12-month `created` `between`
  window, paging on `hasMore`. For each job store, in a new `customer_orders`
  table: `workiz_job_id` (unique), matched `customer` id, `scheduled`, `total`,
  and `line_items` (jsonb: name, quantity, price). Link to the customer by
  `clientInfo.clientId` when present, else by phone.
- Respect 429 `Retry-After`. Return a summary: `{clients_imported, orders_imported, pages, skipped}`.
- Button in admin: "Import from Workiz" with a progress/result readout.

### Part 2 — Book-by-phone screen (in admin.html)

- Customer search box → queries `customers` (name/phone). Pick one, or "New
  customer" (type name/phone/email/address).
- Date picker → drives automatic pricing (reuse the website's `isPesachDate` /
  `FLAT_PRICE` logic, lifted into a shared place or mirrored).
- Item picker → same catalog as the website. For a returning customer, pre-fill
  from their most recent `customer_orders.line_items` (editable).
- On submit: create a `bookings` row (status `new`, no card), call
  `workiz-push-job` to create the Workiz job, then call the new Stripe action
  to email the pay-link. Show the office a confirmation.

### Part 3 — Emailed pay-online invoice (new `stripe-pay` action `email_invoice`)

- Input: `booking_id`. Reads the booking's amount + customer email.
- Creates a **Stripe Payment Link / hosted invoice** for the full amount and
  emails it to the customer (via the existing `send-email` function, or
  Stripe's own invoice email). Customer pays by card on Stripe's page.
- On payment, a Stripe webhook (or a manual "mark paid") records it against the
  booking. *(Webhook wiring may be a follow-up; v1 can poll or mark-paid.)*

## Left to the builder

- Exact Stripe object: Payment Link vs hosted Invoice (Invoice gives a real
  emailed invoice with line items — likely the better fit; builder confirms the
  simplest reliable path).
- Whether last-year orders go in a `customer_orders` table or a jsonb column on
  `customers` (table is cleaner for multiple orders per customer).
- Month-walk chunk size for the client import.

## Safety / money notes

- No card is charged at creation; the customer pays via the link themselves.
- Import is idempotent (unique Workiz ids); re-running is safe.
- Both features are staff-only (RLS + staff auth on the functions).
- Real customer PII — tables stay private (RLS already on).
